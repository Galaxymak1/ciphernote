/*
 * The sync code pairs a new device with a synced vault. It holds the vault's
 * ID on the server and a random token that authorizes access to its
 * ciphertext. It does not hold any key: the passphrase is still required.
 */

const PREFIX = "cn1-"
const ID_BYTES = 16
const TOKEN_BYTES = 32

export interface SyncCredentials {
    /** 32 hex characters. */
    vaultId: string
    /** base64url, sent as a bearer token. */
    token: string
}

function toHex(bytes: Uint8Array) {
    return [...bytes].map(b => b.toString(16).padStart(2, "0")).join("")
}

function fromHex(hex: string) {
    return new Uint8Array(hex.match(/../g)!.map(h => parseInt(h, 16)))
}

export function toBase64Url(bytes: Uint8Array): string {
    let binary = ""
    for (const b of bytes) binary += String.fromCharCode(b)
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export function fromBase64Url(text: string): Uint8Array {
    const base64 = text.replace(/-/g, "+").replace(/_/g, "/")
    const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4))
    return Uint8Array.from(binary, c => c.charCodeAt(0))
}

export function generateSyncCredentials(): SyncCredentials {
    return {
        vaultId: toHex(crypto.getRandomValues(new Uint8Array(ID_BYTES))),
        token: toBase64Url(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES))),
    }
}

export function encodeSyncCode({ vaultId, token }: SyncCredentials): string {
    const bytes = new Uint8Array(ID_BYTES + TOKEN_BYTES)
    bytes.set(fromHex(vaultId), 0)
    bytes.set(fromBase64Url(token), ID_BYTES)
    return PREFIX + toBase64Url(bytes)
}

export function decodeSyncCode(code: string): SyncCredentials {
    const trimmed = code.trim()
    if (!trimmed.startsWith(PREFIX)) {
        throw new Error("Not a Ciphernote sync code")
    }
    let bytes: Uint8Array
    try {
        bytes = fromBase64Url(trimmed.slice(PREFIX.length))
    } catch {
        throw new Error("Not a Ciphernote sync code")
    }
    if (bytes.byteLength !== ID_BYTES + TOKEN_BYTES) {
        throw new Error("Not a Ciphernote sync code")
    }
    return {
        vaultId: toHex(bytes.slice(0, ID_BYTES)),
        token: toBase64Url(bytes.slice(ID_BYTES)),
    }
}
