import { useEffect, useState } from "react"
import { toast } from "react-toastify"
import {
    ArrowPathIcon,
    CheckIcon,
    ClipboardDocumentIcon,
    CloudArrowUpIcon,
    ExclamationTriangleIcon,
    EyeIcon,
} from "@heroicons/react/16/solid"
import { DEFAULT_SYNC_URL, syncService } from "../domain/sync/syncService"
import { useSyncStore } from "../store/syncStore"
import { relativeTime } from "../utils/entryType"

const SyncCode = ({ code }: { code: string }) => {
    const [copied, setCopied] = useState(false)

    async function handleCopy() {
        await navigator.clipboard.writeText(code)
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
    }

    return (
        <div className="flex flex-col gap-2">
            <div className="break-all rounded-lg border border-base-content/10 bg-base-200/60 p-4 font-mono text-sm">
                {code}
            </div>
            <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-2 self-start rounded-md bg-primary/10 px-3 py-1.5 text-sm text-primary transition hover:bg-primary/20"
            >
                {copied ? <CheckIcon className="h-4 w-4" /> : <ClipboardDocumentIcon className="h-4 w-4" />}
                {copied ? "Copied" : "Copy sync code"}
            </button>
        </div>
    )
}

export const SyncSettings = () => {
    const { status, lastSyncedAt, error } = useSyncStore()
    const [serverUrl, setServerUrl] = useState(DEFAULT_SYNC_URL)
    const [registrationKey, setRegistrationKey] = useState("")
    const [code, setCode] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [confirmDelete, setConfirmDelete] = useState(false)

    const enabled = status !== "off"

    useEffect(() => {
        syncService.serverUrl().then((url) => url && setServerUrl(url))
    }, [enabled])

    async function handleEnable() {
        try {
            setBusy(true)
            setCode(await syncService.enable(serverUrl.trim(), registrationKey.trim() || undefined))
            toast.success("Sync is on")
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not turn on sync")
        } finally {
            setBusy(false)
        }
    }

    async function handleDisable(deleteRemote: boolean) {
        try {
            setBusy(true)
            await syncService.disable(deleteRemote)
            setCode(null)
            toast.success(deleteRemote ? "Server copy erased" : "Sync turned off on this device")
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not turn off sync")
        } finally {
            setBusy(false)
            setConfirmDelete(false)
        }
    }

    return (
        <div className="flex justify-center pt-10">
            <div className="surface flex w-full max-w-md flex-col gap-5 rounded-2xl p-6 shadow-xl shadow-black/20 animate-rise">
                <div>
                    <h2 className="font-display text-xl font-bold">Sync</h2>
                    <p className="text-sm text-neutral-content">
                        Keep this vault in step across devices. Entries are encrypted
                        before they leave this browser: the server only stores
                        ciphertext and never sees your passphrase.
                    </p>
                </div>

                {!enabled ? (
                    <>
                        <div className="flex flex-col gap-1.5">
                            <label className="text-xs uppercase tracking-wide text-neutral-content">Sync server</label>
                            <input
                                value={serverUrl}
                                onChange={(e) => setServerUrl(e.target.value)}
                                placeholder="https://ciphernote-sync.example.workers.dev"
                                className="input input-bordered w-full font-mono text-sm focus:border-primary"
                            />
                        </div>
                        <div className="flex flex-col gap-1.5">
                            <label className="text-xs uppercase tracking-wide text-neutral-content">
                                Registration key <span className="normal-case opacity-70">(if the server requires one)</span>
                            </label>
                            <input
                                value={registrationKey}
                                onChange={(e) => setRegistrationKey(e.target.value)}
                                type="password"
                                autoComplete="off"
                                className="input input-bordered w-full font-mono text-sm focus:border-primary"
                            />
                        </div>
                        <button
                            className="btn btn-primary w-full"
                            disabled={busy || !serverUrl.trim()}
                            onClick={handleEnable}
                        >
                            <CloudArrowUpIcon className="w-5" />
                            {busy ? "Uploading…" : "Turn on sync"}
                        </button>
                    </>
                ) : (
                    <>
                        <div className="flex items-center justify-between rounded-xl border border-base-content/10 bg-base-200/40 p-3 text-sm">
                            <div>
                                <p className="font-medium">
                                    {status === "syncing" ? "Syncing…" : status === "error" ? "Sync failed" : "Up to date"}
                                </p>
                                <p className="text-xs text-neutral-content">
                                    {status === "error" && error
                                        ? error
                                        : lastSyncedAt
                                          ? `Last synced ${relativeTime(lastSyncedAt)}`
                                          : "Not synced yet"}
                                </p>
                            </div>
                            <button
                                className="btn btn-ghost btn-sm"
                                disabled={status === "syncing"}
                                onClick={() => void syncService.syncNow()}
                            >
                                <ArrowPathIcon className={`w-4 ${status === "syncing" ? "animate-spin" : ""}`} />
                                Sync now
                            </button>
                        </div>

                        <div className="flex flex-col gap-1.5">
                            <label className="text-xs uppercase tracking-wide text-neutral-content">Sync code</label>
                            <p className="text-xs text-neutral-content">
                                To add a device, open Ciphernote there, choose “Join a synced
                                vault”, and enter this code and your passphrase. Keep it
                                private: it grants access to the encrypted copy.
                            </p>
                            {code ? (
                                <SyncCode code={code} />
                            ) : (
                                <button
                                    className="btn btn-neutral btn-sm self-start"
                                    onClick={async () => setCode(await syncService.revealCode())}
                                >
                                    <EyeIcon className="w-4" />
                                    Show sync code
                                </button>
                            )}
                        </div>

                        <p className="text-xs text-neutral-content break-all">Server · {serverUrl}</p>

                        <div className="flex flex-wrap gap-2 border-t border-base-content/10 pt-4">
                            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => handleDisable(false)}>
                                Turn off on this device
                            </button>
                            <button className="btn btn-ghost btn-sm text-error" disabled={busy} onClick={() => setConfirmDelete(true)}>
                                Erase server copy
                            </button>
                        </div>
                    </>
                )}
            </div>

            {confirmDelete && (
                <div className="modal modal-open">
                    <div className="modal-box">
                        <h3 className="inline-flex items-center gap-2 text-lg font-bold text-error">
                            <ExclamationTriangleIcon className="w-6" />
                            Erase the server copy?
                        </h3>
                        <p className="py-4 text-sm">
                            This deletes the encrypted vault from the sync server and turns
                            sync off. Entries stay on each device, but other devices stop
                            syncing. This cannot be undone.
                        </p>
                        <div className="modal-action">
                            <button className="btn btn-ghost" disabled={busy} onClick={() => setConfirmDelete(false)}>
                                Cancel
                            </button>
                            <button className="btn btn-error" disabled={busy} onClick={() => handleDisable(true)}>
                                {busy ? "Erasing…" : "Erase"}
                            </button>
                        </div>
                    </div>
                    <div className="modal-backdrop" onClick={() => !busy && setConfirmDelete(false)} />
                </div>
            )}
        </div>
    )
}

export default SyncSettings
