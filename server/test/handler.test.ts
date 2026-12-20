import { describe, it, expect, beforeEach } from "vitest"

import { clientId, DEFAULT_OPTIONS, handleRequest, sha256Hex, type HandlerOptions } from "../src/handler"
import { MemoryStore } from "../src/memoryStore"

const VAULT = "0123456789abcdef0123456789abcdef"
const TOKEN = "t".repeat(43)
const ENTRY = "6f1c2b0e-8a7d-4c3b-9e21-0f5d4a3b2c1d"
const BASE = "https://sync.test/v1/vaults"

let store: MemoryStore

function call(method: string, path: string, init: { token?: string; body?: Uint8Array; headers?: Record<string, string> } = {}, options: HandlerOptions = DEFAULT_OPTIONS) {
    const headers: Record<string, string> = { ...init.headers }
    if (init.token !== undefined) headers.Authorization = `Bearer ${init.token}`
    return handleRequest(new Request(`${BASE}${path}`, { method, headers, body: init.body as BodyInit | undefined }), store, options)
}

const bytes = (n: number, fill = 7) => new Uint8Array(n).fill(fill)

async function createVault(options?: HandlerOptions) {
    return call("POST", `/${VAULT}`, { token: TOKEN, body: bytes(64) }, options)
}

beforeEach(() => {
    store = new MemoryStore()
})

describe("vault creation", () => {
    it("stores only a hash of the token", async () => {
        expect((await createVault()).status).toBe(201)
        const vault = await store.getVault(VAULT)
        expect(vault?.tokenHash).toBe(await sha256Hex(TOKEN))
        expect(JSON.stringify([...store.vaults.values()])).not.toContain(TOKEN)
    })

    it("refuses to overwrite an existing vault", async () => {
        await createVault()
        const other = await call("POST", `/${VAULT}`, { token: TOKEN, body: bytes(64), headers: { "CF-Connecting-IP": "198.51.100.9" } })
        expect(other.status).toBe(409)
    })

    it("requires the registration key when one is configured", async () => {
        const options = { ...DEFAULT_OPTIONS, registrationKey: "let-me-in" }
        expect((await createVault(options)).status).toBe(403)
        const ok = await call("POST", `/${VAULT}`, { token: TOKEN, body: bytes(64), headers: { "X-Registration-Key": "let-me-in" } }, options)
        expect(ok.status).toBe(201)
    })

    it("rejects short tokens and malformed vault IDs", async () => {
        expect((await call("POST", `/${VAULT}`, { token: "short", body: bytes(64) })).status).toBe(400)
        expect((await call("POST", "/not-a-vault", { token: TOKEN, body: bytes(64) })).status).toBe(400)
    })
})

describe("one vault per client", () => {
    const createFrom = (ip: string, vaultId: string) =>
        call("POST", `/${vaultId}`, { token: TOKEN, body: bytes(64), headers: { "CF-Connecting-IP": ip } })

    it("refuses a second vault from the same address", async () => {
        expect((await createFrom("203.0.113.5", VAULT)).status).toBe(201)
        const second = await createFrom("203.0.113.5", "a".repeat(32))
        expect(second.status).toBe(429)
        expect(((await second.json()) as { error: string }).error).toMatch(/already has a synced vault/)
        expect((await createFrom("203.0.113.6", "b".repeat(32))).status).toBe(201)
    })

    it("treats addresses in the same IPv6 /64 as one client", async () => {
        expect((await createFrom("2001:db8:1:2::10", VAULT)).status).toBe(201)
        expect((await createFrom("2001:db8:1:2:ffff::1", "a".repeat(32))).status).toBe(429)
        expect((await createFrom("2001:db8:1:3::10", "b".repeat(32))).status).toBe(201)
    })

    it("frees the slot when the vault is erased", async () => {
        await createFrom("203.0.113.5", VAULT)
        await call("DELETE", `/${VAULT}`, { token: TOKEN })
        expect((await createFrom("203.0.113.5", "a".repeat(32))).status).toBe(201)
    })

    it("stores a keyed hash, never the address", async () => {
        await createFrom("203.0.113.5", VAULT)
        const stored = JSON.stringify([...store.vaults.values()])
        expect(stored).not.toContain("203.0.113.5")
        const request = new Request(BASE, { headers: { "CF-Connecting-IP": "203.0.113.5" } })
        expect(await clientId(request, "k1")).not.toBe(await clientId(request, "k2"))
    })

    it("can be turned off", async () => {
        const options = { ...DEFAULT_OPTIONS, maxVaultsPerClient: 0 }
        await createVault(options)
        expect((await call("POST", `/${"a".repeat(32)}`, { token: TOKEN, body: bytes(64) }, options)).status).toBe(201)
    })
})

describe("authorization", () => {
    it("answers the same for an unknown vault and a wrong token", async () => {
        await createVault()
        const wrongToken = await call("GET", `/${VAULT}/changes`, { token: "x".repeat(43) })
        const unknownVault = await call("GET", `/${"f".repeat(32)}/changes`, { token: TOKEN })
        expect(wrongToken.status).toBe(401)
        expect(unknownVault.status).toBe(401)
        expect(await wrongToken.json()).toEqual(await unknownVault.json())
    })

    it("requires a token", async () => {
        await createVault()
        expect((await call("GET", `/${VAULT}`)).status).toBe(401)
    })
})

describe("entries", () => {
    beforeEach(async () => {
        await createVault()
    })

    it("stores and returns an entry with its version", async () => {
        expect((await call("PUT", `/${VAULT}/entries/${ENTRY}?updatedAt=100`, { token: TOKEN, body: bytes(32) })).status).toBe(200)
        const response = await call("GET", `/${VAULT}/entries/${ENTRY}`, { token: TOKEN })
        expect(response.headers.get("X-Updated-At")).toBe("100")
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes(32))
    })

    it("rejects an older version and keeps the newer one", async () => {
        await call("PUT", `/${VAULT}/entries/${ENTRY}?updatedAt=200`, { token: TOKEN, body: bytes(8, 2) })
        const stale = await call("PUT", `/${VAULT}/entries/${ENTRY}?updatedAt=100`, { token: TOKEN, body: bytes(8, 1) })
        expect(stale.status).toBe(409)

        const response = await call("GET", `/${VAULT}/entries/${ENTRY}`, { token: TOKEN })
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes(8, 2))
        expect(store.blobs.size).toBe(1)
    })

    it("treats a repeated upload of the same version as success", async () => {
        await call("PUT", `/${VAULT}/entries/${ENTRY}?updatedAt=100`, { token: TOKEN, body: bytes(8) })
        expect((await call("PUT", `/${VAULT}/entries/${ENTRY}?updatedAt=100`, { token: TOKEN, body: bytes(8) })).status).toBe(200)
    })

    it("replaces the old ciphertext on update and drops it on delete", async () => {
        await call("PUT", `/${VAULT}/entries/${ENTRY}?updatedAt=100`, { token: TOKEN, body: bytes(8) })
        await call("PUT", `/${VAULT}/entries/${ENTRY}?updatedAt=200`, { token: TOKEN, body: bytes(8) })
        expect([...store.blobs.keys()]).toEqual([`${VAULT}/${ENTRY}/200`])

        expect((await call("DELETE", `/${VAULT}/entries/${ENTRY}?updatedAt=300`, { token: TOKEN })).status).toBe(200)
        expect(store.blobs.size).toBe(0)
        expect((await call("GET", `/${VAULT}/entries/${ENTRY}`, { token: TOKEN })).status).toBe(404)
    })

    it("lists changes after a cursor, deletions included", async () => {
        const other = "11111111-2222-4333-8444-555555555555"
        await call("PUT", `/${VAULT}/entries/${ENTRY}?updatedAt=100`, { token: TOKEN, body: bytes(8) })
        const first = await (await call("GET", `/${VAULT}/changes?since=0`, { token: TOKEN })).json() as { cursor: number; changes: unknown[] }
        expect(first.changes).toEqual([{ id: ENTRY, updatedAt: 100, deleted: false }])

        await call("PUT", `/${VAULT}/entries/${other}?updatedAt=150`, { token: TOKEN, body: bytes(8) })
        await call("DELETE", `/${VAULT}/entries/${ENTRY}?updatedAt=200`, { token: TOKEN })
        const next = await (await call("GET", `/${VAULT}/changes?since=${first.cursor}`, { token: TOKEN })).json() as { changes: unknown[] }
        expect(next.changes).toEqual([
            { id: other, updatedAt: 150, deleted: false },
            { id: ENTRY, updatedAt: 200, deleted: true },
        ])
    })

    it("accepts a 10 MB file and refuses anything larger than the limit", async () => {
        const ok = await call("PUT", `/${VAULT}/entries/${ENTRY}?updatedAt=1`, { token: TOKEN, body: bytes(10 * 1024 * 1024) })
        expect(ok.status).toBe(200)
        const tooBig = await call("PUT", `/${VAULT}/entries/${ENTRY}?updatedAt=2`, { token: TOKEN, body: bytes(DEFAULT_OPTIONS.maxBlobBytes + 1) })
        expect(tooBig.status).toBe(413)
    })

    it("enforces the per-vault quota, counting replaced versions only once", async () => {
        const options = { ...DEFAULT_OPTIONS, maxVaultBytes: 100 }
        const put = (updatedAt: number, size: number, id = ENTRY) =>
            call("PUT", `/${VAULT}/entries/${id}?updatedAt=${updatedAt}`, { token: TOKEN, body: bytes(size) }, options)

        expect((await put(1, 80)).status).toBe(200)
        expect((await put(2, 90)).status).toBe(200) // replaces the 80-byte version
        expect((await put(3, 20, "11111111-2222-4333-8444-555555555555")).status).toBe(507)
    })

    it("caps the storage of the whole server, across vaults", async () => {
        const options = { ...DEFAULT_OPTIONS, maxTotalBytes: 100 }
        const otherVault = "a".repeat(32)
        await call("POST", `/${otherVault}`, { token: TOKEN, body: bytes(64), headers: { "CF-Connecting-IP": "198.51.100.9" } })
        const put = (vaultId: string, id: string, updatedAt: number, size: number) =>
            call("PUT", `/${vaultId}/entries/${id}?updatedAt=${updatedAt}`, { token: TOKEN, body: bytes(size) }, options)

        expect((await put(VAULT, ENTRY, 1, 60)).status).toBe(200)
        const full = await put(otherVault, ENTRY, 1, 50)
        expect(full.status).toBe(507)
        expect(((await full.json()) as { error: string }).error).toMatch(/server is full/)
        expect((await put(otherVault, ENTRY, 1, 40)).status).toBe(200)
        expect((await put(VAULT, ENTRY, 2, 55)).status).toBe(200) // replacing frees the old size
    })

    it("erases everything when the vault is deleted", async () => {
        await call("PUT", `/${VAULT}/entries/${ENTRY}?updatedAt=1`, { token: TOKEN, body: bytes(8) })
        expect((await call("DELETE", `/${VAULT}`, { token: TOKEN })).status).toBe(200)
        expect(store.vaults.size).toBe(0)
        expect(store.blobs.size).toBe(0)
    })
})

describe("CORS", () => {
    it("answers preflight requests for allowed origins only", async () => {
        const options = { ...DEFAULT_OPTIONS, allowedOrigins: ["https://app.test"] }
        const preflight = (origin: string) =>
            handleRequest(new Request(`${BASE}/${VAULT}`, { method: "OPTIONS", headers: { Origin: origin } }), store, options)

        expect((await preflight("https://app.test")).headers.get("Access-Control-Allow-Origin")).toBe("https://app.test")
        expect((await preflight("https://evil.test")).headers.get("Access-Control-Allow-Origin")).toBeNull()
    })
})
