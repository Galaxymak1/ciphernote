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
    /** Storage cap for the whole server, across every vault, in GB (decimal). */
    MAX_TOTAL_GB?: string
    /** Vaults one network address may create; "0" for no limit. */
    MAX_VAULTS_PER_CLIENT?: string
    /** Secret: key for hashing client addresses. */
    CLIENT_HASH_KEY?: string
}

function optionsFrom(env: Env): HandlerOptions {
    const quota = Number(env.MAX_VAULT_MB)
    const total = Number(env.MAX_TOTAL_GB)
    const perClient = Number(env.MAX_VAULTS_PER_CLIENT ?? DEFAULT_OPTIONS.maxVaultsPerClient)
    return {
        ...DEFAULT_OPTIONS,
        allowedOrigins: (env.ALLOWED_ORIGINS ?? "*").split(",").map((o) => o.trim()).filter(Boolean),
        registrationKey: env.REGISTRATION_KEY || undefined,
        maxVaultBytes: Number.isFinite(quota) && quota > 0 ? quota * MiB : DEFAULT_OPTIONS.maxVaultBytes,
        maxTotalBytes: Number.isFinite(total) && total > 0 ? total * 1e9 : DEFAULT_OPTIONS.maxTotalBytes,
        maxVaultsPerClient: Number.isInteger(perClient) && perClient >= 0 ? perClient : DEFAULT_OPTIONS.maxVaultsPerClient,
        clientHashKey: env.CLIENT_HASH_KEY || undefined,
    }
}

export default {
    fetch(request: Request, env: Env): Promise<Response> {
        return handleRequest(request, new CloudflareStore(env.DB, env.BLOBS), optionsFrom(env))
    },
} satisfies ExportedHandler<Env>
