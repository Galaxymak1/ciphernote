-- Index of synced vaults. Entry ciphertext lives in R2; this only tracks versions.
CREATE TABLE IF NOT EXISTS vaults (
    id TEXT PRIMARY KEY,
    -- SHA-256 of the sync token. The token itself is never stored.
    token_hash TEXT NOT NULL,
    -- Encrypted vault record: KDF salt, iterations and the wrapped master key.
    record BLOB NOT NULL,
    -- Change counter: every write gets the next value, clients pull with "seq > cursor".
    seq INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS entries (
    vault_id TEXT NOT NULL REFERENCES vaults (id) ON DELETE CASCADE,
    entry_id TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    size INTEGER NOT NULL DEFAULT 0,
    blob_key TEXT,
    seq INTEGER NOT NULL,
    PRIMARY KEY (vault_id, entry_id)
);

CREATE INDEX IF NOT EXISTS entries_by_seq ON entries (vault_id, seq);
