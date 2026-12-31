import { networkFetch } from "@workbench/services/network/runtime";

export const SUB2API_EMBED_IMAGE_KEY_NAME = "无限画布-生图";
export const SUB2API_EMBED_AGENT_KEY_NAME = "无限画布-Agent";
export const SUB2API_EMBED_DEFAULT_IMAGE_MODEL = "gpt-image-2";
export const SUB2API_EMBED_DEFAULT_TEXT_MODEL = "gpt-6.1-sol";

type Sub2ApiEnvelope<T> = { code: number; message?: string; data?: T };
export type Sub2ApiKeyRecord = {
    id: number;
    key: string;
    name: string;
    status?: string;
    group_id?: number | null;
    group?: { id?: number; name?: string } | null;
};
type Sub2ApiGroupRecord = { id: number; name?: string; is_default?: boolean; default?: boolean };
type Sub2ApiGroupList = { items?: Sub2ApiGroupRecord[]; total?: number };
type Sub2ApiKeyList = { items: Sub2ApiKeyRecord[]; total: number };

export class Sub2ApiRequestError extends Error {
    code?: string;

    constructor(message: string, code?: string) {
        super(message);
        this.code = code;
    }
}

function normalizeSub2ApiHost(srcHost: string) {
    const url = new URL(srcHost.trim());
    return url.origin;
}

function sub2ApiV1Base(srcHost: string) {
    return `${normalizeSub2ApiHost(srcHost)}/api/v1`;
}

function isUsableApiKeyPlaintext(key: string | undefined) {
    const value = key?.trim();
    if (!value || value.length < 12) return false;
    if (/[*…]/.test(value)) return false;
    return true;
}

async function sub2ApiRequest<T>(srcHost: string, sessionToken: string, path: string, init?: RequestInit): Promise<T> {
    const response = await networkFetch(`${sub2ApiV1Base(srcHost)}${path}`, {
        ...init,
        headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            Authorization: `Bearer ${sessionToken.trim()}`,
            "X-User-UI-Request": "1",
            ...(init?.headers || {}),
        },
    });
    const body = (await response.json().catch(() => ({}))) as Sub2ApiEnvelope<T> & { code?: string; message?: string };
    if (!response.ok) {
        throw new Sub2ApiRequestError(body.message || response.statusText, typeof body.code === "string" ? body.code : String(body.code ?? response.status));
    }
    if (body && typeof body === "object" && "code" in body && body.code !== 0) {
        throw new Sub2ApiRequestError(body.message || "Sub2API request failed", String(body.code));
    }
    if (body && typeof body === "object" && "data" in body) return body.data as T;
    return body as T;
}

export async function listSub2ApiKeys(srcHost: string, sessionToken: string, pageSize = 50) {
    const timezone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    return sub2ApiRequest<Sub2ApiKeyList>(
        srcHost,
        sessionToken,
        `/keys?page=1&page_size=${pageSize}&sort_by=created_at&sort_order=desc&timezone=${timezone}`,
        { method: "GET" },
    );
}

async function getSub2ApiKeyById(srcHost: string, sessionToken: string, id: number) {
    return sub2ApiRequest<Sub2ApiKeyRecord>(srcHost, sessionToken, `/keys/${id}`, { method: "GET" });
}

const provisionLocks = new Map<string, Promise<unknown>>();

export function withSub2ApiProvisionLock<T>(srcHost: string, task: () => Promise<T>): Promise<T> {
    const origin = normalizeSub2ApiHost(srcHost);
    const lockName = `infinite-canvas:sub2api:${origin}`;
    const runTask = () => {
        if (typeof navigator !== "undefined" && typeof navigator.locks?.request === "function") {
            return navigator.locks.request(lockName, { mode: "exclusive" }, task);
        }
        return task();
    };
    const previous = provisionLocks.get(origin) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(runTask);
    provisionLocks.set(origin, current);
    return current.finally(() => {
        if (provisionLocks.get(origin) === current) provisionLocks.delete(origin);
    });
}

function pickBestSub2ApiKey(candidates: Sub2ApiKeyRecord[], preferredPlaintext?: string): Sub2ApiKeyRecord | undefined {
    if (candidates.length === 0) return undefined;
    const preferred = preferredPlaintext?.trim();
    const rank = (item: Sub2ApiKeyRecord) => [
        !item.status || item.status === "active" ? 0 : 1,
        preferred && item.key?.trim() === preferred ? 0 : 1,
        isUsableApiKeyPlaintext(item.key) ? 0 : 1,
    ];
    return [...candidates].sort((left, right) => {
        const leftRank = rank(left);
        const rightRank = rank(right);
        for (let index = 0; index < leftRank.length; index += 1) {
            if (leftRank[index] !== rightRank[index]) return leftRank[index] - rightRank[index];
        }
        return left.id - right.id;
    })[0];
}

export async function findSub2ApiEmbedKeys(
    srcHost: string,
    sessionToken: string,
    localKeys?: { imageApiKey?: string; agentApiKey?: string },
): Promise<{ imageKey?: Sub2ApiKeyRecord; agentKey?: Sub2ApiKeyRecord }> {
    const pageSize = 100;
    const timezone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    const fetchPage = (page: number, useSearch: boolean) => {
        const searchParam = useSearch ? `&search=${encodeURIComponent("无限画布")}` : "";
        return sub2ApiRequest<Sub2ApiKeyList>(
            srcHost,
            sessionToken,
            `/keys?page=${page}&page_size=${pageSize}${searchParam}&sort_by=created_at&sort_order=desc&timezone=${timezone}`,
            { method: "GET" },
        );
    };

    const imageCandidates: Sub2ApiKeyRecord[] = [];
    const agentCandidates: Sub2ApiKeyRecord[] = [];
    const collect = (items: Sub2ApiKeyRecord[]) => {
        for (const item of items) {
            const name = item.name?.trim();
            if (name === SUB2API_EMBED_IMAGE_KEY_NAME) imageCandidates.push(item);
            if (name === SUB2API_EMBED_AGENT_KEY_NAME) agentCandidates.push(item);
        }
    };

    let page = 1;
    let total = Infinity;
    while ((page - 1) * pageSize < total) {
        const list = await fetchPage(page, true);
        const items = list.items ?? [];
        if (page === 1 && items.length === 0) {
            const fallbackList = await fetchPage(1, false);
            collect(fallbackList.items ?? []);
            break;
        }
        total = list.total ?? items.length;
        collect(items);
        if (items.length < pageSize) break;
        page += 1;
    }

    return {
        imageKey: pickBestSub2ApiKey(imageCandidates, localKeys?.imageApiKey),
        agentKey: pickBestSub2ApiKey(agentCandidates, localKeys?.agentApiKey),
    };
}

async function resolvePlaintextFromRecord(srcHost: string, sessionToken: string, record: Sub2ApiKeyRecord) {
    if (isUsableApiKeyPlaintext(record.key)) return record.key.trim();
    if (record.id) {
        const detail = await getSub2ApiKeyById(srcHost, sessionToken, record.id).catch(() => null);
        if (detail && isUsableApiKeyPlaintext(detail.key)) return detail.key.trim();
    }
    return null;
}

function pickSub2ApiGroupId(data: unknown): number | undefined {
    if (!data || typeof data !== "object") return undefined;
    const record = data as Record<string, unknown>;
    for (const key of ["default_group_id", "group_id", "defaultGroupId"] as const) {
        const value = record[key];
        if (typeof value === "number" && Number.isFinite(value)) return value;
    }
    const items = Array.isArray(record.items) ? record.items : Array.isArray(data) ? data : [];
    const preferred = items.find((item) => item && typeof item === "object" && ((item as Sub2ApiGroupRecord).is_default || (item as Sub2ApiGroupRecord).default));
    if (preferred && typeof (preferred as Sub2ApiGroupRecord).id === "number") return (preferred as Sub2ApiGroupRecord).id;
    if (items.length === 1 && items[0] && typeof (items[0] as Sub2ApiGroupRecord).id === "number") return (items[0] as Sub2ApiGroupRecord).id;
    return undefined;
}

export type Sub2ApiGroup = Sub2ApiGroupRecord;

export async function listSub2ApiGroups(srcHost: string, sessionToken: string) {
    const data = await sub2ApiRequest<Sub2ApiGroup[] | Sub2ApiGroupList>(srcHost, sessionToken, "/groups/available", { method: "GET" });
    const items = Array.isArray(data) ? data : data.items || [];
    return items.filter((item) => item && Number.isFinite(item.id));
}

export function sub2ApiKeyHasGroup(record: Pick<Sub2ApiKeyRecord, "group_id" | "group">) {
    const groupId = record.group_id ?? record.group?.id;
    return groupId != null && Number.isFinite(groupId) && groupId > 0;
}

export async function updateSub2ApiKeyGroup(srcHost: string, sessionToken: string, keyId: number, groupId: number) {
    const updated = await sub2ApiRequest<Sub2ApiKeyRecord | { api_key?: Sub2ApiKeyRecord }>(srcHost, sessionToken, `/keys/${keyId}`, {
        method: "PUT",
        body: JSON.stringify({ group_id: groupId }),
    });
    if (updated && typeof updated === "object" && "api_key" in updated && updated.api_key) return updated.api_key;
    return updated as Sub2ApiKeyRecord;
}

export function suggestSub2ApiGroupId(groups: Sub2ApiGroup[], urlGroupId?: number | null) {
    if (urlGroupId != null && Number.isFinite(urlGroupId) && groups.some((group) => group.id === urlGroupId)) return urlGroupId;
    return pickSub2ApiGroupId({ items: groups });
}

const IMAGE_GROUP_PATTERN = /image|img|生图|绘图|画图|绘画|图像|flux|dalle|midjourney/i;

function normalizeGroupName(name?: string) {
    return (name ?? "").toLowerCase().replace(/（/g, "(").replace(/）/g, ")").replace(/\s+/g, "");
}

function isPreferredImageGroupName(name?: string) {
    const normalized = normalizeGroupName(name);
    return normalized.includes("gpt生图") || (normalized.includes("gpt") && normalized.includes("生图"));
}

function isPreferredAgentGroupName(name?: string) {
    const normalized = normalizeGroupName(name);
    return normalized.includes("gptplus(特惠分组)") || (normalized.includes("gptplus") && normalized.includes("特惠"));
}

export function matchSub2ApiImageGroupId(groups: Sub2ApiGroup[], urlGroupId?: number) {
    if (urlGroupId != null && Number.isFinite(urlGroupId) && groups.some((group) => group.id === urlGroupId)) return urlGroupId;
    const exact = groups.find((group) => normalizeGroupName(group.name) === "gpt生图");
    if (exact) return exact.id;
    const preferred = groups.find((group) => isPreferredImageGroupName(group.name));
    if (preferred) return preferred.id;
    const matched = groups.find((group) => IMAGE_GROUP_PATTERN.test(group.name ?? ""));
    if (matched) return matched.id;
    return groups.length === 1 ? groups[0].id : undefined;
}

export function matchSub2ApiAgentGroupId(groups: Sub2ApiGroup[], urlGroupId?: number) {
    if (urlGroupId != null && Number.isFinite(urlGroupId) && groups.some((group) => group.id === urlGroupId)) return urlGroupId;
    const exact = groups.find((group) => normalizeGroupName(group.name).includes("gptplus(特惠分组)"));
    if (exact) return exact.id;
    const fuzzy = groups.find((group) => isPreferredAgentGroupName(group.name));
    if (fuzzy) return fuzzy.id;
    return groups.length === 1 ? groups[0].id : undefined;
}

export function resolveSub2ApiRoleGroupIds(params: {
    groups: Sub2ApiGroup[];
    url?: { imageGroupId?: number; agentGroupId?: number };
    existingImageKey?: Sub2ApiKeyRecord;
    existingAgentKey?: Sub2ApiKeyRecord;
}) {
    const { groups, url, existingImageKey, existingAgentKey } = params;
    const validGroupId = (id?: number | null) => {
        if (id == null || !Number.isFinite(id) || id <= 0) return undefined;
        if (groups.length === 0 || groups.some((group) => group.id === id)) return id;
        return undefined;
    };
    const preferredImageId = groups.find((group) => normalizeGroupName(group.name) === "gpt生图")?.id
        ?? groups.find((group) => isPreferredImageGroupName(group.name))?.id;
    const preferredAgentId = groups.find((group) => normalizeGroupName(group.name).includes("gptplus(特惠分组)"))?.id
        ?? groups.find((group) => isPreferredAgentGroupName(group.name))?.id;

    const existingImageId = existingImageKey && sub2ApiKeyHasGroup(existingImageKey)
        ? validGroupId(existingImageKey.group_id ?? existingImageKey.group?.id)
        : undefined;
    const existingAgentId = existingAgentKey && sub2ApiKeyHasGroup(existingAgentKey)
        ? validGroupId(existingAgentKey.group_id ?? existingAgentKey.group?.id)
        : undefined;
    const existingImageGroup = existingImageId != null
        ? (groups.find((group) => group.id === existingImageId) ?? existingImageKey?.group)
        : undefined;
    const existingAgentGroup = existingAgentId != null
        ? (groups.find((group) => group.id === existingAgentId) ?? existingAgentKey?.group)
        : undefined;

    return {
        imageGroupId: validGroupId(url?.imageGroupId)
            ?? preferredImageId
            ?? (existingImageGroup && IMAGE_GROUP_PATTERN.test(existingImageGroup.name ?? "") ? existingImageId : undefined)
            ?? matchSub2ApiImageGroupId(groups)
            ?? existingImageId,
        agentGroupId: validGroupId(url?.agentGroupId)
            ?? preferredAgentId
            ?? (existingAgentGroup && isPreferredAgentGroupName(existingAgentGroup.name) ? existingAgentId : undefined)
            ?? matchSub2ApiAgentGroupId(groups)
            ?? existingAgentId,
    };
}

export function suggestSub2ApiRoleGroupIds(groups: Sub2ApiGroup[], url?: { imageGroupId?: number; agentGroupId?: number }) {
    const fallback = suggestSub2ApiGroupId(groups);
    return {
        imageGroupId: matchSub2ApiImageGroupId(groups, url?.imageGroupId) ?? fallback,
        agentGroupId: matchSub2ApiAgentGroupId(groups, url?.agentGroupId) ?? fallback,
    };
}

export type Sub2ApiEmbedDefaults = {
    image?: string;
    text?: string;
    video?: string;
    audio?: string;
};

export function parseSub2ApiEmbedSearchParams(searchParams: URLSearchParams) {
    const read = (...keys: string[]) => {
        for (const key of keys) {
            const value = searchParams.get(key)?.trim();
            if (value) return value;
        }
        return "";
    };
    const parseGroup = (...keys: string[]) => {
        const raw = read(...keys);
        if (!raw) return undefined;
        const parsed = Number(raw);
        return Number.isFinite(parsed) ? parsed : undefined;
    };
    return {
        imageGroupId: parseGroup("image_group_id", "imageGroupId", "group_id", "groupId", "default_group_id", "defaultGroupId"),
        agentGroupId: parseGroup("agent_group_id", "agentGroupId", "text_group_id", "textGroupId"),
        defaults: {
            image: read("image_model", "imageModel"),
            text: read("text_model", "textModel"),
            video: read("video_model", "videoModel"),
            audio: read("audio_model", "audioModel"),
        },
        stripKeys: [
            "src_host",
            "srcHost",
            "token",
            "user_id",
            "userId",
            "group_id",
            "groupId",
            "default_group_id",
            "defaultGroupId",
            "image_group_id",
            "imageGroupId",
            "agent_group_id",
            "agentGroupId",
            "text_group_id",
            "textGroupId",
            "src_url",
            "srcUrl",
            "image_model",
            "imageModel",
            "text_model",
            "textModel",
            "video_model",
            "videoModel",
            "audio_model",
            "audioModel",
            "theme",
            "lang",
            "ui_mode",
            "uiMode",
        ],
    };
}

async function createSub2ApiKeyRecord(srcHost: string, sessionToken: string, options?: { name?: string; groupId?: number | null }) {
    const payload: { name: string; group_id?: number } = { name: options?.name?.trim() || SUB2API_EMBED_IMAGE_KEY_NAME };
    if (options?.groupId != null && Number.isFinite(options.groupId)) payload.group_id = options.groupId;
    const created = await sub2ApiRequest<Sub2ApiKeyRecord>(srcHost, sessionToken, "/keys", {
        method: "POST",
        body: JSON.stringify(payload),
    });
    if (!created?.key?.trim()) throw new Sub2ApiRequestError("Sub2API did not return an API key");
    return created;
}

async function deleteSub2ApiKey(srcHost: string, sessionToken: string, keyId: number) {
    await sub2ApiRequest<unknown>(srcHost, sessionToken, `/keys/${keyId}`, { method: "DELETE" });
}

export async function createSub2ApiKey(srcHost: string, sessionToken: string, options?: { name?: string; groupId?: number | null }) {
    const created = await createSub2ApiKeyRecord(srcHost, sessionToken, options);
    return created.key.trim();
}

/** 按角色复用或创建密钥；传入新分组且与远端绑定不同时同步更新分组，并在创建后收敛并发重复项。 */
export async function provisionSub2ApiRoleKey(
    srcHost: string,
    sessionToken: string,
    options: { keyName: string; groupId?: number | null; existing?: Sub2ApiKeyRecord; localApiKey?: string | null },
) {
    const role = options.keyName === SUB2API_EMBED_AGENT_KEY_NAME ? "agentKey" : "imageKey";
    const localKey = options.localApiKey?.trim();
    let existing = options.existing;
    if (!existing) {
        const refetched = await findSub2ApiEmbedKeys(
            srcHost,
            sessionToken,
            role === "agentKey" ? { agentApiKey: localKey } : { imageApiKey: localKey },
        );
        existing = refetched[role];
    }
    if (existing) {
        const currentGroupId = existing.group_id ?? existing.group?.id;
        if (options.groupId != null && Number.isFinite(options.groupId) && currentGroupId !== options.groupId) {
            await updateSub2ApiKeyGroup(srcHost, sessionToken, existing.id, options.groupId);
        }
        const fromRemote = await resolvePlaintextFromRecord(srcHost, sessionToken, existing);
        if (fromRemote) return fromRemote;
        if (localKey) return localKey;
        throw new Sub2ApiRequestError("SUB2API_EMBED_KEY_EXISTS", "SUB2API_EMBED_KEY_EXISTS");
    }
    const created = await createSub2ApiKeyRecord(srcHost, sessionToken, { name: options.keyName, groupId: options.groupId });
    const createdKey = created.key.trim();
    if (!isUsableApiKeyPlaintext(createdKey)) throw new Sub2ApiRequestError("Sub2API did not return an API key");

    // 并发创建收敛：若已存在更小 id 的有效同名 Key，保留更早者并清理本次新建的副本。
    if (created.id) {
        const latest = await findSub2ApiEmbedKeys(srcHost, sessionToken).catch(() => null);
        const winner = latest?.[role];
        if (winner && winner.id !== created.id && winner.id < created.id && isUsableApiKeyPlaintext(winner.key)) {
            await deleteSub2ApiKey(srcHost, sessionToken, created.id).catch(() => {});
            const winnerGroupId = winner.group_id ?? winner.group?.id;
            if (options.groupId != null && Number.isFinite(options.groupId) && winnerGroupId !== options.groupId) {
                await updateSub2ApiKeyGroup(srcHost, sessionToken, winner.id, options.groupId).catch(() => {});
            }
            return winner.key.trim();
        }
    }
    return createdKey;
}
