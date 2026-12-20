import type {EntryRecord, VaultRecord} from "../db/types.ts";

/*
 * Binary formats exchanged with the sync server. The server never parses
 * them: to it, entries and the vault record are opaque bytes.
 *
 * Layout: one version byte, then each part as a 4-byte big-endian length
 * followed by its bytes.
 */

const FORMAT_VERSION = 1

export function packParts(parts: Uint8Array[]): Uint8Array {
    const total = 1 + parts.reduce((n, p) => n + 4 + p.byteLength, 0)
    const out = new Uint8Array(total)
    const view = new DataView(out.buffer)
    out[0] = FORMAT_VERSION
    let offset = 1
    for (const part of parts) {
        view.setUint32(offset, part.byteLength)
        out.set(part, offset + 4)
        offset += 4 + part.byteLength
    }
    return out
}

export function unpackParts(bytes: Uint8Array, count: number): Uint8Array[] {
    if (bytes[0] !== FORMAT_VERSION) {
        throw new Error("Unsupported sync format")
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const parts: Uint8Array[] = []
    let offset = 1
    for (let i = 0; i < count; i++) {
        if (offset + 4 > bytes.byteLength) throw new Error("Truncated sync payload")
        const length = view.getUint32(offset)
        if (offset + 4 + length > bytes.byteLength) throw new Error("Truncated sync payload")
        parts.push(bytes.slice(offset + 4, offset + 4 + length))
        offset += 4 + length
    }
    if (offset !== bytes.byteLength) throw new Error("Unexpected trailing bytes")
    return parts
}

function toBuffer(bytes: Uint8Array): ArrayBuffer {
    return bytes.slice().buffer as ArrayBuffer
}

export function encodeEntry(record: EntryRecord): Uint8Array {
    if (!record.metaCiphertext || !record.metaIv || !record.ciphertext || !record.iv) {
        throw new Error("Entry is incomplete")
    }
    return packParts([
        record.metaIv,
        new Uint8Array(record.metaCiphertext),
        record.iv,
        new Uint8Array(record.ciphertext),
    ])
}

export function decodeEntry(id: string, updatedAt: number, bytes: Uint8Array): EntryRecord {
    const [metaIv, metaCiphertext, iv, ciphertext] = unpackParts(bytes, 4)
    return {
        id,
        updatedAt,
        metaIv,
        metaCiphertext: toBuffer(metaCiphertext),
        iv,
        ciphertext: toBuffer(ciphertext),
    }
}

export function encodeVault(vault: VaultRecord): Uint8Array {
    const iterations = new Uint8Array(4)
    new DataView(iterations.buffer).setUint32(0, vault.iterations)
    return packParts([iterations, vault.salt, vault.iv, new Uint8Array(vault.wrappedKey)])
}

export function decodeVault(bytes: Uint8Array): VaultRecord {
    const [iterations, salt, iv, wrappedKey] = unpackParts(bytes, 4)
    return {
        iterations: new DataView(iterations.buffer).getUint32(0),
        salt,
        iv,
        wrappedKey: toBuffer(wrappedKey),
    }
}
