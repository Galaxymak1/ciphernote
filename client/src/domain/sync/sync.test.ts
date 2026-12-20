import { describe, it, expect, beforeEach } from "vitest"

import { generateMasterKey } from "../crypto/kdf"
import { encryptBytes } from "../crypto/encrypt"
import { isLegacyEntry, type EntryRecord, type StoredEntry } from "../db/types"
import {
    decryptData,
    decryptMeta,
    encryptEntry,
    migrateLegacyEntry,
    MAX_FILE_BYTES,
} from "../entries/entryCodec"
import { SyncApi } from "./api"
import { decodeSyncCode, encodeSyncCode, generateSyncCredentials, type SyncCredentials } from "./code"
import { syncOnce, type LocalStore } from "./engine"
import { decodeEntry, decodeVault, encodeEntry, encodeVault } from "./wire"
// The real server request handler, backed by memory: the tests exercise the actual protocol.
import { DEFAULT_OPTIONS, handleRequest, type HandlerOptions } from "../../../../server/src/handler"
import { MemoryStore } from "../../../../server/src/memoryStore"

const enc = (s: string) => new TextEncoder().encode(s)
const dec = (b: ArrayBuffer) => new TextDecoder().decode(b)
const SERVER = "https://sync.test"

class MemoryLocal implements LocalStore {
    readonly entries = new Map<string, StoredEntry>()
    cursor = 0

    async all() { return [...this.entries.values()] }
    async get(id: string) { return this.entries.get(id) }
    async put(entry: EntryRecord) { this.entries.set(entry.id, entry) }
    async getCursor() { return this.cursor }
    async setCursor(cursor: number) { this.cursor = cursor }

    current(id: string) {
        const entry = this.entries.get(id)
        if (!entry || isLegacyEntry(entry)) throw new Error("missing")
        return entry
    }
}

function apiFor(server: MemoryStore, credentials: SyncCredentials, options: HandlerOptions = DEFAULT_OPTIONS) {
    return new SyncApi(SERVER, credentials, (input, init) =>
        handleRequest(new Request(input, init), server, options)
    )
}

async function makeEntry(key: CryptoKey, name: string, value: string, updatedAt: number): Promise<EntryRecord> {
    const record = await encryptEntry(key, crypto.randomUUID(), { name, type: "secret" }, enc(value), updatedAt)
    return { ...record, dirty: true }
}

describe("entry encryption", () => {
    it("encrypts the name and type, not only the value", async () => {
        const key = await generateMasterKey()
        const record = await encryptEntry(key, crypto.randomUUID(), { name: "Stripe live key", type: "api" }, enc("sk_live_123"), 1)

        const raw = dec(encodeEntry(record).buffer as ArrayBuffer)
        expect(raw).not.toContain("Stripe")
        expect(raw).not.toContain("sk_live")
        expect(await decryptMeta(key, record)).toEqual({ name: "Stripe live key", type: "api" })
        expect(dec(await decryptData(key, record))).toBe("sk_live_123")
    })

    it("rejects ciphertext moved from one entry to another", async () => {
        const key = await generateMasterKey()
        const a = await encryptEntry(key, crypto.randomUUID(), { name: "a", type: "note" }, enc("value a"), 1)
        const b = await encryptEntry(key, crypto.randomUUID(), { name: "b", type: "note" }, enc("value b"), 1)

        const swapped: EntryRecord = { ...b, ciphertext: a.ciphertext, iv: a.iv }
        await expect(decryptData(key, swapped)).rejects.toThrow()
    })

    it("round-trips a 10 MB file", async () => {
        const key = await generateMasterKey()
        const bytes = new Uint8Array(MAX_FILE_BYTES)
        for (let i = 0; i < bytes.length; i += 65536) crypto.getRandomValues(bytes.subarray(i, i + 65536))

        const record = await encryptEntry(key, crypto.randomUUID(), {
            name: "backup.zip",
            type: "file",
            file: { name: "backup.zip", mime: "application/zip", size: bytes.byteLength },
        }, bytes, 1)
        const wire = encodeEntry(record)
        // The server accepts the largest allowed file with its encryption overhead.
        expect(wire.byteLength).toBeLessThanOrEqual(DEFAULT_OPTIONS.maxBlobBytes)

        const back = decodeEntry(record.id, 1, wire)
        // Compare digests: a deep equal on 10 MB arrays is very slow.
        const digest = async (b: BufferSource) => new Uint8Array(await crypto.subtle.digest("SHA-256", b))
        expect(await digest(await decryptData(key, back))).toEqual(await digest(bytes))
    })

    it("migrates a version 1 entry, keeping its value and details", async () => {
        const key = await generateMasterKey()
        const { ciphertext, iv } = await encryptBytes(key, enc("ghp_token"))
        const migrated = await migrateLegacyEntry(key, {
            id: crypto.randomUUID(), ciphertext, iv, updatedAt: 42, type: "api", name: "GitHub", expiresAt: 99,
        })

        expect(migrated.updatedAt).toBe(42)
        expect(migrated.dirty).toBe(true)
        expect(await decryptMeta(key, migrated)).toEqual({ name: "GitHub", type: "api", expiresAt: 99 })
        expect(dec(await decryptData(key, migrated))).toBe("ghp_token")
    })
})

describe("sync code", () => {
    it("round-trips the vault ID and token", () => {
        const credentials = generateSyncCredentials()
        const code = encodeSyncCode(credentials)
        expect(code.startsWith("cn1-")).toBe(true)
        expect(decodeSyncCode(code)).toEqual(credentials)
    })

    it("rejects anything that isn't a sync code", () => {
        expect(() => decodeSyncCode("hello")).toThrow()
        expect(() => decodeSyncCode("cn1-AAAA")).toThrow()
    })
})

describe("vault record", () => {
    it("round-trips through the wire format", async () => {
        const record = {
            iterations: 310_000,
            salt: crypto.getRandomValues(new Uint8Array(16)),
            iv: crypto.getRandomValues(new Uint8Array(12)),
            wrappedKey: crypto.getRandomValues(new Uint8Array(48)).buffer,
        }
        const back = decodeVault(encodeVault(record))
        expect(back.iterations).toBe(310_000)
        expect(back.salt).toEqual(record.salt)
        expect(back.iv).toEqual(record.iv)
        expect(new Uint8Array(back.wrappedKey)).toEqual(new Uint8Array(record.wrappedKey))
    })
})

describe("syncing two devices", () => {
    let server: MemoryStore
    let key: CryptoKey
    let credentials: SyncCredentials
    let laptop: MemoryLocal
    let phone: MemoryLocal

    beforeEach(async () => {
        server = new MemoryStore()
        key = await generateMasterKey()
        credentials = generateSyncCredentials()
        laptop = new MemoryLocal()
        phone = new MemoryLocal()
        await apiFor(server, credentials).createVault(new Uint8Array([1, 2, 3]))
    })

    const sync = (device: MemoryLocal) => syncOnce(apiFor(server, credentials), device)

    it("copies an entry from one device to another", async () => {
        const entry = await makeEntry(key, "AWS", "AKIA123", 1000)
        await laptop.put(entry)

        expect(await sync(laptop)).toEqual({ pulled: 0, pushed: 1 })
        expect(laptop.current(entry.id).dirty).toBe(false)

        expect(await sync(phone)).toEqual({ pulled: 1, pushed: 0 })
        const copy = phone.current(entry.id)
        expect(await decryptMeta(key, copy)).toEqual({ name: "AWS", type: "secret" })
        expect(dec(await decryptData(key, copy))).toBe("AKIA123")
    })

    it("only stores ciphertext on the server", async () => {
        await laptop.put(await makeEntry(key, "Super secret name", "hunter2", 1000))
        await sync(laptop)

        for (const blob of server.blobs.values()) {
            const text = dec(blob.buffer as ArrayBuffer)
            expect(text).not.toContain("Super secret name")
            expect(text).not.toContain("hunter2")
        }
    })

    it("keeps the newest edit when both devices change the same entry", async () => {
        const entry = await makeEntry(key, "Token", "v1", 1000)
        await laptop.put(entry)
        await sync(laptop)
        await sync(phone)

        const older = await encryptEntry(key, entry.id, { name: "Token", type: "secret" }, enc("laptop edit"), 2000)
        const newer = await encryptEntry(key, entry.id, { name: "Token", type: "secret" }, enc("phone edit"), 3000)
        await laptop.put({ ...older, dirty: true })
        await phone.put({ ...newer, dirty: true })

        await sync(phone)
        await sync(laptop) // its older edit loses on the server, then it pulls the winner

        for (const device of [laptop, phone]) {
            const current = device.current(entry.id)
            expect(current.updatedAt).toBe(3000)
            expect(dec(await decryptData(key, current))).toBe("phone edit")
        }
    })

    it("propagates deletions", async () => {
        const entry = await makeEntry(key, "Old key", "x", 1000)
        await laptop.put(entry)
        await sync(laptop)
        await sync(phone)

        await phone.put({ id: entry.id, updatedAt: 2000, deleted: true, dirty: true })
        await sync(phone)
        await sync(laptop)

        expect(laptop.current(entry.id).deleted).toBe(true)
        // The server dropped the ciphertext of the deleted entry.
        expect(server.blobs.size).toBe(0)
    })

    it("does not let a stale edit resurrect a deleted entry", async () => {
        const entry = await makeEntry(key, "Gone", "x", 1000)
        await laptop.put(entry)
        await sync(laptop)
        await sync(phone)

        await phone.put({ id: entry.id, updatedAt: 3000, deleted: true, dirty: true })
        await sync(phone)
        const staleEdit = await encryptEntry(key, entry.id, { name: "Gone", type: "secret" }, enc("edited"), 2000)
        await laptop.put({ ...staleEdit, dirty: true })
        await sync(laptop)

        expect(laptop.current(entry.id).deleted).toBe(true)
    })

    it("pulls only what changed since the last sync", async () => {
        await laptop.put(await makeEntry(key, "a", "1", 1000))
        await sync(laptop)
        expect((await sync(phone)).pulled).toBe(1)
        expect((await sync(phone)).pulled).toBe(0)

        await laptop.put(await makeEntry(key, "b", "2", 1001))
        await sync(laptop)
        expect((await sync(phone)).pulled).toBe(1)
    })

    it("refuses a wrong sync token", async () => {
        const stranger = apiFor(server, { ...credentials, token: generateSyncCredentials().token })
        await expect(stranger.changes(0)).rejects.toThrow(/token/i)
    })

    it("enforces the per-vault storage quota", async () => {
        const tight = { ...DEFAULT_OPTIONS, maxVaultBytes: 1024 }
        const api = apiFor(server, credentials, tight)
        const big = await encryptEntry(key, crypto.randomUUID(), { name: "big", type: "file" }, new Uint8Array(2048), 1)
        await expect(api.putEntry(big.id, 1, encodeEntry(big))).rejects.toThrow(/quota/i)
    })
})
