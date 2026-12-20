/**
 * Storage behind the sync API. The server only ever holds opaque ciphertext:
 * it knows entry IDs, sizes and timestamps, never names, types or values.
 */

export interface VaultRow {
    id: string
    tokenHash: string
}

export interface EntryRow {
    entryId: string
    updatedAt: number
    deleted: boolean
    size: number
    seq: number
    blobKey: string | null
}

export interface EntryWrite {
    entryId: string
    updatedAt: number
    deleted: boolean
    size: number
    blobKey: string | null
}

export interface SyncStore {
    getVault(vaultId: string): Promise<VaultRow | null>
    /** Returns false when a vault with this ID already exists. */
    createVault(vaultId: string, tokenHash: string, record: Uint8Array, creator: string): Promise<boolean>
    /** Number of vaults created by this client (see `creator` in createVault). */
    countVaultsByCreator(creator: string): Promise<number>
    getVaultRecord(vaultId: string): Promise<Uint8Array | null>
    deleteVault(vaultId: string): Promise<void>

    listChanges(vaultId: string, since: number, limit: number): Promise<EntryRow[]>
    getEntry(vaultId: string, entryId: string): Promise<EntryRow | null>
    totalBytes(vaultId: string): Promise<number>
    /** Ciphertext stored across every vault. */
    totalBytesAll(): Promise<number>
    /**
     * Last-write-wins upsert: applied only when `updatedAt` is strictly newer
     * than what is stored. Returns whether it was applied.
     */
    writeEntry(vaultId: string, write: EntryWrite): Promise<boolean>

    getBlob(key: string): Promise<Uint8Array | null>
    putBlob(key: string, data: Uint8Array): Promise<void>
    deleteBlob(key: string): Promise<void>
}
