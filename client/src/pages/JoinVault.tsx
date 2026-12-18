import { useState } from "react"
import { useNavigate } from "react-router"
import { toast } from "react-toastify"
import { ArrowDownTrayIcon } from "@heroicons/react/16/solid"
import { Brand } from "../components/atoms/Brand"
import { DEFAULT_SYNC_URL, syncService } from "../domain/sync/syncService"
import { SyncError } from "../domain/sync/api"

export const JoinVault = () => {
    const navigate = useNavigate()
    const [serverUrl, setServerUrl] = useState(DEFAULT_SYNC_URL)
    const [code, setCode] = useState("")
    const [passphrase, setPassphrase] = useState("")
    const [busy, setBusy] = useState(false)

    const isValid = serverUrl.trim() && code.trim() && passphrase

    async function handleJoin() {
        if (!isValid || busy) return
        try {
            setBusy(true)
            await syncService.join(serverUrl.trim(), code, passphrase)
            navigate("/vault", { replace: true })
        } catch (err) {
            const message =
                err instanceof SyncError && err.status === 401
                    ? "That sync code doesn't match a vault on this server"
                    : err instanceof Error
                      ? err.message
                      : "Could not join the vault"
            toast.error(message)
        } finally {
            setBusy(false)
        }
    }

    return (
        <div className="bg-vault min-h-screen flex flex-col items-center justify-center gap-6 px-4 py-12">
            <header className="flex flex-col items-center gap-4 text-center animate-rise">
                <Brand size="lg" />
                <div className="space-y-1">
                    <h1 className="text-3xl lg:text-4xl font-bold">Join a synced vault</h1>
                    <p className="text-sm text-neutral-content max-w-sm">
                        Find the sync code under Sync on a device that already has
                        the vault, then enter it with your passphrase.
                    </p>
                </div>
            </header>

            <form
                className="surface flex flex-col p-6 rounded-2xl gap-4 max-w-md w-full shadow-xl shadow-black/20 animate-rise"
                style={{ animationDelay: "90ms" }}
                onSubmit={(e) => {
                    e.preventDefault()
                    handleJoin()
                }}
            >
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
                    <label className="text-xs uppercase tracking-wide text-neutral-content">Sync code</label>
                    <input
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                        placeholder="cn1-…"
                        autoComplete="off"
                        spellCheck={false}
                        className="input input-bordered w-full font-mono text-sm focus:border-primary"
                    />
                </div>
                <div className="flex flex-col gap-1.5">
                    <label className="text-xs uppercase tracking-wide text-neutral-content">Passphrase</label>
                    <input
                        value={passphrase}
                        onChange={(e) => setPassphrase(e.target.value)}
                        type="password"
                        autoComplete="current-password"
                        className="input input-bordered w-full focus:border-primary"
                    />
                </div>
                <button type="submit" className="btn btn-primary w-full" disabled={!isValid || busy}>
                    <ArrowDownTrayIcon className="w-5" />
                    {busy ? "Decrypting…" : "Join vault"}
                </button>
                <button type="button" className="btn btn-link btn-sm text-neutral-content no-underline" onClick={() => navigate("/setup")}>
                    Create a new vault instead
                </button>
            </form>
        </div>
    )
}

export default JoinVault
