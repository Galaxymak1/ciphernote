import type { EntryRow, EntryWrite, SyncStore, VaultRow } from "./store"

interface MemoryVault extends VaultRow {
    record: Uint8Array
    creator: string
    seq: number
    entries: Map<string, EntryRow>
}

/** In-memory SyncStore with the same semantics as CloudflareStore, for tests. */
export class MemoryStore implements SyncStore {
    readonly vaults = new Map<string, MemoryVault>()
    readonly blobs = new Map<string, Uint8Array>()

    async getVault(vaultId: string): Promise<VaultRow | null> {
        const vault = this.vaults.get(vaultId)
        return vault ? { id: vault.id, tokenHash: vault.tokenHash } : null
    }

    async createVault(vaultId: string, tokenHash: string, record: Uint8Array, creator: string): Promise<boolean> {
        if (this.vaults.has(vaultId)) return false
        this.vaults.set(vaultId, { id: vaultId, tokenHash, record, creator, seq: 0, entries: new Map() })
        return true
    }

    async countVaultsByCreator(creator: string): Promise<number> {
        return [...this.vaults.values()].filter((v) => v.creator === creator).length
    }

    async getVaultRecord(vaultId: string): Promise<Uint8Array | null> {
        return this.vaults.get(vaultId)?.record ?? null
    }

    async deleteVault(vaultId: string): Promise<void> {
        for (const key of [...this.blobs.keys()]) {
            if (key.startsWith(`${vaultId}/`)) this.blobs.delete(key)
        }
        this.vaults.delete(vaultId)
    }

    async listChanges(vaultId: string, since: number, limit: number): Promise<EntryRow[]> {
        const vault = this.vaults.get(vaultId)
        if (!vault) return []
        return [...vault.entries.values()]
            .filter((e) => e.seq > since)
            .sort((a, b) => a.seq - b.seq)
            .slice(0, limit)
    }

    async getEntry(vaultId: string, entryId: string): Promise<EntryRow | null> {
        return this.vaults.get(vaultId)?.entries.get(entryId) ?? null
    }

    async totalBytes(vaultId: string): Promise<number> {
        const vault = this.vaults.get(vaultId)
        if (!vault) return 0
        let total = 0
        for (const e of vault.entries.values()) total += e.size
        return total
    }

    async totalBytesAll(): Promise<number> {
        let total = 0
        for (const id of this.vaults.keys()) total += await this.totalBytes(id)
        return total
    }

    async writeEntry(vaultId: string, write: EntryWrite): Promise<boolean> {
        const vault = this.vaults.get(vaultId)
        if (!vault) return false
        vault.seq += 1
        const current = vault.entries.get(write.entryId)
        if (current && write.updatedAt <= current.updatedAt) return false
        vault.entries.set(write.entryId, { ...write, seq: vault.seq })
        return true
    }

    async getBlob(key: string): Promise<Uint8Array | null> {
        return this.blobs.get(key) ?? null
    }

    async putBlob(key: string, data: Uint8Array): Promise<void> {
        this.blobs.set(key, data)
    }

    async deleteBlob(key: string): Promise<void> {
        this.blobs.delete(key)
    }
}
