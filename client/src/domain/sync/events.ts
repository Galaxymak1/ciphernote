type Listener = () => void

const listeners = new Set<Listener>()

/** Subscribes to local entry changes; returns the unsubscribe function. */
export function onLocalChange(listener: Listener): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

/** Called after any entry is created, edited or deleted on this device. */
export function emitLocalChange() {
    for (const listener of listeners) listener()
}
