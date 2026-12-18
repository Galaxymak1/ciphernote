import {db} from "./client.ts";
import {STORES, SYNC_KEY} from "./schema.ts";
import type {SyncConfigRecord} from "./types.ts";

export async function getSyncConfig(): Promise<SyncConfigRecord | undefined> {
    return db.get(STORES.SYNC, SYNC_KEY)
}

export async function setSyncConfig(config: SyncConfigRecord) {
    await db.put(STORES.SYNC, config, SYNC_KEY)
}

export async function clearSyncConfig() {
    await db.delete(STORES.SYNC, SYNC_KEY)
}
