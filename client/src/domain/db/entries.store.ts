import type {EntryRecord, StoredEntry} from "./types.ts";
import {db} from "./client.ts";
import {STORES} from "./schema.ts";

export async function saveEntry(entry: StoredEntry) {
    await db.put(STORES.ENTRIES, entry)
}

export async function getEntry(id: string): Promise<StoredEntry | undefined> {
    return db.get(STORES.ENTRIES, id)
}

export async function getAllEntries(): Promise<StoredEntry[]> {
    return db.getAll(STORES.ENTRIES)
}

/** Writes a batch of entries in a single transaction. */
export async function saveEntries(entries: EntryRecord[]) {
    const tx = db.transaction(STORES.ENTRIES, "readwrite")
    await Promise.all([...entries.map(e => tx.store.put(e)), tx.done])
}
