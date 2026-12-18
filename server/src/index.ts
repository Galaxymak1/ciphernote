import { CloudflareStore } from "./cloudflareStore"
import { DEFAULT_OPTIONS, handleRequest, MiB, type HandlerOptions } from "./handler"

export interface Env {
    DB: D1Database
    BLOBS: R2Bucket
    /** Comma-separated list of origins allowed to call the API, or "*". */
    ALLOWED_ORIGINS?: string
    /** Optional secret: when set, only clients that send it can create vaults. */
    REGISTRATION_KEY?: string
    /** Per-vault storage quota in MiB. */
    MAX_VAULT_MB?: string
}

function optionsFrom(env: Env): HandlerOptions {
    const quota = Number(env.MAX_VAULT_MB)
    return {
        ...DEFAULT_OPTIONS,
        allowedOrigins: (env.ALLOWED_ORIGINS ?? "*").split(",").map((o) => o.trim()).filter(Boolean),
        registrationKey: env.REGISTRATION_KEY || undefined,
        maxVaultBytes: Number.isFinite(quota) && quota > 0 ? quota * MiB : DEFAULT_OPTIONS.maxVaultBytes,
    }
}

export default {
    fetch(request: Request, env: Env): Promise<Response> {
        return handleRequest(request, new CloudflareStore(env.DB, env.BLOBS), optionsFrom(env))
    },
} satisfies ExportedHandler<Env>
