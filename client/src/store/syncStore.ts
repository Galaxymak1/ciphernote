import { create } from "zustand"

export type SyncStatus = "off" | "idle" | "syncing" | "error"

interface SyncState {
    status: SyncStatus
    lastSyncedAt?: number
    error?: string
    /** Bumped whenever a sync brings in changes, so views reload. */
    revision: number

    setStatus: (status: SyncStatus, error?: string) => void
    synced: (at: number, changed: boolean) => void
}

export const useSyncStore = create<SyncState>()((set) => ({
    status: "off",
    revision: 0,

    setStatus: (status, error) => set({ status, error }),

    synced: (at, changed) =>
        set((s) => ({
            status: "idle",
            error: undefined,
            lastSyncedAt: at,
            revision: changed ? s.revision + 1 : s.revision,
        })),
}))
