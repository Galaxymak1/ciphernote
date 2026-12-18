export interface FileInput {
    name: string
    mime: string
    bytes: Uint8Array
}

export interface PlainEntry  {
    type?: string
    /** Text value, for every type except "file". */
    value?: string
    /** File contents, for the "file" type. */
    file?: FileInput
    name?: string
    expiresAt?: number
}


export type VaultStatus =
    | "loading"
    | "no-vault"
    | "locked"
    | "unlocked"
