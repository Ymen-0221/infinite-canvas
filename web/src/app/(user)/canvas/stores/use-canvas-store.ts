import { create } from "zustand";
import { shallow } from "zustand/vanilla/shallow";

import { nanoid } from "nanoid";
import localforage from "localforage";
import { localForageStorage } from "@/lib/localforage-storage";
import { pendingAssetKeys, useAssetStore } from "@/stores/use-asset-store";
import { collectImageStorageKeys, deleteImagePreviews } from "@/services/image-storage";
import { mediaLogCopy } from "@/services/api/generation-logs";
import { deleteCanvasProjects, listCanvasProjects, saveCanvasProject, syncCanvasProjects, watchCanvasHistory } from "@/services/api/canvas-tasks";
import { useCanvasUiStore } from "./use-canvas-ui-store";
import { useUserStore } from "@/stores/use-user-store";
import type { CanvasBackgroundMode } from "@/lib/canvas-theme";
import type { CanvasAgentConfig, CanvasAssistantSession, CanvasConnection, CanvasNodeData, CanvasPendingAgentRequest, ViewportTransform } from "../types";

export type CanvasSidePanelState = {
    open: boolean;
    width: number;
};

export const DEFAULT_CANVAS_SIDE_PANEL: CanvasSidePanelState = { open: true, width: 280 };
export const DEFAULT_CANVAS_AGENT_PANEL: CanvasSidePanelState = { open: false, width: 390 };

export type CanvasProject = {
    id: string;
    title: string;
    createdAt: string;
    updatedAt: string;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    agentConfig: CanvasAgentConfig | null;
    autoTitlePending: boolean;
    pendingAgentRequest?: CanvasPendingAgentRequest;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
    viewport: ViewportTransform;
    sidePanel: CanvasSidePanelState;
    agentPanel: CanvasSidePanelState;
};

type CanvasStore = {
    hydrated: boolean;
    refreshing: boolean;
    loadFailed: boolean;
    retry: () => void;
    projects: CanvasProject[];
    createProject: (title?: string, options?: { agentConfig?: CanvasAgentConfig; pendingAgentRequest?: CanvasPendingAgentRequest }) => string;
    importProject: (project: Partial<CanvasProject>) => string;
    openProject: (id: string) => CanvasProject | null;
    renameProject: (id: string, title: string) => void;
    deleteProjects: (ids: string[]) => void;
    updateProject: (id: string, patch: Partial<Pick<CanvasProject, "nodes" | "connections" | "chatSessions" | "activeChatId" | "agentConfig" | "autoTitlePending" | "backgroundMode" | "showImageInfo" | "viewport" | "sidePanel" | "agentPanel" | "pendingAgentRequest">>) => void;
};

const initialViewport: ViewportTransform = { x: 0, y: 0, k: 1 };
const CANVAS_STORE_KEY = "infinite-canvas:canvas_store";
const GUEST_KEY = CANVAS_STORE_KEY + ":guest";
type Session = {
    token: string;
    key: string;
    canSync: Promise<boolean>;
    changed: Set<string>;
    legacy: boolean;
    listing: boolean;
    renamed: Set<string>;
};
let session: Session | undefined;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let accountCanvasSyncEnabled = false;
type Editor = {
    session: string; read: (live?: CanvasNodeData[]) => Set<string>; token: string;
    removed?: string[]; closed?: boolean; sent?: boolean; watch?: AbortController;
    revision: () => number;
    saved?: { project: CanvasProject; revision: number };
};
const editors = new Map<string, Editor>();
type ProjectSave = { token: string; project: CanvasProject; editor?: Editor; timer?: ReturnType<typeof setTimeout> };
const pendingProjectSaves = new Map<string, ProjectSave>();

const serverKey = (key: string) => key.startsWith("server:") && !key.startsWith("server:webdav:");
const cloudKey = (key: string) => key.startsWith("http") || serverKey(key);

async function localReferences(exclude: string[], token: string, readShared = true) {
    const keys = await pendingAssetKeys(token, readShared);
    for (const [id, p] of pendingProjectSaves)
        if (p.token === token && !exclude.includes(id)) collectImageStorageKeys(p.project, keys, undefined, undefined, true);
    return [...keys].filter(cloudKey);
}

export function sameNodesExceptPosition(a: CanvasNodeData[], b: CanvasNodeData[]) {
    return a === b || (a.length === b.length && a.every((node, i) => {
        const other = b[i];
        return node === other || (node.metadata === other.metadata && node.id === other.id && node.type === other.type &&
            node.title === other.title && node.width === other.width && node.height === other.height);
    }));
}

export function trackCanvasHistory(id: string, read: Editor["read"], revision: () => number) {
    const editor: Editor = { session: nanoid(), read, revision, token: useUserStore.getState().token };
    editors.set(id, editor);
    return (keys?: Map<string, string>) => {
        editor.closed = true;
        editor.watch?.abort();
        const project = useCanvasStore.getState().openProject(id);
        const token = useUserStore.getState().token;
        if (project && editor.token === token) {
            if (keys) editor.removed = [...new Set(keys.values())].filter(serverKey);
            if (editor.sent || pendingProjectSaves.has(id) || editor.removed?.length) queueProjectSave(project, true);
            if (keys) useAssetStore.getState().cleanupImages(undefined, keys, token);
        }
        editors.delete(id);
    };
}

export function refreshClipboardHistory(id: string) {
    const editor = editors.get(id);
    if (!editor?.sent || editor.token !== useUserStore.getState().token) return;
    const project = useCanvasStore.getState().openProject(id);
    if (project) queueProjectSave(project);
}
const savingProjects = new Set<string>();

function scheduleSave(pending: ProjectSave, delay: number) {
    pending.timer = setTimeout(() => {
        pending.timer = undefined;
        void flushProjectSave(pending.project.id);
    }, delay);
}

function accountProject(project: CanvasProject) {
    return { ...project, nodes: project.nodes.map(n => n.metadata?.videoTaskTranslation
        ? { ...n, metadata: { ...n.metadata, videoTaskTranslation: mediaLogCopy(n.metadata.videoTaskTranslation) } } : n) };
}

async function flushProjectSave(id: string) {
    const pending = pendingProjectSaves.get(id);
    if (!pending || pending.timer || savingProjects.has(id) || !accountCanvasSyncEnabled || useUserStore.getState().token !== pending.token) return;
    savingProjects.add(id);
    const { token, project, editor } = pending;
    try {
        const revision = editor?.revision() ?? 0;
        const saved = editor?.saved;
        const moving = editor && !editor.closed && saved && saved.revision === revision && pendingProjectSaves.size === 1 &&
            shallow({ ...saved.project, nodes: project.nodes, updatedAt: project.updatedAt }, project) &&
            sameNodesExceptPosition(saved.project.nodes, project.nodes);
        const candidates = !moving && editor && !editor.closed ? [...editor.read(project.nodes)].filter(cloudKey) : [];
        const live = candidates.length ? collectImageStorageKeys(project, new Set(), undefined, undefined, true) : undefined;
        const held = live ? candidates.filter(key => !live.has(key)) : [];
        if (editor && held.length) editor.sent = true;
        const session = !moving && editor?.sent ? editor.session : undefined;
        const reply = await saveCanvasProject(token, accountProject(project), moving ? undefined : {
            session, held, removed: editor?.removed, keep: await localReferences([id], token, !!session || !!editor?.closed),
        });
        if (!editor || editor.closed || editor.token !== token || useUserStore.getState().token !== token) return;
        const stored = "watch" in reply ? reply.project : reply;
        editor.saved = stored.updatedAt === project.updatedAt ? { project, revision } : undefined;
        if (!session || !("watch" in reply)) return;
        editor.sent = reply.watch;
        if (reply.watch && !editor.watch) {
            editor.watch = new AbortController();
            void watchCanvasHistory(token, session, editor.watch.signal);
        } else if (!reply.watch) {
            editor.watch?.abort();
            editor.watch = undefined;
        }
    } catch (error) {
        if (editor) editor.saved = undefined;
        console.error("画布保存失败", error);
        const message = error instanceof Error ? error.message : "";
        if (message === "画布项目已删除") {
            if (pendingProjectSaves.get(id)?.token === token) cancelProjectSaves([id]);
            editor?.watch?.abort();
            if (editor) editor.closed = true;
        } else if (pendingProjectSaves.get(id) === pending && message !== "引用的云端文件已删除或正在删除" && message !== "云端文件删除处理中") {
            scheduleSave(pending, 5000);
        }
    } finally {
        savingProjects.delete(id);
        if (pendingProjectSaves.get(id) !== pending) void flushProjectSave(id);
        else if (!pending.timer) pendingProjectSaves.delete(id);
    }
}

function queueProjectSave(project: CanvasProject, immediate = false) {
    const token = useUserStore.getState().token;
    if (!token || !accountCanvasSyncEnabled) return cancelProjectSaves([project.id]);
    clearTimeout(pendingProjectSaves.get(project.id)?.timer);
    const editor = editors.get(project.id);
    if (editor && editor.token !== token) {
        editor.watch?.abort();
        Object.assign(editor, { token, saved: undefined, session: nanoid(), sent: false, watch: undefined });
    }
    const pending = { token, project, editor };
    pendingProjectSaves.set(project.id, pending);
    if (immediate) void flushProjectSave(project.id);
    else scheduleSave(pending, 400);
}

function cancelProjectSaves(ids: string[]) {
    ids.forEach((id) => {
        clearTimeout(pendingProjectSaves.get(id)?.timer);
        pendingProjectSaves.delete(id);
    });
}

async function readProjects(key: string): Promise<CanvasProject[] | null> {
    try {
        const value = await localForageStorage.getItem(key);
        const items = value && JSON.parse(value).state?.projects;
        return Array.isArray(items) ? items : null;
    } catch {
        return null;
    }
}

function writeProjects(key: string, projects: CanvasProject[]) {
    const raw = JSON.stringify({ state: { projects }, version: 0 });
    return Promise.resolve(localForageStorage.setItem(key, raw));
}

// Local image and media stores are shared by all accounts on this device.
export async function collectOtherCanvasKeys(keys: Set<string>) {
    const names = (await localforage.keys()).filter(key =>
        key === CANVAS_STORE_KEY || (key.startsWith(CANVAS_STORE_KEY + ":") && (!useCanvasStore.getState().hydrated || key !== session?.key))
    );
    for (const key of names) {
        const projects = await readProjects(key);
        if (projects) collectImageStorageKeys(projects, keys, undefined, undefined, true);
    }
}

function resetSession() {
    if (session && saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = undefined;
        void writeProjects(session.key, useCanvasStore.getState().projects).catch(() => {});
    }
    session = undefined;
    accountCanvasSyncEnabled = false;
    cancelProjectSaves([...pendingProjectSaves.keys()]);
    for (const editor of editors.values()) editor.watch?.abort();
    editors.clear();
    useCanvasUiStore.setState({ selectedProjectIds: [], editingProjectId: null, editingProjectTitle: "", deleteProjectIds: [] });
    useCanvasStore.setState({ projects: [], hydrated: false, refreshing: false, loadFailed: false });
}

export async function startCanvasSession(token: string, owner: string, canSync: Promise<boolean>) {
    const auth = useUserStore.getState();
    if (auth.token !== token || (auth.user?.id || "") !== owner || session?.token === token) return;
    const key = owner ? CANVAS_STORE_KEY + ":account:" + encodeURIComponent(owner) : GUEST_KEY;
    const current: Session = {
        token, key, canSync, changed: new Set(), legacy: false, listing: false, renamed: new Set(),
    };
    session = current;
    if (!token) {
        const projects = await readProjects(key) ?? [];
        if (session === current) useCanvasStore.setState({ projects, hydrated: true });
        return;
    }

    const remote = listCanvasProjects(token).catch(() => null);
    const cached = await readProjects(key);
    if (session !== current) return;
    current.legacy = !cached;
    // Only new guest projects have an unambiguous owner. Claim them once, under a cross-tab lock.
    const claimGuest = async () => {
        const guest = await readProjects(GUEST_KEY);
        if (!guest?.length || session !== current) return cached || [];
        const merged = mergeCanvasProjects(cached || [], guest);
        await writeProjects(key, merged);
        await writeProjects(GUEST_KEY, []);
        return merged;
    };
    const local = await (navigator.locks ? navigator.locks.request(GUEST_KEY, claimGuest) : claimGuest())
        .catch(() => cached || []);
    if (session !== current) return;
    useCanvasStore.setState({ projects: local, hydrated: local.length > 0, refreshing: true });
    void canSync.then(enabled => {
        if (session !== current || !enabled) return;
        accountCanvasSyncEnabled = true;
        for (const project of useCanvasStore.getState().projects) {
            if (current.changed.has(project.id) && !current.renamed.has(project.id)) queueProjectSave(project);
        }
    });
    await refreshProjects(current, local, remote);
}

// Never let a late list or sync response undo local changes made after the request started.
async function refreshProjects(current: Session, initial: CanvasProject[], request: Promise<CanvasProject[] | null>) {
    const { token } = current;
    current.listing = true;
    const remote = await request;
    if (session !== current) return;
    if (!remote) {
        current.listing = false;
        useCanvasStore.setState({ loadFailed: true, refreshing: false, hydrated: true });
        return;
    }
    const byId = new Map(remote.map(project => [project.id, project]));
    // The old cache was shared. Only take newer copies of IDs confirmed by this account.
    const old = current.legacy ? await readProjects(CANVAS_STORE_KEY) : null;
    if (session !== current) return;
    const local = old?.length ? mergeCanvasProjects(initial, old.filter(p => byId.has(p.id))) : initial;
    current.legacy = false;
    current.listing = false;
    // When a cached card was renamed, preserve newer remote nodes and connections.
    if (current.renamed.size) {
        const projects = useCanvasStore.getState().projects.map(p => {
            if (!current.renamed.has(p.id)) return p;
            const source = byId.get(p.id);
            const original = initial.find(item => item.id === p.id);
            const next = source && original && Date.parse(source.updatedAt) > Date.parse(original.updatedAt)
                ? { ...source, title: p.title, autoTitlePending: false, updatedAt: p.updatedAt } : p;
            queueProjectSave(next);
            return next;
        });
        current.renamed.clear();
        useCanvasStore.setState({ projects });
    }
    // Only the local copy has the full translation for a running video job.
    const localById = new Map(local.map(p => [p.id, p]));
    const apply = (projects: CanvasProject[], refreshing: boolean) => {
        for (const project of projects) {
            const saved = localById.get(project.id);
            if (!saved || saved === project) continue;
            for (const { id, metadata: m } of project.nodes) {
                if (m?.status !== "loading" || !m.videoTaskId || !m.videoTaskTranslation) continue;
                const old = saved.nodes.find(n => n.id === id)?.metadata;
                if (old?.videoTaskId === m.videoTaskId && old.videoTaskTranslation) m.videoTaskTranslation = old.videoTaskTranslation;
            }
        }
        const edits = useCanvasStore.getState().projects.filter(p => current.changed.has(p.id));
        const untouched = projects.filter(p => !current.changed.has(p.id));
        useCanvasStore.setState({ projects: mergeCanvasProjects(untouched, edits), hydrated: true, refreshing, loadFailed: false });
    };
    const missing = local.filter(p => !byId.has(p.id) && !current.changed.has(p.id));
    apply(mergeCanvasProjects(remote, local), missing.length > 0);
    const enabled = await current.canSync;
    if (session !== current) return;
    if (!enabled) {
        useCanvasStore.setState({ refreshing: false });
        return;
    }
    for (const project of local) {
        const other = byId.get(project.id);
        if (other && !current.changed.has(project.id) && Date.parse(project.updatedAt) > Date.parse(other.updatedAt)) queueProjectSave(project);
    }
    if (!missing.length) return;
    const toSync = missing.filter(p => !current.changed.has(p.id));
    if (!toSync.length) {
        useCanvasStore.setState({ refreshing: false });
        return;
    }
    try {
        const synced = await syncCanvasProjects(token, toSync.map(accountProject));
        if (session === current) apply(mergeCanvasProjects(synced, local.filter(p => byId.has(p.id))), false);
    } catch (error) {
        if (session !== current) return;
        if (error instanceof Error && (error.message.startsWith("媒体未转存") || error.message === "引用的云端文件已删除或正在删除" || error.message === "云端文件删除处理中")) {
            for (const p of toSync) if (!current.changed.has(p.id)) queueProjectSave(p);
        }
        useCanvasStore.setState({ refreshing: false, loadFailed: true });
    }
}

export function canOpenProject(state: CanvasStore, id: string) {
    return state.hydrated && (!state.refreshing || (!!session?.changed.has(id) && !session.renamed.has(id)));
}

export const useCanvasStore = create<CanvasStore>()((set, get) => ({
    hydrated: false,
    refreshing: false,
    loadFailed: false,
    projects: [],
    retry: () => {
        if (!session?.token || get().refreshing) return;
        set({ refreshing: true, loadFailed: false, hydrated: !!get().projects.length });
        void refreshProjects(session, get().projects, listCanvasProjects(session.token).catch(() => null));
    },
    createProject: (title = "未命名画布", options) => {
        const now = new Date().toISOString();
        const id = nanoid();
        const project: CanvasProject = {
            id,
            title,
            createdAt: now,
            updatedAt: now,
            nodes: [],
            connections: [],
            chatSessions: [],
            activeChatId: null,
            agentConfig: options?.agentConfig || null,
            autoTitlePending: true,
            pendingAgentRequest: options?.pendingAgentRequest,
            backgroundMode: "lines",
            showImageInfo: false,
            viewport: initialViewport,
            sidePanel: DEFAULT_CANVAS_SIDE_PANEL,
            agentPanel: options?.pendingAgentRequest ? { ...DEFAULT_CANVAS_AGENT_PANEL, open: true } : DEFAULT_CANVAS_AGENT_PANEL,
        };
        set((state) => ({
            projects: [project, ...state.projects],
        }));
        session?.changed.add(id);
        queueProjectSave(project);
        return id;
    },
    importProject: (source) => {
        const now = new Date().toISOString();
        const project: CanvasProject = {
            id: nanoid(),
            title: source.title || "导入画布",
            createdAt: source.createdAt || now,
            updatedAt: now,
            nodes: source.nodes || [],
            connections: source.connections || [],
            chatSessions: (source.chatSessions || []).map((session) => ({ ...session, codexThreadId: undefined, codexServiceId: undefined })),
            activeChatId: source.activeChatId || null,
            agentConfig: source.agentConfig || null,
            autoTitlePending: false,
            backgroundMode: source.backgroundMode || "lines",
            showImageInfo: source.showImageInfo || false,
            viewport: source.viewport || initialViewport,
            sidePanel: source.sidePanel || DEFAULT_CANVAS_SIDE_PANEL,
            agentPanel: source.agentPanel || DEFAULT_CANVAS_AGENT_PANEL,
        };
        set((state) => ({
            projects: [project, ...state.projects],
        }));
        session?.changed.add(project.id);
        queueProjectSave(project);
        return project.id;
    },
    openProject: (id) =>
        get().projects.find((item) => item.id === id) || null,
    renameProject: (id, title) => {
        const project = get().projects.find(
            (item) => item.id === id,
        );
        if (!project) return;
        const nextProject = {
            ...project,
            title: title.trim() || project.title,
            autoTitlePending: false,
            updatedAt: new Date().toISOString(),
        };
        set((state) => ({
            projects: state.projects.map((item) =>
                item.id === id ? nextProject : item,
            ),
        }));
        session?.changed.add(id);
        if (session?.listing || session?.renamed.has(id)) session.renamed.add(id);
        else queueProjectSave(nextProject);
    },
    deleteProjects: (ids) => {
        const token = useUserStore.getState().token;
        const editor = ids.length === 1 ? editors.get(ids[0]) : undefined;
        const selected = new Set(ids);
        const removed = get().projects.filter(p => selected.has(p.id));
        const keys = new Map<string, string>();
        collectImageStorageKeys(removed, new Set(), undefined, keys, true).forEach(k => keys.set(k, k));
        editor?.read(removed[0]?.nodes).forEach(k => keys.set(k, k));
        const removedKeys = [...new Set(keys.values())].filter(serverKey);
        for (const id of ids) session?.changed.add(id);
        cancelProjectSaves(ids);
        void deleteImagePreviews(removed.flatMap(p => p.nodes.map(node => `canvas-node:${p.id}:${node.id}`)));
        set({ projects: get().projects.filter(project => !selected.has(project.id)) });
        const send = async () => {
            if (useUserStore.getState().token !== token) return;
            try {
                if (token) {
                    const keep = await localReferences(ids, token);
                    if (useUserStore.getState().token !== token) return;
                    await deleteCanvasProjects(ids, keep, editor?.session, removedKeys);
                }
            } catch (error) {
                console.error("画布删除同步失败", error);
                setTimeout(send, 5000);
                return;
            }
            if (useUserStore.getState().token === token) useAssetStore.getState().cleanupImages(undefined, keys, token);
        };
        void send();
    },
    updateProject: (id, patch) => {
        const project = get().projects.find(
            (item) => item.id === id,
        );
        if (!project) return;
        const nextProject = {
            ...project,
            ...patch,
            updatedAt: new Date().toISOString(),
        };
        set((state) => ({
            projects: state.projects.map((item) =>
                item.id === id ? nextProject : item,
            ),
        }));
        session?.changed.add(id);
        queueProjectSave(nextProject);
    },
}));

useCanvasStore.subscribe(({ projects, hydrated }, previous) => {
    if (!session || !hydrated || projects === previous.projects) return;
    if (!session.token && !previous.hydrated) return;
    const { key } = session;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
        saveTimer = undefined;
        void writeProjects(key, projects).catch(() => {});
    }, 400);
});

useUserStore.subscribe((next, prior) => {
    if (next.token !== prior.token || next.user?.id !== prior.user?.id) resetSession();
});

export function mergeCanvasProjects(
    remoteProjects: CanvasProject[],
    localProjects: CanvasProject[],
): CanvasProject[] {
    const projects = new Map<string, CanvasProject>();
    [...localProjects, ...remoteProjects].forEach((project) => {
        const previous = projects.get(project.id);
        if (
            !previous ||
            Date.parse(project.updatedAt || "") >=
            Date.parse(previous.updatedAt || "")
        ) {
            projects.set(project.id, project);
        }
    });
    return Array.from(projects.values()).sort(
        (a, b) =>
            Date.parse(b.updatedAt || "") -
            Date.parse(a.updatedAt || ""),
    );
}
