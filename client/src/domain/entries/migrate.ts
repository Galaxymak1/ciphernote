import {getAllEntries, saveEntries} from "../db/entries.store.ts";
import {isLegacyEntry} from "../db/types.ts";
import {migrateLegacyEntry} from "./entryCodec.ts";

/** Runs once per vault, on the first unlock after upgrading. */
export async function migrateLegacyEntries(masterKey: CryptoKey): Promise<number> {
    const legacy = (await getAllEntries()).filter(isLegacyEntry)
    if (legacy.length === 0) {
        return 0
    }
    const migrated = await Promise.all(legacy.map(e => migrateLegacyEntry(masterKey, e)))
    await saveEntries(migrated)
    return migrated.length
}
