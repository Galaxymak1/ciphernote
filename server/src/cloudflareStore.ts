import type { EntryRow, EntryWrite, SyncStore, VaultRow } from "./store"

interface EntryDbRow {
    entry_id: string
    updated_at: number
    deleted: number
    size: number
    seq: number
    blob_key: string | null
}

function toEntryRow(row: EntryDbRow): EntryRow {
    return {
        entryId: row.entry_id,
        updatedAt: row.updated_at,
        deleted: row.deleted === 1,
        size: row.size,
        seq: row.seq,
        blobKey: row.blob_key,
    }
}

/** D1 holds the index (vaults, entry versions, change sequence); R2 holds the ciphertext. */
export class CloudflareStore implements SyncStore {
    private readonly db: D1Database
    private readonly bucket: R2Bucket

    constructor(db: D1Database, bucket: R2Bucket) {
        this.db = db
        this.bucket = bucket
    }

    async getVault(vaultId: string): Promise<VaultRow | null> {
        const row = await this.db
            .prepare("SELECT id, token_hash FROM vaults WHERE id = ?1")
            .bind(vaultId)
            .first<{ id: string; token_hash: string }>()
        return row ? { id: row.id, tokenHash: row.token_hash } : null
    }

    async createVault(vaultId: string, tokenHash: string, record: Uint8Array, creator: string): Promise<boolean> {
        const result = await this.db
            .prepare(
                "INSERT INTO vaults (id, token_hash, record, seq, created_at, creator) VALUES (?1, ?2, ?3, 0, ?4, ?5) ON CONFLICT (id) DO NOTHING"
            )
            .bind(vaultId, tokenHash, record, Date.now(), creator)
            .run()
        return result.meta.changes === 1
    }

    async countVaultsByCreator(creator: string): Promise<number> {
        const row = await this.db
            .prepare("SELECT COUNT(*) AS count FROM vaults WHERE creator = ?1")
            .bind(creator)
            .first<{ count: number }>()
        return row?.count ?? 0
    }

    async getVaultRecord(vaultId: string): Promise<Uint8Array | null> {
        const row = await this.db
            .prepare("SELECT record FROM vaults WHERE id = ?1")
            .bind(vaultId)
            .first<{ record: ArrayBuffer | number[] }>()
        if (!row) return null
        return new Uint8Array(row.record)
    }

    async deleteVault(vaultId: string): Promise<void> {
        let cursor: string | undefined
        do {
            const page = await this.bucket.list({ prefix: `${vaultId}/`, cursor })
            if (page.objects.length > 0) {
                await this.bucket.delete(page.objects.map((o) => o.key))
            }
            cursor = page.truncated ? page.cursor : undefined
        } while (cursor)

        await this.db.batch([
            this.db.prepare("DELETE FROM entries WHERE vault_id = ?1").bind(vaultId),
            this.db.prepare("DELETE FROM vaults WHERE id = ?1").bind(vaultId),
        ])
    }

    async listChanges(vaultId: string, since: number, limit: number): Promise<EntryRow[]> {
        const { results } = await this.db
            .prepare(
                "SELECT entry_id, updated_at, deleted, size, seq, blob_key FROM entries WHERE vault_id = ?1 AND seq > ?2 ORDER BY seq LIMIT ?3"
            )
            .bind(vaultId, since, limit)
            .all<EntryDbRow>()
        return results.map(toEntryRow)
    }

    async getEntry(vaultId: string, entryId: string): Promise<EntryRow | null> {
        const row = await this.db
            .prepare(
                "SELECT entry_id, updated_at, deleted, size, seq, blob_key FROM entries WHERE vault_id = ?1 AND entry_id = ?2"
            )
            .bind(vaultId, entryId)
            .first<EntryDbRow>()
        return row ? toEntryRow(row) : null
    }

    async totalBytes(vaultId: string): Promise<number> {
        const row = await this.db
            .prepare("SELECT COALESCE(SUM(size), 0) AS total FROM entries WHERE vault_id = ?1")
            .bind(vaultId)
            .first<{ total: number }>()
        return row?.total ?? 0
    }

    async totalBytesAll(): Promise<number> {
        const row = await this.db
            .prepare("SELECT COALESCE(SUM(size), 0) AS total FROM entries")
            .first<{ total: number }>()
        return row?.total ?? 0
    }

    async writeEntry(vaultId: string, write: EntryWrite): Promise<boolean> {
        // A batch runs as one transaction: bump the vault's sequence, then
        // upsert the entry with it, only if the incoming version is newer.
        const [, upsert] = await this.db.batch([
            this.db.prepare("UPDATE vaults SET seq = seq + 1 WHERE id = ?1").bind(vaultId),
            this.db
                .prepare(
                    `INSERT INTO entries (vault_id, entry_id, updated_at, deleted, size, blob_key, seq)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, (SELECT seq FROM vaults WHERE id = ?1))
                     ON CONFLICT (vault_id, entry_id) DO UPDATE SET
                         updated_at = excluded.updated_at,
                         deleted = excluded.deleted,
                         size = excluded.size,
                         blob_key = excluded.blob_key,
                         seq = excluded.seq
                     WHERE excluded.updated_at > entries.updated_at`
                )
                .bind(
                    vaultId,
                    write.entryId,
                    write.updatedAt,
                    write.deleted ? 1 : 0,
                    write.size,
                    write.blobKey
                ),
        ])
        return upsert.meta.changes === 1
    }

    async getBlob(key: string): Promise<Uint8Array | null> {
        const object = await this.bucket.get(key)
        if (!object) return null
        return new Uint8Array(await object.arrayBuffer())
    }

    async putBlob(key: string, data: Uint8Array): Promise<void> {
        await this.bucket.put(key, data)
    }

    async deleteBlob(key: string): Promise<void> {
        await this.bucket.delete(key)
    }
}
