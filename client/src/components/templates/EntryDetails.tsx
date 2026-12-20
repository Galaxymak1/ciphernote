import { useCallback, useEffect, useMemo, useState } from "react";
import { EntriesService } from "../../domain/entries/entriesService";
import { useVaultStore } from "../../store/vaultStore";
import { useSyncStore } from "../../store/syncStore";
import type { VaultEntryMeta } from "../../domain/db/types";
import { EntryDetailCard } from "../molecules/EntryDetailCard";
import { toast } from "react-toastify";
import {useNavigate, useParams} from "react-router";

export const EntryDetails = () => {
    const [value, setValue] = useState("");
    const [entry, setEntry] = useState<VaultEntryMeta | null>(null);
    const [loading, setLoading] = useState(false);

    const navigate = useNavigate();
    const { id } = useParams<{ id: string }>();
    const { masterKey } = useVaultStore();
    const syncRevision = useSyncStore((s) => s.revision);

    const entryService = useMemo(
        () => new EntriesService(masterKey),
        [masterKey]
    );

    const loadEntryDetails = useCallback(async () => {
        if (!id) {
            toast.error("Invalid entry ID");
            navigate("/vault");
            return;
        }
        try {
            setLoading(true);

            const entry = await entryService.getEntry(id);
            // A file's contents are decrypted only when downloaded.
            const decryptedValue = entry.file
                ? ""
                : await entryService.getDecryptedValue(id);

            setEntry(entry);
            setValue(decryptedValue);
        } catch {
            toast.error("Entry not found");
            navigate("/vault");
        } finally {
            setLoading(false);
        }
    }, [id, entryService, navigate]);

    useEffect(() => {
        loadEntryDetails();
    }, [loadEntryDetails, syncRevision]);

    const handleDelete = async () => {
        try {
            await entryService.deleteEntry(id!)

            toast.success("Entry deleted");
            navigate("/vault");
        }catch {
            toast.error("Failed to delete entry");
        }

    }
    const handleSaveEdit = async (name: string,value?:string) => {
        try {
            await entryService.updateEntry(id!, {
                name: name,
                value: value
            })
            toast.success("Entry updated");
            await loadEntryDetails()
        }catch {
            toast.error("Failed to update entry");
        }

    }
    const handleDownload = async () => {
        if (!entry?.file) return
        try {
            const bytes = await entryService.getFileBytes(entry.id)
            const url = URL.createObjectURL(new Blob([bytes], { type: entry.file.mime }))
            const link = document.createElement("a")
            link.href = url
            link.download = entry.file.name
            link.click()
            // Give the browser a moment to start the download before freeing the plaintext.
            setTimeout(() => URL.revokeObjectURL(url), 1000)
        } catch {
            toast.error("Failed to decrypt file");
        }
    }
    if (loading && !entry) {
        return (
            <div className="flex justify-center pt-10">
                <div className="surface w-full max-w-md rounded-2xl p-6 space-y-5">
                    <div className="flex items-center gap-3">
                        <div className="h-10 w-10 animate-pulse rounded-xl bg-base-content/10" />
                        <div className="space-y-2">
                            <div className="h-3 w-20 animate-pulse rounded bg-base-content/10" />
                            <div className="h-4 w-16 animate-pulse rounded bg-base-content/10" />
                        </div>
                    </div>
                    <div className="h-4 w-40 animate-pulse rounded bg-base-content/10" />
                    <div className="h-24 w-full animate-pulse rounded-lg bg-base-content/5" />
                </div>
            </div>
        );
    }

    if (!entry) {
        return null;
    }

    return (
        <div className="px-2">
            <div className="flex justify-center pt-10">
                <EntryDetailCard
                    key={`${entry.id}:${entry.updatedAt}`}
                    name={entry.name}
                    type={entry.type}
                    updatedAt={entry.updatedAt}
                    expiresAt={entry.expiresAt}
                    value={value}
                    file={entry.file}
                    onDownload={handleDownload}
                    onSaveEdit={handleSaveEdit}
                    onConfirmDelete={handleDelete}
                />
            </div>

        </div>

    );
};
