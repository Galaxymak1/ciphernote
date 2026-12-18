import { Outlet } from "react-router"
import { Sidebar } from "../organisms/Sidebar"
import { Navbar } from "../organisms/Navbar"
import {ToastContainer} from "react-toastify";
import {useEffect} from "react";
import {useVaultStore} from "../../store/vaultStore";
import {syncService} from "../../domain/sync/syncService";

export const VaultLayout = () => {
    const masterKey = useVaultStore((s) => s.masterKey)

    // Sync runs only while the vault is unlocked: the sync token is encrypted with the master key.
    useEffect(() => {
        if (!masterKey) return
        void syncService.start(masterKey)
        return () => syncService.stop()
    }, [masterKey])

    return (
        <div className="drawer lg:drawer-open min-h-screen">
            <input
                id="vault-drawer"
                type="checkbox"
                className="drawer-toggle"
            />

            <div className="drawer-content flex flex-col">
                <Navbar />

                <main className="flex-1 bg-base-200 p-4">
                    <Outlet />
                </main>
            </div>

            <div className="drawer-side">
                <label
                    htmlFor="vault-drawer"
                    className="drawer-overlay lg:hidden"
                />
                <Sidebar />
            </div>
            <ToastContainer
                theme="dark"
                position="top-center"
            />
        </div>
    )
}
