# Ciphernote sync server

A small Cloudflare Worker that lets Ciphernote vaults sync between devices. It stores **only ciphertext**: entry names, types, values and files are encrypted in the browser before upload, and the server never sees the passphrase or any key.

- **D1** (SQLite) keeps the index: vaults, entry versions and a change counter.
- **R2** keeps the encrypted entries, one object per entry version, up to 10 MB per file.

Cloudflare's free tier covers personal use: 10 GB of R2 storage, 5 GB of D1, and 100,000 Worker requests a day.

## What the server can see

| Visible to the server | Hidden from it |
|---|---|
| Random vault ID, SHA-256 of the sync token | Passphrase, master key, the sync token itself |
| Random entry IDs, encrypted sizes, timestamps | Entry names, types, expiry dates, values, file names, file contents |
| Request IPs (Cloudflare logs) | |

## Deploy

Requires Node 20+ and a Cloudflare account. All commands run from `server/`.

```bash
npm install
npx wrangler login

npx wrangler d1 create ciphernote-sync   # copy the printed database_id into wrangler.toml
npx wrangler r2 bucket create ciphernote-sync
npm run db:init                          # applies migrations/ (creates the tables)

npm run deploy                           # prints the Worker URL
```

Then set the client's default server to that URL by building it with `VITE_SYNC_URL` (see `client/.env.example`), or paste the URL into the app's **Sync** screen.

### Settings

| Setting | Where | Default | Purpose |
|---|---|---|---|
| `ALLOWED_ORIGINS` | `wrangler.toml` `[vars]` | the live demo and `localhost:5173` | Comma-separated origins allowed to call the API. Set it to your app's URL. |
| `MAX_VAULT_MB` | `wrangler.toml` `[vars]` | `256` | Storage quota per vault. |
| `REGISTRATION_KEY` | `npx wrangler secret put REGISTRATION_KEY` | unset | When set, creating a vault requires this key, so strangers can't use your server's storage. Existing vaults keep working. |

## Develop

```bash
npm run db:init:local
npm run dev          # local Worker with local D1 and R2
npm run typecheck
npm test
```

## API

Every route except creation needs `Authorization: Bearer <sync token>`. An unknown vault and a wrong token both answer `401`, so the server never confirms that a vault exists.

| Method and path | Purpose |
|---|---|
| `POST /v1/vaults/:vaultId` | Create a vault. Body: the encrypted vault record. Only the token's hash is stored. |
| `GET /v1/vaults/:vaultId` | Fetch the encrypted vault record, used when a new device joins. |
| `DELETE /v1/vaults/:vaultId` | Erase the vault and every entry. |
| `GET /v1/vaults/:vaultId/changes?since=N` | Entries changed after cursor `N`: `{ changes: [{ id, updatedAt, deleted }], cursor, more }`. |
| `GET /v1/vaults/:vaultId/entries/:id` | One entry's ciphertext; its version is in `X-Updated-At`. |
| `PUT /v1/vaults/:vaultId/entries/:id?updatedAt=T` | Upload a version. `409` if the server already has a newer one. |
| `DELETE /v1/vaults/:vaultId/entries/:id?updatedAt=T` | Record a deletion. Same conflict rule. |

Conflicts are resolved per entry: the version with the latest `updatedAt` wins, deletions included.
