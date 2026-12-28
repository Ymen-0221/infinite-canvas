"use client";

import { create } from "zustand";
import { useEffect } from "react";
import { persist, type PersistStorage, type StorageValue } from "zustand/middleware";

import { nanoid } from "nanoid";
import localforage from "localforage";
import { localForageStorage } from "@/lib/localforage-storage";
import { cleanupUnusedImages, collectImageStorageKeys, resolveImageUrl, STORAGE_SYNC_FAILED_EVENT, uploadImage } from "@/services/image-storage";
import { cleanupUnusedMedia, resolveMediaUrl } from "@/services/file-storage";
import { fetchUserAssetData, syncUserAssetData } from "@/services/api/user-config";
import { useUserStore } from "@/stores/use-user-store";

export type AssetKind = "text" | "image" | "video" | "audio";
export type TextAsset = AssetBase<"text"> & { data: { content: string } };
export type ImageAsset = AssetBase<"image"> & { data: { dataUrl: string; storageKey?: string; width: number; height: number; bytes: number; mimeType: string } };
export type VideoAsset = AssetBase<"video"> & { data: { url: string; storageKey?: string; width: number; height: number; bytes: number; mimeType: string } };
export type AudioAsset = AssetBase<"audio"> & { data: { url: string; storageKey?: string; bytes?: number; mimeType: string; durationMs?: number } };
export type Asset = TextAsset | ImageAsset | VideoAsset | AudioAsset;

type AssetBase<T extends AssetKind> = {
    id: string;
    kind: T;
    title: string;
    coverUrl: string;
    coverStorageKey?: string;
    tags: string[];
    category?: string;
    source?: string;
    createdAt: string;
    updatedAt: string;
    metadata?: Record<string, unknown>;
};

type AssetStore = {
    pending?: Record<string, { owner: string; change: string; edit: boolean; cleanup: string[]; blocked?: boolean }>;
    assets: Asset[];
    owner?: string;
    addAsset: (asset: Omit<Asset, "id" | "createdAt" | "updatedAt">) => string;
    updateAsset: (id: string, patch: Partial<Omit<Asset, "id" | "createdAt">>) => void;
    removeAsset: (id: string) => void;
    hydrateAccountAssets: (token: string) => Promise<void>;
    syncAccountAssets: (token: string) => Promise<void>;
    stopAccountAssetSync: () => void;
    cleanupImages: (extra?: unknown, storageKeys?: ReadonlyMap<string, string>, ownerToken?: string) => void;
};

const ASSET_STORE_KEY = "infinite-canvas:asset_store";
const assetKey = (owner: string) => ASSET_STORE_KEY + (owner ? ":account:" + encodeURIComponent(owner) : ":guest");
let activeAssetSyncToken: string | undefined;
let accountAssetSyncEnabled: boolean | undefined;
let assetSync = Promise.resolve();
let ready = Promise.resolve();
let cacheReady = false;

// Local blobs are shared. Include the older unscoped cache and inactive accounts before deleting any.
export async function collectStoredAssetKeys(keys = new Set<string>()) {
    const current = assetKey(useUserStore.getState().user?.id || "");
    collectImageStorageKeys(useAssetStore.getState().assets, keys, undefined, undefined, true);
    for (const name of await localforage.keys()) {
        if (name !== ASSET_STORE_KEY && !name.startsWith(ASSET_STORE_KEY + ":")) continue;
        if (cacheReady && name === current) continue;
        const raw = await localForageStorage.getItem(name);
        if (raw) collectImageStorageKeys(JSON.parse(raw).state.assets, keys, undefined, undefined, true);
    }
    return keys;
}

export async function pendingAssetKeys(token: string, readShared: boolean) {
    const keys = new Set<string>();
    const owner = useUserStore.getState().user?.id;
    if (!owner || !token) return keys;
    await ready;
    const states = [useAssetStore.getState()];
    if (readShared) {
        const key = assetKey(owner);
        const read = () => localForageStorage.getItem(key);
        const value = await (navigator.locks ? navigator.locks.request(key, read) : read());
        if (value) states.push((JSON.parse(value) as StorageValue<AssetStore>).state);
    }
    if (useUserStore.getState().token !== token) throw new Error("登录状态已变化");
    for (const { assets, pending } of states) {
        if (!pending || !Object.keys(pending).length) continue;
        for (const a of assets) {
            const p = pending[a.id];
            if (p?.owner === owner && !p.blocked && !p.edit) collectImageStorageKeys(a, keys, undefined, undefined, true);
        }
    }
    return keys;
}
let syncTimer: number | null = null;

type AssetSnapshot = { assets: Asset[] };

// Pending edits keep syncing even when no asset browser is open.
const useAssetSession = create<{ owner: string; status: "idle" | "loading" | "ready" | "error" }>(() => ({ owner: "", status: "idle" }));
const emptyAssets: Asset[] = [];

export function connectAssetSync(token: string, owner: string, enabled: Promise<boolean>) {
    const auth = useUserStore.getState();
    if (token !== auth.token || owner !== (auth.user?.id || "") || token === activeAssetSyncToken) return;
    activeAssetSyncToken = token;
    const key = assetKey(owner);
    const schedulePending = () => {
        if (cacheReady && accountAssetSyncEnabled && Object.values(useAssetStore.getState().pending || {}).some(p => !p.blocked && p.owner === owner))
            scheduleAssetSync();
    };
    void enabled.then(value => {
        if (token !== activeAssetSyncToken) return;
        accountAssetSyncEnabled = value;
        schedulePending();
    });
    ready = (async () => {
        const saved = await assetStorage.getItem(key);
        if (token !== activeAssetSyncToken) return;
        const local = saved?.state;
        const state = useAssetStore.getState();
        const pending = { ...local?.pending, ...state.pending };
        const assets = [...state.assets, ...(local?.assets || []).filter(a => !state.pending?.[a.id])];
        lastPending = local?.pending;
        // Include additions made by a workbench while IndexedDB was still opening.
        cacheReady = !!state.assets.length || (!!owner && saved?.version === undefined);
        useAssetStore.setState({ owner, assets, pending });
        cacheReady = true;
        useAssetSession.setState({ owner, status: token ? "idle" : "ready" });
        schedulePending();
    })().catch(() => {
        if (token === activeAssetSyncToken) useAssetSession.setState({ owner, status: "error" });
    });
}

export function useAccountAssets(open = true) {
    const token = useUserStore(state => state.token);
    const owner = useUserStore(state => state.user?.id);
    const session = useAssetSession();
    const assets = useAssetStore(state => state.assets);
    const cachedOwner = useAssetStore(state => state.owner);
    const active = (owner || "") === session.owner && token === activeAssetSyncToken;
    useEffect(() => {
        if (!open || !active || !token || !cacheReady || useAssetSession.getState().status !== "idle") return;
        useAssetSession.setState({ status: "loading" });
        const pending = useAssetSession.getState();
        const finish = (status: "ready" | "error") => {
            if (pending === useAssetSession.getState()) useAssetSession.setState({ status });
        };
        void useAssetStore.getState().hydrateAccountAssets(token).then(() => finish("ready"), () => finish("error"));
    }, [open, active, token, session.status]);
    const loaded = active && session.status === "ready";
    const visible = (owner || "") === cachedOwner;
    const failed = active && session.status === "error";
    return {
        assets: visible ? assets : emptyAssets,
        loading: !loaded && !failed,
        failed,
        retry: () => {
            if (cacheReady) useAssetSession.setState({ status: "idle" });
            else window.location.reload();
        },
    };
}

export async function resolveStoredAsset(asset: Asset, localOnly = false): Promise<Asset> {
    if (asset.coverStorageKey) asset = { ...asset, coverUrl: await resolveImageUrl(asset.coverStorageKey, asset.coverUrl).catch(() => asset.coverUrl) };
    if (asset.kind === "video" && asset.data.storageKey) return { ...asset, data: { ...asset.data, url: await resolveMediaUrl(asset.data.storageKey, asset.data.url) } };
    if (asset.kind === "audio" && asset.data.storageKey) return { ...asset, data: { ...asset.data, url: await resolveMediaUrl(asset.data.storageKey, asset.data.url) } };
    if (asset.kind !== "image") return asset;
    if (asset.data.storageKey)
        return {
            ...asset,
            coverUrl: !asset.coverStorageKey && asset.coverUrl.startsWith("blob:") ? await resolveImageUrl(asset.data.storageKey, asset.coverUrl) : asset.coverUrl,
            data: { ...asset.data, dataUrl: await resolveImageUrl(asset.data.storageKey, asset.data.dataUrl) },
        };
    if (!/^data:/i.test(asset.data.dataUrl)) return asset;
    const image = await uploadImage(asset.data.dataUrl, { localOnly });
    return { ...asset, coverUrl: !asset.coverStorageKey && asset.coverUrl === asset.data.dataUrl ? image.url : asset.coverUrl, data: { ...asset.data, dataUrl: image.url, storageKey: image.storageKey, bytes: image.bytes, mimeType: image.mimeType } };
}

let lastPending: AssetStore["pending"];
const assetStorage: PersistStorage<AssetStore> = {
    getItem: async (name) => {
        const { token, user } = useUserStore.getState();
        const owner = user?.id;
        const value = await localForageStorage.getItem(name);
        if (token !== activeAssetSyncToken) return null;
        if (!value && owner) {
            // Only pending changes have an explicit owner in the old shared snapshot.
            const legacy = await localForageStorage.getItem(ASSET_STORE_KEY);
            if (!legacy) return null;
            const { assets, pending } = (JSON.parse(legacy) as StorageValue<AssetStore>).state;
            const changes = Object.fromEntries(Object.entries(pending || {}).filter(([, p]) => p.owner === owner));
            return { state: { owner, pending: changes, assets: assets.filter(a => changes[a.id]) } as AssetStore };
        }
        if (!value) return null;
        const parsed = JSON.parse(value) as StorageValue<AssetStore>;
        // Resolving server URLs may fetch files. Wait until the asset browser opens.
        parsed.state.assets = await Promise.all(parsed.state.assets.map(a =>
            owner && (a.coverStorageKey?.startsWith("server:") || (a.kind !== "text" && a.data.storageKey?.startsWith("server:"))) ? a : resolveStoredAsset(a, true).catch(() => a),
        ));
        return parsed;
    },
    setItem: (_, value) => {
        if (!cacheReady) return;
        const name = assetKey(value.state.owner || "");
        const previous = lastPending;
        const { assets, pending } = value.state;
        lastPending = pending;
        const owner = useUserStore.getState().user?.id;
        if (!owner || !pending || !navigator.locks) return localForageStorage.setItem(name, JSON.stringify(value));
        return navigator.locks.request(name, async () => {
            const raw = await localForageStorage.getItem(name);
            const disk = raw && (JSON.parse(raw) as StorageValue<AssetStore>).state;
            if (disk && disk.pending) {
                const keep = new Map(Object.entries(disk.pending).filter(([id, p]) =>
                    p.owner === owner && previous?.[id]?.change !== p.change && (!pending[id] || pending[id] === previous?.[id])));
                if (keep.size) value.state = {
                    ...value.state, pending: { ...pending, ...Object.fromEntries(keep) },
                    assets: [...disk.assets.filter(a => keep.has(a.id)), ...assets.filter(a => !keep.has(a.id))],
                };
            }
            await localForageStorage.setItem(name, JSON.stringify(value));
        });
    },
    removeItem: (name) => localForageStorage.removeItem(name),
};

export const useAssetStore = create<AssetStore>()(
    persist(
        (set, get) => ({
            assets: [],
            addAsset: (asset) => {
                const now = new Date().toISOString();
                const id = nanoid();
                saveAsset(id, { ...asset, id, createdAt: now, updatedAt: now } as Asset);
                return id;
            },
            updateAsset: (id, patch) => saveAsset(id, undefined, patch),
            removeAsset: id => saveAsset(id),
            hydrateAccountAssets: async (token) => {
                if (!token || token !== activeAssetSyncToken) return;
                return serialAssetSync(token, async () => {
                    const remote = await fetchUserAssetData<AssetSnapshot>(token);
                    if (token !== useUserStore.getState().token || token !== activeAssetSyncToken) return;
                    const remoteAssets = await Promise.all(
                        (Array.isArray(remote?.assets) ? remote.assets : []).map((asset) =>
                            asset.coverStorageKey || (asset.kind !== "text" && asset.data.storageKey) ? resolveStoredAsset(asset).catch(() => asset) : asset,
                        ),
                    );
                    if (token !== useUserStore.getState().token || token !== activeAssetSyncToken) return;
                    if (accountAssetSyncEnabled !== false) {
                        const owner = useUserStore.getState().user?.id;
                        const pending = Object.fromEntries(Object.entries(get().pending || {}).filter(([, p]) => owner && p.owner === owner));
                        set({ owner, pending, assets: [...get().assets.filter(a => pending[a.id]), ...remoteAssets.filter(a => !pending[a.id])] });
                    } else {
                        const localHasAssets = get().assets.length > 0;
                        if (!localHasAssets && remoteAssets.length) {
                            set({ assets: remoteAssets });
                        }
                    }
                });
            },
            syncAccountAssets: async (token) => {
                if (!token || token !== activeAssetSyncToken || !accountAssetSyncEnabled) return;
                return serialAssetSync(token, async () => {
                    const owner = useUserStore.getState().user?.id;
                    const pending = new Map(Object.entries(get().pending || {}).filter(([, p]) => owner && p.owner === owner && !p.blocked));
                    if (!pending.size || token !== activeAssetSyncToken) return;
                    const edits: Record<string, Partial<Asset>> = Object.create(null);
                    const removed = new Set(pending.keys());
                    const assets = get().assets.filter(({ id, title, tags, category, source, updatedAt }) => {
                        if (!removed.delete(id)) return false;
                        if (!pending.get(id)?.edit) return true;
                        edits[id] = { title, tags, category, source, updatedAt };
                        return false;
                    });
                    const blocked = new Set<string>(), retry = new Set<string>();
                    const missing = "引用的云端文件已删除或正在删除", deleting = "云端文件删除处理中";
                    const hasEdits = Object.keys(edits).length > 0;
                    const send = async (items: Asset[], batch = true): Promise<void> => {
                        if (token !== useUserStore.getState().token) return;
                        const drop = batch && !retry.size ? [...removed] : [];
                        if (!items.length && !drop.length && !hasEdits) return;
                        try {
                            const result = await syncUserAssetData(token, {
                                assets: items, removed: drop, edits: batch ? edits : undefined, reportMissing: items.length > 1,
                            });
                            if (!result || !("missing" in result)) return;
                            const ids = result.missing as Record<string, boolean>;
                            for (const a of items) {
                                const key = a.kind !== "text" && a.data.storageKey;
                                if (key && key.startsWith("server:") && ids[key.slice(7)] === true) blocked.add(a.id);
                            }
                            const valid = items.filter(a => !blocked.has(a.id));
                            if (valid.length === items.length) throw new Error(missing);
                            return send(valid);
                        } catch (error) {
                            if (!items.length || !(error instanceof Error) || ![missing, deleting].includes(error.message) && !error.message.startsWith("媒体未转存")) throw error;
                            if (error.message.startsWith("媒体未转存")) window.dispatchEvent(new CustomEvent(STORAGE_SYNC_FAILED_EVENT, { detail: error.message }));
                            if (!batch || (items.length === 1 && !drop.length && !hasEdits)) {
                                (error.message === deleting ? retry : blocked).add(items[0].id);
                                return;
                            }
                            for (const item of items.reverse()) await send([item], false);
                            if (retry.size) removed.forEach(id => retry.add(id));
                            return send([]);
                        }
                    };
                    await send(assets);
                    if (token !== activeAssetSyncToken || token !== useUserStore.getState().token) return;
                    const remaining = { ...get().pending }, keys = new Map<string,string>();
                    for (const [id, p] of pending) if (remaining[id] === p && !retry.has(id)) {
                        if (blocked.has(id)) { remaining[id] = { ...p, blocked: true }; continue; }
                        delete remaining[id];
                        p.cleanup.forEach(k => keys.set(k,k));
                    }
                    set({ pending: remaining });
                    if (keys.size) get().cleanupImages(undefined, keys, token);
                    if (retry.size && !syncTimer) syncTimer = window.setTimeout(scheduleAssetSync, 5000);
                });
            },
            stopAccountAssetSync: () => {
                activeAssetSyncToken = undefined;
                accountAssetSyncEnabled = undefined;
                if (syncTimer) window.clearTimeout(syncTimer);
                syncTimer = null;
            },
            cleanupImages: (extra, storageKeys, ownerToken = useUserStore.getState().token) => {
                let attempt = 0;
                const run = async () => {
                    if (useUserStore.getState().token !== ownerToken) return;
                    try {
                        const { useCanvasStore, collectOtherCanvasKeys } = await import("@/app/(user)/canvas/stores/use-canvas-store");
                        const { loadLocalAgentSkills, useAgentSkillStore } = await import("@/stores/use-agent-skill-store");
                        const keys = await pendingAssetKeys(ownerToken, !!storageKeys?.size);
                        await collectOtherCanvasKeys(keys);
                        await collectStoredAssetKeys(keys);
                        await Promise.all(["image_generation_logs", "video_generation_logs"].map(storeName =>
                            localforage.createInstance({ name: "infinite-canvas", storeName }).iterate(log => {
                                collectImageStorageKeys(log, keys, storageKeys, undefined, true);
                            })));
                        await useAgentSkillStore.getState().loadSkills();
                        const skillStore = useAgentSkillStore.getState();
                        const localSkills = ownerToken ? await loadLocalAgentSkills() : [];
                        const { useConfigStore } = await import("@/stores/use-config-store");
                        const used = { assets: get().assets, projects: useCanvasStore.getState().projects, extra, elements: useConfigStore.getState().config.videoElementList,
                            skills: [...skillStore.systemSkills, ...skillStore.userSkills, ...localSkills] };
                        storageKeys = await cleanupUnusedImages(used, storageKeys, ownerToken, keys);
                        if (useUserStore.getState().token === ownerToken) await cleanupUnusedMedia(keys);
                    } catch (error) {
                        console.error("媒体引用检查或清理失败", error);
                    }
                    if (storageKeys?.size && attempt < 4) window.setTimeout(run, [5000, 60000, 300000][Math.min(attempt++, 2)]);
                };
                window.setTimeout(run, 0);
            },
        }),
        {
            name: ASSET_STORE_KEY,
            storage: assetStorage,
            skipHydration: true,
            partialize: (state) => ({ assets: state.assets, pending: state.pending, owner: state.owner }) as StorageValue<AssetStore>["state"],
        },
    ),
);

useUserStore.subscribe((next, prior) => {
    if (next.token === prior.token && next.user?.id === prior.user?.id) return;
    useAssetStore.getState().stopAccountAssetSync();
    cacheReady = false;
    lastPending = undefined;
    useAssetStore.setState({ owner: undefined, pending: {}, assets: [] });
    useAssetSession.setState({ owner: "", status: "idle" });
});

function serialAssetSync(token: string, run: () => Promise<void>) {
    const request = assetSync.then(() => {
        if (token !== useUserStore.getState().token) throw new Error("登录状态已变化");
        return run();
    });
    assetSync = request.catch(() => {});
    return request;
}

function saveAsset(id: string, asset?: Asset, patch?: Parameters<AssetStore["updateAsset"]>[1]) {
    const { token, user } = useUserStore.getState();
    const state = useAssetStore.getState();
    const local = state.assets;
    const old = local.find(a => a.id === id);
    if (!old && !asset) return;
    const next = patch ? { ...old, ...patch, updatedAt: new Date().toISOString() } as Asset : asset;
    const edit = !!old && !!next && old.kind === next.kind && old.data === next.data &&
        old.coverUrl === next.coverUrl && old.coverStorageKey === next.coverStorageKey && old.metadata === next.metadata;
    const key = old && old.kind !== "text" && old.data.storageKey;
    const cleanup = key && (!next || next.kind === "text" || next.data.storageKey !== key) ? [key] : [];
    if (old?.coverStorageKey && old.coverStorageKey !== next?.coverStorageKey) cleanup.push(old.coverStorageKey);
    const sync = token && user && accountAssetSyncEnabled !== false;
    const pending = { ...state.pending };
    if (sync) {
        const prior = pending[id]?.owner === user.id ? pending[id] : undefined;
        pending[id] = { owner: user.id, change: nanoid(), edit: edit && (prior?.edit ?? true), cleanup: [...(prior?.cleanup || []), ...cleanup] };
    }
    useAssetStore.setState({ owner: user?.id || "", pending, assets: !next ? local.filter(a => a.id !== id)
        : old ? local.map(a => a.id === id ? next : a) : [next, ...local] });
    if (sync && cacheReady) scheduleAssetSync();
    if (!sync && cleanup.length) state.cleanupImages(undefined, new Map(cleanup.map(k => [k,k])), token);
}

function scheduleAssetSync() {
    if (syncTimer) window.clearTimeout(syncTimer);
    const token = useUserStore.getState().token;
    syncTimer = window.setTimeout(() => {
        syncTimer = null;
        void useAssetStore.getState().syncAccountAssets(token).catch(() => {
            if (token === activeAssetSyncToken && token === useUserStore.getState().token && Object.keys(useAssetStore.getState().pending || {}).length)
                syncTimer = window.setTimeout(scheduleAssetSync, 5000);
        });
    }, 600);
}

export function mergeAssets(remoteAssets: Asset[], localAssets: Asset[]) {
    const records = new Map<string, Asset>();
    [...localAssets, ...remoteAssets].forEach((asset) => {
        const previous = records.get(asset.id);
        if (!previous || Date.parse(asset.updatedAt || "") >= Date.parse(previous.updatedAt || "")) {
            records.set(asset.id, asset);
        }
    });
    return Array.from(records.values()).sort((a, b) => Date.parse(b.updatedAt || "") - Date.parse(a.updatedAt || ""));
}
