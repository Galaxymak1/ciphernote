import type { SyncStore } from "./store"

export interface HandlerOptions {
    /** Origins allowed by CORS. "*" allows any. */
    allowedOrigins: string[]
    /** When set, creating a vault requires this value in the X-Registration-Key header. */
    registrationKey?: string
    /** Largest accepted entry blob, in bytes. */
    maxBlobBytes: number
    /** Total ciphertext a single vault may store, in bytes. */
    maxVaultBytes: number
    /** Total ciphertext the whole server may store, across every vault, in bytes. */
    maxTotalBytes: number
    /** How many vaults one client (network address) may create. 0 means no limit. */
    maxVaultsPerClient: number
    /** Secret mixed into the hash of client addresses, so stored hashes can't be reversed. */
    clientHashKey?: string
}

export const MiB = 1024 * 1024

export const DEFAULT_OPTIONS: HandlerOptions = {
    allowedOrigins: ["*"],
    // A 10 MiB file plus its encrypted metadata, GCM tags and framing.
    maxBlobBytes: 10 * MiB + 64 * 1024,
    maxVaultBytes: 256 * MiB,
    // 10 GB, the R2 free tier. Decimal GB, the unit Cloudflare bills in.
    maxTotalBytes: 10_000_000_000,
    maxVaultsPerClient: 1,
}

const MAX_VAULT_RECORD_BYTES = 4 * 1024
const CHANGES_PAGE_SIZE = 500

const VAULT_ID = /^[0-9a-f]{32}$/
const ENTRY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

class HttpError extends Error {
    readonly status: number

    constructor(status: number, message: string) {
        super(message)
        this.status = status
    }
}

export async function sha256Hex(value: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

/**
 * Identifies the client that creates a vault without storing its address:
 * a keyed hash of its IP. IPv6 is reduced to its /64 prefix, which is what
 * one household or device is usually given, so rotating addresses inside it
 * still counts as the same client.
 */
export async function clientId(request: Request, hashKey = ""): Promise<string> {
    const ip = request.headers.get("CF-Connecting-IP") ?? "unknown"
    const network = ip.includes(":")
        ? ip.split(":").slice(0, 4).join(":")
        : ip
    return sha256Hex(`${hashKey}|${network}`)
}

function constantTimeEqual(a: string, b: string): boolean {
    if (a.length !== b.length) return false
    let diff = 0
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
    return diff === 0
}

function bearerToken(request: Request): string {
    const header = request.headers.get("Authorization") ?? ""
    const match = /^Bearer (\S+)$/.exec(header)
    if (!match) throw new HttpError(401, "Missing sync token")
    return match[1]
}

async function readBody(request: Request, limit: number): Promise<Uint8Array> {
    const declared = Number(request.headers.get("Content-Length") ?? "0")
    if (declared > limit) throw new HttpError(413, "Payload too large")
    const body = new Uint8Array(await request.arrayBuffer())
    if (body.byteLength > limit) throw new HttpError(413, "Payload too large")
    if (body.byteLength === 0) throw new HttpError(400, "Empty body")
    return body
}

function parseUpdatedAt(url: URL): number {
    const value = Number(url.searchParams.get("updatedAt"))
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new HttpError(400, "Invalid updatedAt")
    }
    return value
}

function json(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
        status,
        headers: { "Content-Type": "application/json" },
    })
}

function corsHeaders(request: Request, options: HandlerOptions): Record<string, string> {
    const origin = request.headers.get("Origin")
    if (!origin) return {}
    const allowed = options.allowedOrigins.includes("*") || options.allowedOrigins.includes(origin)
    if (!allowed) return {}
    return {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Registration-Key",
        "Access-Control-Expose-Headers": "X-Updated-At",
        "Access-Control-Max-Age": "86400",
        Vary: "Origin",
    }
}

export async function handleRequest(
    request: Request,
    store: SyncStore,
    options: HandlerOptions = DEFAULT_OPTIONS
): Promise<Response> {
    const cors = corsHeaders(request, options)
    if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: cors })
    }

    let response: Response
    try {
        response = await route(request, store, options)
    } catch (err) {
        if (err instanceof HttpError) {
            response = json({ error: err.message }, err.status)
        } else {
            console.error(err)
            response = json({ error: "Internal error" }, 500)
        }
    }

    for (const [key, value] of Object.entries(cors)) response.headers.set(key, value)
    return response
}

async function route(request: Request, store: SyncStore, options: HandlerOptions): Promise<Response> {
    const url = new URL(request.url)
    const parts = url.pathname.split("/").filter(Boolean)

    if (parts[0] !== "v1") throw new HttpError(404, "Not found")

    if (parts.length === 2 && parts[1] === "health" && request.method === "GET") {
        return json({ ok: true })
    }

    if (parts[1] !== "vaults" || !parts[2]) throw new HttpError(404, "Not found")

    const vaultId = parts[2]
    if (!VAULT_ID.test(vaultId)) throw new HttpError(400, "Invalid vault ID")

    // Creating a vault: the caller chooses the ID and token; only the token's hash is kept.
    if (parts.length === 3 && request.method === "POST") {
        if (options.registrationKey) {
            const given = request.headers.get("X-Registration-Key") ?? ""
            if (!constantTimeEqual(given, options.registrationKey)) {
                throw new HttpError(403, "Registration key required")
            }
        }
        const token = bearerToken(request)
        if (token.length < 32) throw new HttpError(400, "Sync token too short")
        const record = await readBody(request, MAX_VAULT_RECORD_BYTES)
        const creator = await clientId(request, options.clientHashKey)
        if (
            options.maxVaultsPerClient > 0 &&
            (await store.countVaultsByCreator(creator)) >= options.maxVaultsPerClient
        ) {
            throw new HttpError(
                429,
                "This network already has a synced vault on this server. Erase its server copy first, or host your own sync server."
            )
        }
        const created = await store.createVault(vaultId, await sha256Hex(token), record, creator)
        if (!created) throw new HttpError(409, "Vault already exists")
        return json({ ok: true }, 201)
    }

    // Everything else requires the vault's token. Unknown vault and wrong
    // token answer the same, so the server never confirms a vault exists.
    const vault = await store.getVault(vaultId)
    const tokenHash = await sha256Hex(bearerToken(request))
    if (!vault || !constantTimeEqual(tokenHash, vault.tokenHash)) {
        throw new HttpError(401, "Invalid sync token")
    }

    if (parts.length === 3) {
        if (request.method === "GET") {
            const record = await store.getVaultRecord(vaultId)
            if (!record) throw new HttpError(404, "Not found")
            return new Response(record as BodyInit, { headers: { "Content-Type": "application/octet-stream" } })
        }
        if (request.method === "DELETE") {
            await store.deleteVault(vaultId)
            return json({ ok: true })
        }
    }

    if (parts.length === 4 && parts[3] === "changes" && request.method === "GET") {
        const since = Number(url.searchParams.get("since") ?? "0")
        if (!Number.isSafeInteger(since) || since < 0) throw new HttpError(400, "Invalid cursor")
        const rows = await store.listChanges(vaultId, since, CHANGES_PAGE_SIZE)
        return json({
            changes: rows.map((r) => ({ id: r.entryId, updatedAt: r.updatedAt, deleted: r.deleted })),
            cursor: rows.length > 0 ? rows[rows.length - 1].seq : since,
            more: rows.length === CHANGES_PAGE_SIZE,
        })
    }

    if (parts.length === 5 && parts[3] === "entries") {
        const entryId = parts[4]
        if (!ENTRY_ID.test(entryId)) throw new HttpError(400, "Invalid entry ID")
        return entryRoute(request, url, store, options, vaultId, entryId)
    }

    throw new HttpError(404, "Not found")
}

async function entryRoute(
    request: Request,
    url: URL,
    store: SyncStore,
    options: HandlerOptions,
    vaultId: string,
    entryId: string
): Promise<Response> {
    if (request.method === "GET") {
        const entry = await store.getEntry(vaultId, entryId)
        if (!entry || entry.deleted || !entry.blobKey) throw new HttpError(404, "Not found")
        const blob = await store.getBlob(entry.blobKey)
        if (!blob) throw new HttpError(404, "Not found")
        return new Response(blob as BodyInit, {
            headers: {
                "Content-Type": "application/octet-stream",
                "X-Updated-At": String(entry.updatedAt),
            },
        })
    }

    if (request.method !== "PUT" && request.method !== "DELETE") {
        throw new HttpError(405, "Method not allowed")
    }

    const updatedAt = parseUpdatedAt(url)
    const previous = await store.getEntry(vaultId, entryId)
    if (previous && updatedAt < previous.updatedAt) {
        return json({ error: "A newer version exists", updatedAt: previous.updatedAt }, 409)
    }
    if (previous && updatedAt === previous.updatedAt) {
        // Same version already stored: a client retrying after a lost response.
        return json({ ok: true })
    }

    let blobKey: string | null = null
    let size = 0
    if (request.method === "PUT") {
        const body = await readBody(request, options.maxBlobBytes)
        size = body.byteLength
        const used = (await store.totalBytes(vaultId)) - (previous?.size ?? 0)
        if (used + size > options.maxVaultBytes) throw new HttpError(507, "Vault storage quota exceeded")
        const serverUsed = (await store.totalBytesAll()) - (previous?.size ?? 0)
        if (serverUsed + size > options.maxTotalBytes) {
            throw new HttpError(507, "The sync server is full")
        }
        // Each version gets its own object, so a losing concurrent write never
        // overwrites the winner's ciphertext.
        blobKey = `${vaultId}/${entryId}/${updatedAt}`
        await store.putBlob(blobKey, body)
    }

    const applied = await store.writeEntry(vaultId, {
        entryId,
        updatedAt,
        deleted: request.method === "DELETE",
        size,
        blobKey,
    })

    if (!applied) {
        if (blobKey) await store.deleteBlob(blobKey)
        const current = await store.getEntry(vaultId, entryId)
        return json({ error: "A newer version exists", updatedAt: current?.updatedAt ?? updatedAt }, 409)
    }

    if (previous?.blobKey && previous.blobKey !== blobKey) {
        await store.deleteBlob(previous.blobKey)
    }
    return json({ ok: true })
}
