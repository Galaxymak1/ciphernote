-- Who created each vault, as a keyed hash of their network address (never the
-- address itself), so the server can allow one vault per client.
ALTER TABLE vaults ADD COLUMN creator TEXT;

CREATE INDEX IF NOT EXISTS vaults_by_creator ON vaults (creator);
