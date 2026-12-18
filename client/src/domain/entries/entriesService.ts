import {
    getAllEntries,
    getEntry as getEntryRecord,
    saveEntry,
} from "../db/entries.store.ts";
import type {FileInput, PlainEntry} from "../../types/types.ts";
import {isLegacyEntry, type EntryMeta, type EntryRecord, type StoredEntry, type VaultEntryMeta} from "../db/types.ts";
import {serializeString} from "./serialize.ts";
import {deserializeString} from "./deserialize.ts";
import {decryptData, decryptMeta, encryptData, encryptEntry, encryptMeta, MAX_FILE_BYTES} from "./entryCodec.ts";
import {emitLocalChange} from "../sync/events.ts";

function assertCurrent(record: StoredEntry | undefined): EntryRecord {
    if (!record || isLegacyEntry(record) || record.deleted) {
        throw new Error("Entry not found")
    }
    return record
}

function fileMeta(file: FileInput) {
    if (file.bytes.byteLength > MAX_FILE_BYTES) {
        throw new Error("File is larger than 10 MB")
    }
    return { name: file.name, mime: file.mime || "application/octet-stream", size: file.bytes.byteLength }
}

/** Timestamps only move forward, even if the clock goes back, so the newest edit always wins a sync. */
function nextUpdatedAt(previous?: number) {
    return Math.max(Date.now(), (previous ?? 0) + 1)
}

export class EntriesService {
    private readonly masterKey: CryptoKey | null = null;
    constructor(masterKey: CryptoKey | null = null) {
        this.masterKey = masterKey;
    }

    private key(): CryptoKey {
        if (!this.masterKey){
            throw new Error("Missing key")
        }
        return this.masterKey
    }

    async createEntry(data: PlainEntry): Promise<string> {
        if (!data.name || !data.type) {
            throw new Error("Missing name or type")
        }

        const meta: EntryMeta = {
            name: data.name,
            type: data.type,
            ...(data.expiresAt !== undefined && { expiresAt: data.expiresAt }),
        }
        let bytes: Uint8Array
        if (data.type === "file") {
            if (!data.file) {
                throw new Error("Missing file")
            }
            meta.file = fileMeta(data.file)
            bytes = data.file.bytes
        } else {
            bytes = serializeString(data.value ?? "")
        }

        const id = crypto.randomUUID()
        const entry = await encryptEntry(this.key(), id, meta, bytes, nextUpdatedAt())

        await saveEntry({ ...entry, dirty: true })
        emitLocalChange()
        return id
    }

    /** Changes the given fields; the encrypted value is only rewritten when a new value or file is given. */
    async updateEntry(id: string, data: PlainEntry): Promise<void> {
        const record = assertCurrent(await getEntryRecord(id))
        const key = this.key()

        const meta = await decryptMeta(key, record)
        const nextMeta: EntryMeta = {
            ...meta,
            name: data.name ?? meta.name,
            type: data.type ?? meta.type,
        }

        let dataFields = { ciphertext: record.ciphertext, iv: record.iv }
        if (data.file) {
            nextMeta.file = fileMeta(data.file)
            dataFields = await encryptData(key, id, data.file.bytes)
        } else if (data.value !== undefined) {
            dataFields = await encryptData(key, id, serializeString(data.value))
        }

        const updated: EntryRecord = {
            ...record,
            ...(await encryptMeta(key, id, nextMeta)),
            ...dataFields,
            updatedAt: nextUpdatedAt(record.updatedAt),
            dirty: true,
        }

        await saveEntry(updated)
        emitLocalChange()
    }

    async getEntry(id: string): Promise<VaultEntryMeta> {
        const record = assertCurrent(await getEntryRecord(id))
        const meta = await decryptMeta(this.key(), record)
        return { ...meta, id: record.id, updatedAt: record.updatedAt }
    }

    async listEntries(): Promise<VaultEntryMeta[]> {
        const key = this.key()
        const records = await getAllEntries()

        const current = records.filter(
            (r): r is EntryRecord => !isLegacyEntry(r) && !r.deleted
        )
        const entries = await Promise.all(current.map(async r => {
            try {
                const meta = await decryptMeta(key, r)
                return { ...meta, id: r.id, updatedAt: r.updatedAt }
            } catch {
                // An entry that fails authentication is skipped rather than
                // breaking the whole list.
                return null
            }
        }))
        return entries.filter((e): e is VaultEntryMeta => e !== null)
    }

    async getDecryptedValue(id: string): Promise<string> {
        const record = assertCurrent(await getEntryRecord(id))
        return deserializeString(await decryptData(this.key(), record))
    }

    async getFileBytes(id: string): Promise<ArrayBuffer> {
        const record = assertCurrent(await getEntryRecord(id))
        return decryptData(this.key(), record)
    }

    /** Replaces the entry with a deletion marker, so the deletion reaches other devices. */
    async deleteEntry(id: string): Promise<void> {
        const record = await getEntryRecord(id)
        if (!record) {
            return
        }
        await saveEntry({
            id,
            updatedAt: nextUpdatedAt(record.updatedAt),
            deleted: true,
            dirty: true,
        })
        emitLocalChange()
    }
}
