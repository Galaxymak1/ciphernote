
import { useNavigate } from "react-router"
import {NewEntryCard, type NewEntryPayload} from "../organisms/NewEntryCard.tsx";
import {EntriesService} from "../../domain/entries/entriesService.ts";
import {useVaultStore} from "../../store/vaultStore.ts";
import {useState} from "react";
import {toast} from "react-toastify";

export const EntryCreate = () => {
    const navigate = useNavigate()
    const masterKey = useVaultStore((s) => s.masterKey)!

    const entries = new EntriesService(masterKey)

    const [saving, setSaving] = useState(false)

    async function handleCreate({ file, ...entry }: NewEntryPayload) {
        try {
            setSaving(true)
            await entries.createEntry({
                ...entry,
                ...(file && {
                    file: {
                        name: file.name,
                        mime: file.type,
                        bytes: new Uint8Array(await file.arrayBuffer()),
                    },
                }),
            })
            navigate("/vault")
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not save entry")
        } finally {
            setSaving(false)
        }
    }

    return (
        <div className="flex justify-center pt-10">
            <NewEntryCard onSubmit={handleCreate} loading={saving} />
        </div>
    )
}
