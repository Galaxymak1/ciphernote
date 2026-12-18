import type {EntryRecord, StoredEntry} from "../db/types.ts";
import {isLegacyEntry} from "../db/types.ts";
import type {SyncApi} from "./api.ts";
import {decodeEntry, encodeEntry} from "./wire.ts";

/** Local storage as the sync engine sees it; IndexedDB in the app, a Map in tests. */
export interface LocalStore {
    all(): Promise<StoredEntry[]>
    get(id: string): Promise<StoredEntry | undefined>
    put(entry: EntryRecord): Promise<void>
    getCursor(): Promise<number>
    setCursor(cursor: number): Promise<void>
}

export interface SyncResult {
    pulled: number
    pushed: number
}

/*
 * Conflict rule: per entry, the version with the latest updatedAt wins,
 * deletions included. The server enforces the same rule, so two devices
 * pushing at once cannot overwrite a newer version.
 */

async function isNewerLocally(local: LocalStore, id: string, updatedAt: number) {
    const mine = await local.get(id)
    return mine !== undefined && mine.updatedAt >= updatedAt
}

async function pull(api: SyncApi, local: LocalStore): Promise<number> {
    let pulled = 0
    let cursor = await local.getCursor()
    let more = true

    while (more) {
        const page = await api.changes(cursor)
        for (const change of page.changes) {
            if (await isNewerLocally(local, change.id, change.updatedAt)) continue

            let incoming: EntryRecord
            if (change.deleted) {
                incoming = { id: change.id, updatedAt: change.updatedAt, deleted: true }
            } else {
                const remote = await api.getEntry(change.id)
                // Deleted or replaced since the page was read: a later page has it.
                if (!remote) continue
                incoming = decodeEntry(change.id, remote.updatedAt, remote.bytes)
            }

            // Check again: the entry may have been edited locally while downloading.
            if (await isNewerLocally(local, change.id, incoming.updatedAt)) continue
            await local.put(incoming)
            pulled++
        }
        cursor = page.cursor
        more = page.more
        await local.setCursor(cursor)
    }
    return pulled
}

async function push(api: SyncApi, local: LocalStore): Promise<{ pushed: number; conflicts: number }> {
    let pushed = 0
    let conflicts = 0
    const dirty = (await local.all()).filter(
        (e): e is EntryRecord => !isLegacyEntry(e) && e.dirty === true
    )

    for (const entry of dirty) {
        const result = entry.deleted
            ? await api.deleteEntry(entry.id, entry.updatedAt)
            : await api.putEntry(entry.id, entry.updatedAt, encodeEntry(entry))

        if (result === "conflict") {
            // The server has a newer version; the next pull replaces ours with it.
            conflicts++
            continue
        }

        // Only mark it clean if it was not edited again while uploading.
        const latest = await local.get(entry.id)
        if (latest && !isLegacyEntry(latest) && latest.updatedAt === entry.updatedAt) {
            await local.put({ ...latest, dirty: false })
        }
        pushed++
    }
    return { pushed, conflicts }
}

/** One full sync: pull remote changes, push local ones, then pull again if a push lost a conflict. */
export async function syncOnce(api: SyncApi, local: LocalStore): Promise<SyncResult> {
    let pulled = await pull(api, local)
    const { pushed, conflicts } = await push(api, local)
    if (conflicts > 0) {
        pulled += await pull(api, local)
    }
    return { pulled, pushed }
}
