import type {SyncCredentials} from "./code.ts";

export interface RemoteChange {
    id: string
    updatedAt: number
    deleted: boolean
}

export interface ChangesPage {
    changes: RemoteChange[]
    cursor: number
    more: boolean
}

export type WriteResult = "ok" | "conflict"

export class SyncError extends Error {
    readonly status: number

    constructor(status: number, message: string) {
        super(message)
        this.status = status
    }
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/** Client for the Ciphernote sync server (see server/). Only ever sends ciphertext. */
export class SyncApi {
    private readonly baseUrl: string
    private readonly credentials: SyncCredentials
    private readonly fetchImpl: Fetch

    constructor(serverUrl: string, credentials: SyncCredentials, fetchImpl: Fetch = (input, init) => fetch(input, init)) {
        this.baseUrl = serverUrl.replace(/\/+$/, "")
        this.credentials = credentials
        this.fetchImpl = fetchImpl
    }

    private url(path: string) {
        return `${this.baseUrl}/v1/vaults/${this.credentials.vaultId}${path}`
    }

    private async request(path: string, init: RequestInit = {}): Promise<Response> {
        let response: Response
        try {
            response = await this.fetchImpl(this.url(path), {
                ...init,
                headers: {
                    Authorization: `Bearer ${this.credentials.token}`,
                    ...init.headers,
                },
            })
        } catch {
            throw new SyncError(0, "Sync server unreachable")
        }
        if (!response.ok && response.status !== 409) {
            let message = `Sync server error (${response.status})`
            try {
                const body = await response.json() as { error?: string }
                if (body.error) message = body.error
            } catch {
                // keep the generic message
            }
            throw new SyncError(response.status, message)
        }
        return response
    }

    async createVault(record: Uint8Array, registrationKey?: string): Promise<void> {
        const response = await this.request("", {
            method: "POST",
            body: record as BodyInit,
            headers: {
                "Content-Type": "application/octet-stream",
                ...(registrationKey && { "X-Registration-Key": registrationKey }),
            },
        })
        if (response.status === 409) {
            throw new SyncError(409, "Vault already exists on the server")
        }
    }

    async getVault(): Promise<Uint8Array> {
        const response = await this.request("")
        return new Uint8Array(await response.arrayBuffer())
    }

    async deleteVault(): Promise<void> {
        await this.request("", { method: "DELETE" })
    }

    async changes(since: number): Promise<ChangesPage> {
        const response = await this.request(`/changes?since=${since}`)
        return response.json()
    }

    /** Returns null when the entry is gone (deleted since the change list was read). */
    async getEntry(id: string): Promise<{ updatedAt: number; bytes: Uint8Array } | null> {
        try {
            const response = await this.request(`/entries/${id}`)
            return {
                updatedAt: Number(response.headers.get("X-Updated-At")),
                bytes: new Uint8Array(await response.arrayBuffer()),
            }
        } catch (err) {
            if (err instanceof SyncError && err.status === 404) return null
            throw err
        }
    }

    async putEntry(id: string, updatedAt: number, bytes: Uint8Array): Promise<WriteResult> {
        const response = await this.request(`/entries/${id}?updatedAt=${updatedAt}`, {
            method: "PUT",
            body: bytes as BodyInit,
            headers: { "Content-Type": "application/octet-stream" },
        })
        return response.status === 409 ? "conflict" : "ok"
    }

    async deleteEntry(id: string, updatedAt: number): Promise<WriteResult> {
        const response = await this.request(`/entries/${id}?updatedAt=${updatedAt}`, { method: "DELETE" })
        return response.status === 409 ? "conflict" : "ok"
    }
}
