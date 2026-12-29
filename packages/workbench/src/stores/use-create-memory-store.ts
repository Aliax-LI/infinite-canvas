import { create } from "zustand";
import { nanoid } from "nanoid";
import { storage } from "@workbench/services/storage/runtime";

export const CREATE_AGENT_MEMORY_STORAGE_KEY = "create-agent-memory";
export const MAX_CREATE_AGENT_MEMORIES = 30;
const MAX_MEMORY_CONTENT_LENGTH = 240;

export type CreateAgentMemoryCategory = "style" | "character" | "preference";

export type CreateAgentMemory = {
    id: string;
    category: CreateAgentMemoryCategory;
    content: string;
    updatedAt: number;
};

type PersistedMemoryState = {
    enabled: boolean;
    memories: CreateAgentMemory[];
};

export type SaveMemoryResult =
    | { ok: true; memory: CreateAgentMemory; updated: boolean }
    | { ok: false; reason: "empty" | "limit_reached"; message: string };

type CreateMemoryStore = {
    hydrated: boolean;
    enabled: boolean;
    memories: CreateAgentMemory[];
    load: () => Promise<void>;
    setEnabled: (enabled: boolean) => Promise<void>;
    saveMemory: (input: { id?: string; category?: CreateAgentMemoryCategory; content: string }) => Promise<SaveMemoryResult>;
    removeMemory: (id: string) => Promise<boolean>;
    clearMemories: () => Promise<void>;
};

let loading: Promise<void> | undefined;
let subscribed = false;

function normalizeContent(raw: string) {
    return raw.trim().replace(/\n{3,}/g, "\n\n").slice(0, MAX_MEMORY_CONTENT_LENGTH);
}

function normalizePersisted(raw: PersistedMemoryState | null | undefined): PersistedMemoryState {
    const enabled = raw?.enabled !== false;
    const memories = Array.isArray(raw?.memories)
        ? raw.memories.flatMap((entry): CreateAgentMemory[] => {
            if (!entry || typeof entry.id !== "string" || typeof entry.content !== "string") return [];
            const content = normalizeContent(entry.content);
            if (!content) return [];
            const category: CreateAgentMemoryCategory =
                entry.category === "style" || entry.category === "character" ? entry.category : "preference";
            return [{ id: entry.id, category, content, updatedAt: Number(entry.updatedAt) || Date.now() }];
        })
        : [];
    return { enabled, memories };
}

async function persist(state: PersistedMemoryState) {
    await storage.agentRecords.setItem(CREATE_AGENT_MEMORY_STORAGE_KEY, state);
}

function subscribeStorage() {
    if (subscribed) return;
    subscribed = true;
    storage.agentRecords.subscribe?.((key) => {
        if (key !== null && key !== CREATE_AGENT_MEMORY_STORAGE_KEY) return;
        void storage.agentRecords.getItem<PersistedMemoryState>(CREATE_AGENT_MEMORY_STORAGE_KEY)
            .then((raw) => {
                const next = normalizePersisted(raw);
                useCreateMemoryStore.setState({ ...next, hydrated: true });
            })
            .catch((error) => console.error("[create-memory] refresh failed", error));
    });
}

export const useCreateMemoryStore = create<CreateMemoryStore>((set, get) => ({
    hydrated: false,
    enabled: true,
    memories: [],
    load() {
        subscribeStorage();
        if (loading) return loading;
        loading = storage.agentRecords.getItem<PersistedMemoryState>(CREATE_AGENT_MEMORY_STORAGE_KEY)
            .then((raw) => {
                const next = normalizePersisted(raw);
                set({ ...next, hydrated: true });
            })
            .catch((error) => {
                console.error("[create-memory] load failed", error);
                set({ hydrated: true });
            })
            .finally(() => {
                loading = undefined;
            });
        return loading;
    },
    async setEnabled(enabled) {
        const next: PersistedMemoryState = { enabled, memories: get().memories };
        set({ enabled });
        await persist(next);
    },
    async saveMemory(input) {
        if (!get().hydrated) await get().load();
        const content = normalizeContent(input.content);
        if (!content) return { ok: false, reason: "empty", message: "记忆内容不能为空。" };
        const category: CreateAgentMemoryCategory =
            input.category === "style" || input.category === "character" ? input.category : "preference";
        const current = get().memories;
        const matchIndex = input.id
            ? current.findIndex((item) => item.id === input.id)
            : current.findIndex((item) => item.content === content);
        const now = Date.now();
        if (matchIndex >= 0) {
            const target = current[matchIndex];
            const updated: CreateAgentMemory = { id: target.id, category, content, updatedAt: now };
            const memories = [updated, ...current.filter((_, index) => index !== matchIndex)];
            set({ memories });
            await persist({ enabled: get().enabled, memories });
            return { ok: true, memory: updated, updated: true };
        }
        if (current.length >= MAX_CREATE_AGENT_MEMORIES) {
            return {
                ok: false,
                reason: "limit_reached",
                message: `创作记忆已达 ${MAX_CREATE_AGENT_MEMORIES} 条上限。请传入已有记忆 id 覆盖更新、先删除过期记忆，或提示用户在「AI 助手设置 → 创作记忆」中清理。`,
            };
        }
        const created: CreateAgentMemory = { id: nanoid(8), category, content, updatedAt: now };
        const memories = [created, ...current];
        set({ memories });
        await persist({ enabled: get().enabled, memories });
        return { ok: true, memory: created, updated: false };
    },
    async removeMemory(id) {
        if (!get().hydrated) await get().load();
        const current = get().memories;
        const memories = current.filter((item) => item.id !== id);
        if (memories.length === current.length) return false;
        set({ memories });
        await persist({ enabled: get().enabled, memories });
        return true;
    },
    async clearMemories() {
        if (!get().hydrated) await get().load();
        set({ memories: [] });
        await persist({ enabled: get().enabled, memories: [] });
    },
}));

export const createMemoryCategoryLabels: Record<CreateAgentMemoryCategory, string> = {
    style: "画风",
    character: "角色",
    preference: "偏好",
};
