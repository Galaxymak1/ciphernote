export type VaultRecord = {
    wrappedKey: ArrayBuffer
    iv: Uint8Array
    salt: Uint8Array
    iterations: number
}

/**
 * An entry as stored in IndexedDB and synced. Everything about the entry
 * (name, type, expiry, file details) is in the encrypted metadata; only the
 * ID and timestamp are readable, because sync needs them.
 */
export type EntryRecord = {
    id: string
    updatedAt: number
    /** Deletion marker, kept so other devices learn about the deletion. */
    deleted?: boolean
    /** Changed on this device and not yet pushed to the sync server. */
    dirty?: boolean
    metaCiphertext?: ArrayBuffer
    metaIv?: Uint8Array
    ciphertext?: ArrayBuffer
    iv?: Uint8Array
}

/** Entry layout before metadata was encrypted (database version 1). */
export type LegacyEntryRecord = {
    id: string
    ciphertext: ArrayBuffer
    iv: Uint8Array
    updatedAt: number
    expiresAt?: number
    type: string
    name: string
}

export type StoredEntry = EntryRecord | LegacyEntryRecord

export function isLegacyEntry(entry: StoredEntry): entry is LegacyEntryRecord {
    return "name" in entry
}

export interface FileInfo {
    name: string
    mime: string
    size: number
}

/** The decrypted metadata of an entry. */
export interface EntryMeta {
    name: string
    type: string
    expiresAt?: number
    file?: FileInfo
}

export interface VaultEntryMeta extends EntryMeta {
    id: string
    updatedAt: number
}

export type SyncConfigRecord = {
    serverUrl: string
    vaultId: string
    /** The sync token, encrypted with the master key. */
    tokenCiphertext: ArrayBuffer
    tokenIv: Uint8Array
    /** Last change sequence pulled from the server. */
    cursor: number
    lastSyncedAt?: number
}
