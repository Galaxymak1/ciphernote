import {getVault, setVault} from "../db/vault.store.ts";
import {deriveKEK, generateMasterKey} from "../crypto/kdf.ts";
import {generateSalt} from "../crypto/random.ts";
import {wrapMasterKey} from "../crypto/encrypt.ts";
import {unwrapMasterKey} from "../crypto/decrypt.ts";
import {wipeAllData} from "../db/reset.ts";
import { useVaultStore} from "../../store/vaultStore.ts";
import {migrateLegacyEntries} from "../entries/migrate.ts";
import type {VaultRecord} from "../db/types.ts";

const KDF_ITERATIONS = 310_000

async function unwrapWithPassphrase(vault: VaultRecord, passphrase: string): Promise<CryptoKey> {
    try {
        const kek = await deriveKEK(
            passphrase,
            vault.salt,
            vault.iterations
        )

        return await unwrapMasterKey(
            kek,
            vault.wrappedKey,
            vault.iv
        )
    } catch {
        throw new Error("Invalid passphrase")
    }
}

export class Vault {
    async init(passphrase: string) {
        if (await getVault()) {
            throw new Error("Vault already initialized")
        }

        const masterKey = await generateMasterKey()
        const salt = generateSalt()

        const kek = await deriveKEK(passphrase, salt, KDF_ITERATIONS)
        const encryptedMaster = await wrapMasterKey(kek, masterKey)

        await setVault({
            wrappedKey: encryptedMaster.wrappedKey,
            iv: encryptedMaster.iv,
            salt,
            iterations: KDF_ITERATIONS
        })
    }

    async unlock(passphrase: string) {
        const vault = await getVault()
        if (!vault) {
            throw new Error("Vault not initialized")
        }

        const masterKey = await unwrapWithPassphrase(vault, passphrase)
        await migrateLegacyEntries(masterKey)
        useVaultStore.getState().setMasterKey(masterKey)
    }

    /**
     * Adopts a vault created on another device (fetched from the sync server).
     * The record is only saved once the passphrase is proven to unlock it.
     */
    async join(record: VaultRecord, passphrase: string): Promise<CryptoKey> {
        if (await getVault()) {
            throw new Error("Vault already initialized")
        }
        const masterKey = await unwrapWithPassphrase(record, passphrase)
        await setVault(record)
        return masterKey
    }

    getMasterKey(): CryptoKey {
        const masterKey = useVaultStore.getState().masterKey
        if (!masterKey) {
            throw new Error("Vault is locked")
        }
        return masterKey
    }

    lock() {
        useVaultStore.getState().clearMasterKey()
    }

    /**
     * Destroys the vault and every entry, returning the app to its initial
     * "no vault" state. Used as the recovery path when the passphrase is lost.
     * This is irreversible — the encrypted data cannot be recovered afterwards.
     */
    async reset() {
        await wipeAllData()
        const store = useVaultStore.getState()
        store.clearMasterKey()
        store.setStatus("no-vault")
    }
}
