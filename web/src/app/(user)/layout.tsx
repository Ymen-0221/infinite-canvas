"use client";

import { useEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";

import { AnnouncementBanner } from "@/components/layout/announcement-banner";
import { AppConfigModal } from "@/components/layout/app-config-modal";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { fetchUserConfig } from "@/services/api/user-config";
import { useUserStore } from "@/stores/use-user-store";

const protectedPrefixes = ["/asset-library"];

// A failed settings request must not disable pending saves for the rest of the session.
async function readSyncCapability(token: string) {
    let delay = 1500;
    while (token && useUserStore.getState().token === token) {
        try {
            return (await fetchUserConfig(token)).syncCapabilities?.userData === true;
        } catch {
            await new Promise(resolve => setTimeout(resolve, delay));
            delay = Math.min(30000, delay * 2);
        }
    }
    return false;
}

export default function UserLayout({ children }: { children: ReactNode }) {
    const pathname = usePathname();
    const router = useRouter();
    const user = useUserStore((state) => state.user);
    const isReady = useUserStore((state) => state.isReady);
    const token = useUserStore((state) => state.token);
    const owner = user?.id || "";
    const isCanvasEditor = /^\/canvas\/[^/]+/.test(pathname);
    const isProtectedPage = protectedPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));

    useEffect(() => {
        if (!isReady || !isProtectedPage || user) return;
        router.replace(`/login?redirect=${encodeURIComponent(pathname)}`);
    }, [isProtectedPage, isReady, pathname, router, user]);

    useEffect(() => {
        if (!isReady || (!!token !== !!owner)) return;
        const sync = readSyncCapability(token);
        void import("@/app/(user)/canvas/stores/use-canvas-store").then(({ startCanvasSession }) =>
            startCanvasSession(token, owner, sync)
        );
        void import("@/stores/use-asset-store").then(({ connectAssetSync }) =>
            connectAssetSync(token, owner, sync)
        );
    }, [isReady, owner, token]);

    return (
        <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
            {!isCanvasEditor && <AnnouncementBanner />}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
                {!isCanvasEditor && <AppSidebar />}
                <div className="min-h-0 min-w-0 flex-1 overflow-hidden">{isProtectedPage && (!isReady || !user) ? null : children}</div>
            </div>
            <AppConfigModal />
        </div>
    );
}
