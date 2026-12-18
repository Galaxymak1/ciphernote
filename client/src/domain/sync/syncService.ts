import {encryptBytes} from "../crypto/encrypt.ts";
import {decryptBytes} from "../crypto/decrypt.ts";
import {getAllEntries, getEntry, saveEntries, saveEntry} from "../db/entries.store.ts";
import {clearSyncConfig, getSyncConfig, setSyncConfig} from "../db/sync.store.ts";
import {getVault} from "../db/vault.store.ts";
import {isLegacyEntry, type EntryRecord, type SyncConfigRecord} from "../db/types.ts";
import {Vault} from "../vault/vault.ts";
import {useSyncStore} from "../../store/syncStore.ts";
import {useVaultStore} from "../../store/vaultStore.ts";
import {SyncApi, SyncError} from "./api.ts";
import {decodeSyncCode, encodeSyncCode, generateSyncCredentials, type SyncCredentials} from "./code.ts";
import {syncOnce, type LocalStore} from "./engine.ts";
import {onLocalChange} from "./events.ts";
import {decodeVault, encodeVault} from "./wire.ts";

export const DEFAULT_SYNC_URL: string = import.meta.env.VITE_SYNC_URL ?? ""

const SYNC_INTERVAL_MS = 60_000
const CHANGE_DEBOUNCE_MS = 1_500
const TOKEN_CONTEXT = new TextEncoder().encode("ciphernote:sync-token")

const localStore: LocalStore = {
    all: getAllEntries,
    get: getEntry,
    put: saveEntry,
    getCursor: async () => (await getSyncConfig())?.cursor ?? 0,
    setCursor: async (cursor) => {
        const config = await getSyncConfig()
        // Sync may have been turned off while this run was in flight.
        if (config) await setSyncConfig({ ...config, cursor })
    },
}

/** The sync token is kept encrypted with the master key, so it is only usable while unlocked. */
async function saveConfig(masterKey: CryptoKey, serverUrl: string, credentials: SyncCredentials) {
    const { ciphertext, iv } = await encryptBytes(
        masterKey,
        new TextEncoder().encode(credentials.token),
        TOKEN_CONTEXT
    )
    await setSyncConfig({
        serverUrl,
        vaultId: credentials.vaultId,
        tokenCiphertext: ciphertext,
        tokenIv: iv,
        cursor: 0,
    })
}

async function credentialsFrom(masterKey: CryptoKey, config: SyncConfigRecord): Promise<SyncCredentials> {
    const token = await decryptBytes(masterKey, config.tokenCiphertext, config.tokenIv, TOKEN_CONTEXT)
    return { vaultId: config.vaultId, token: new TextDecoder().decode(token) }
}

function describe(err: unknown): string {
    if (err instanceof SyncError && err.status === 401) {
        return "The sync server rejected this device. The server copy may have been deleted."
    }
    return err instanceof Error ? err.message : "Sync failed"
}

class SyncService {
    private masterKey: CryptoKey | null = null
    private api: SyncApi | null = null
    private stopLoop: (() => void) | null = null
    private running: Promise<void> | null = null
    private rerun = false

    /** Starts background sync for an unlocked vault, if sync is set up on this device. */
    async start(masterKey: CryptoKey) {
        this.stop()
        this.masterKey = masterKey
        const config = await getSyncConfig()
        if (!config || this.masterKey !== masterKey) {
            useSyncStore.getState().setStatus("off")
            return
        }
        const credentials = await credentialsFrom(masterKey, config)
        // Locked or restarted while reading the config: that call owns sync now.
        if (this.masterKey !== masterKey || this.stopLoop) return
        this.api = new SyncApi(config.serverUrl, credentials)
        useSyncStore.setState({ lastSyncedAt: config.lastSyncedAt })
        this.startLoop()
        await this.syncNow()
    }

    stop() {
        this.stopLoop?.()
        this.stopLoop = null
        this.api = null
        this.masterKey = null
    }

    private startLoop() {
        let debounce: ReturnType<typeof setTimeout> | undefined
        const trigger = () => void this.syncNow()
        const unsubscribe = onLocalChange(() => {
            clearTimeout(debounce)
            debounce = setTimeout(trigger, CHANGE_DEBOUNCE_MS)
        })
        const interval = setInterval(trigger, SYNC_INTERVAL_MS)
        window.addEventListener("focus", trigger)
        window.addEventListener("online", trigger)

        this.stopLoop = () => {
            unsubscribe()
            clearTimeout(debounce)
            clearInterval(interval)
            window.removeEventListener("focus", trigger)
            window.removeEventListener("online", trigger)
        }
    }

    /** Runs a sync; calls made while one is running are folded into one more run. */
    async syncNow(): Promise<void> {
        if (this.running) {
            this.rerun = true
            return this.running
        }
        this.running = this.runUntilSettled().finally(() => {
            this.running = null
        })
        return this.running
    }

    private async runUntilSettled() {
        const store = useSyncStore.getState()
        do {
            this.rerun = false
            const api = this.api
            if (!api) return
            store.setStatus("syncing")
            try {
                const { pulled } = await syncOnce(api, localStore)
                const now = Date.now()
                const config = await getSyncConfig()
                if (config) await setSyncConfig({ ...config, lastSyncedAt: now })
                store.synced(now, pulled > 0)
            } catch (err) {
                store.setStatus("error", describe(err))
                return
            }
        } while (this.rerun)
    }

    /** Uploads this vault to a sync server and returns the code that pairs other devices. */
    async enable(serverUrl: string, registrationKey?: string): Promise<string> {
        const masterKey = this.masterKey
        const vault = await getVault()
        if (!masterKey || !vault) throw new Error("Vault is locked")

        const credentials = generateSyncCredentials()
        const api = new SyncApi(serverUrl, credentials)
        await api.createVault(encodeVault(vault), registrationKey)
        await saveConfig(masterKey, serverUrl, credentials)

        // Everything on this device is new to the server.
        const entries = (await getAllEntries()).filter((e): e is EntryRecord => !isLegacyEntry(e))
        await saveEntries(entries.map(e => ({ ...e, dirty: true })))

        await this.start(masterKey)
        return encodeSyncCode(credentials)
    }

    /**
     * Sets up this device from a vault synced elsewhere. Needs the sync code
     * and the passphrase; the vault is saved only once the passphrase unlocks it.
     */
    async join(serverUrl: string, code: string, passphrase: string): Promise<void> {
        const credentials = decodeSyncCode(code)
        const api = new SyncApi(serverUrl, credentials)
        const record = decodeVault(await api.getVault())

        const masterKey = await new Vault().join(record, passphrase)
        await saveConfig(masterKey, serverUrl, credentials)
        useVaultStore.getState().setMasterKey(masterKey)
    }

    async revealCode(): Promise<string> {
        const config = await getSyncConfig()
        if (!this.masterKey || !config) throw new Error("Sync is not set up")
        return encodeSyncCode(await credentialsFrom(this.masterKey, config))
    }

    async serverUrl(): Promise<string | undefined> {
        return (await getSyncConfig())?.serverUrl
    }

    /** Stops syncing on this device; with `deleteRemote`, also erases the server copy for every device. */
    async disable(deleteRemote: boolean) {
        if (deleteRemote) {
            if (!this.api) throw new Error("Sync is not set up")
            await this.api.deleteVault()
        }
        const masterKey = this.masterKey
        this.stop()
        this.masterKey = masterKey
        await clearSyncConfig()
        useSyncStore.setState({ status: "off", error: undefined, lastSyncedAt: undefined })
    }
}

export const syncService = new SyncService()
