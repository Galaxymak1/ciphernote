// domain/db/client.ts
import {DB_NAME, DB_VERSION, STORES} from "./schema"
import type { VaultRecord, StoredEntry, SyncConfigRecord } from "./types"
import {type DBSchema, openDB} from "idb";

interface SecureNotesDB extends DBSchema {
    vault: {
        key: string
        value: VaultRecord
    }
    entries: {
        key: string
        value: StoredEntry
        indexes: { "by-updatedAt": number }
    }
    sync: {
        key: string
        value: SyncConfigRecord
    }
}

export const db = await openDB<SecureNotesDB>(
    DB_NAME,
    DB_VERSION,
    {
        upgrade(db) {
            if (!db.objectStoreNames.contains(STORES.VAULT)) {
                db.createObjectStore(STORES.VAULT)
            }

            if (!db.objectStoreNames.contains(STORES.ENTRIES)) {
                const store = db.createObjectStore(STORES.ENTRIES, {
                    keyPath: "id"
                })
                store.createIndex("by-updatedAt", "updatedAt")
            }

            // v2: sync settings. Entries are re-encrypted to the v2 layout on
            // the next unlock, since that needs the master key.
            if (!db.objectStoreNames.contains(STORES.SYNC)) {
                db.createObjectStore(STORES.SYNC)
            }
        }
    }
)
