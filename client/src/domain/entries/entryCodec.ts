import {encryptBytes} from "../crypto/encrypt.ts";
import {decryptBytes} from "../crypto/decrypt.ts";
import type {EntryMeta, EntryRecord, LegacyEntryRecord} from "../db/types.ts";
import {serializeJson} from "./serialize.ts";
import {deserializeJson} from "./deserialize.ts";

/** Largest file a "file" entry may hold. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024

// Bind each ciphertext to its entry and its role, so a tampered store or sync
// server cannot swap the value of one entry into another, or metadata with data.
function metaContext(id: string) {
    return new TextEncoder().encode(`ciphernote:v2:${id}:meta`)
}

function dataContext(id: string) {
    return new TextEncoder().encode(`ciphernote:v2:${id}:data`)
}

export async function encryptMeta(masterKey: CryptoKey, id: string, meta: EntryMeta) {
    const { ciphertext, iv } = await encryptBytes(masterKey, serializeJson(meta), metaContext(id))
    return { metaCiphertext: ciphertext, metaIv: iv }
}

export async function encryptData(masterKey: CryptoKey, id: string, data: Uint8Array) {
    return encryptBytes(masterKey, data, dataContext(id))
}

export async function decryptMeta(masterKey: CryptoKey, record: EntryRecord): Promise<EntryMeta> {
    if (!record.metaCiphertext || !record.metaIv) {
        throw new Error("Entry has no metadata")
    }
    const plaintext = await decryptBytes(masterKey, record.metaCiphertext, record.metaIv, metaContext(record.id))
    return deserializeJson(plaintext) as EntryMeta
}

export async function decryptData(masterKey: CryptoKey, record: EntryRecord): Promise<ArrayBuffer> {
    if (!record.ciphertext || !record.iv) {
        throw new Error("Entry has no data")
    }
    return decryptBytes(masterKey, record.ciphertext, record.iv, dataContext(record.id))
}

/** Builds a complete, encrypted entry record. */
export async function encryptEntry(
    masterKey: CryptoKey,
    id: string,
    meta: EntryMeta,
    data: Uint8Array,
    updatedAt: number
): Promise<EntryRecord> {
    const { metaCiphertext, metaIv } = await encryptMeta(masterKey, id, meta)
    const { ciphertext, iv } = await encryptData(masterKey, id, data)
    return { id, updatedAt, metaCiphertext, metaIv, ciphertext, iv }
}

/**
 * Converts a version 1 entry, whose name, type and expiry were stored in
 * plain text, into the current layout where they are encrypted too.
 */
export async function migrateLegacyEntry(masterKey: CryptoKey, legacy: LegacyEntryRecord): Promise<EntryRecord> {
    const value = await decryptBytes(masterKey, legacy.ciphertext, legacy.iv)
    const record = await encryptEntry(
        masterKey,
        legacy.id,
        {
            name: legacy.name,
            type: legacy.type,
            ...(legacy.expiresAt !== undefined && { expiresAt: legacy.expiresAt }),
        },
        new Uint8Array(value),
        legacy.updatedAt
    )
    return { ...record, dirty: true }
}
