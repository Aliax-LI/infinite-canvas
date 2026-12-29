import { useCallback, useEffect, useRef, useState } from "react";
import { nanoid } from "nanoid";
import { hasToolCall, type ModelMessage } from "ai";
import { channelWrites, getModelConfigIssue, resolveModelRequestConfig, type AiConfig } from "@workbench/stores/use-config-store";
import { callScriptsReady } from "@workbench/stores/use-call-script-store";
import { useCreateMemoryStore } from "@workbench/stores/use-create-memory-store";
import type { AgentTokenUsage } from "@workbench/lib/agent/agent-chat-usage";
import { isChatImageKey } from "@infinite-canvas/shared/chat";
import { runModelCall } from "@workbench/services/api/model-plugin";
import { formatTextAgentError, type TextAgentResult } from "@workbench/services/api/text-agent";
import { readImageBlob, saveImageBlob } from "@workbench/services/image-storage";
import type { ReferenceImage } from "@workbench/types/image";
import type { CreateLog, ImageLog } from "@workbench/services/create/logs";
import {
    agentTitle,
    deleteAgentThread,
    readAgentThreads,
    saveAgentThread,
    type CreateAgentItem,
    type CreateAgentSetItem,
    type CreateAgentThread,
} from "@workbench/services/create/agent-logs";
import type { CreateGeneration } from "./use-create-generation";
import {
    buildCreateAgentSystemPrompt,
    createCreateAgentTools,
    imageOverridesFromInput,
    type ImageSetToolInput,
    type SessionImageRef,
    type SingleImageToolInput,
} from "./create-agent-tools";

const SET_CONCURRENCY = 3;

type SendOptions = { references: ReferenceImage[] };
type RunOptions = SendOptions & { visible?: boolean; notice?: string };
type ToolItem = Extract<CreateAgentItem, { role: "tool" }>;

function usageOf(usage: {
    inputTokens?: number;
    outputTokens?: number;
    outputTokenDetails?: { reasoningTokens?: number };
    inputTokenDetails?: { cacheReadTokens?: number };
}): AgentTokenUsage {
    return {
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        reasoningTokens: usage.outputTokenDetails?.reasoningTokens,
        cacheReadTokens: usage.inputTokenDetails?.cacheReadTokens,
    };
}

function safeOutput(output: unknown) {
    try {
        const text = JSON.stringify(output);
        return text.length > 24000 ? `${text.slice(0, 24000)}…` : text;
    } catch {
        return String(output);
    }
}

function firstImageError(log: ImageLog | null, fallbackConfig?: AiConfig) {
    if (!log) {
        const issue = fallbackConfig ? getModelConfigIssue(fallbackConfig, fallbackConfig.imageModel || fallbackConfig.model) : null;
        return issue?.message || "图片生成未启动，请检查模型配置后重试。";
    }
    return log.slots.find((slot) => slot.error)?.error || "图片生成未完成，请重试。";
}

function stripReferencePayload(ref: ReferenceImage): ReferenceImage {
    if (!ref.storageKey) return ref;
    return { id: ref.id, name: ref.name, type: ref.type, storageKey: ref.storageKey };
}

function buildSetItemPrompt(styleSpec: string, item: { title: string; prompt: string }, isAnchoredFollower: boolean) {
    const parts = [
        `【系列视觉规范】${styleSpec.trim()}`,
        `【当前分镜：${item.title.trim()}】${item.prompt.trim()}`,
    ];
    if (isAnchoredFollower) {
        parts.push("请严格保持参考图（首张定妆锚点图）的画风、配色体系、光影质感与核心角色/主体外观特征完全一致，仅变化本分镜描述的场景、动作与构图。");
    }
    return parts.join("\n");
}

function collectSessionImages(thread: CreateAgentThread | undefined, logs: CreateLog[], currentRefs: ReferenceImage[]) {
    const map = new Map<string, SessionImageRef>();
    const refsByKey = new Map<string, ReferenceImage>();
    const logById = new Map<string, ImageLog>();
    for (const log of logs) {
        if (log.kind === "image") logById.set(log.id, log);
    }

    const pushRef = (ref: ReferenceImage, source: "upload" | "generated", description: string) => {
        if (!ref.storageKey) return;
        const clean = stripReferencePayload(ref);
        refsByKey.set(ref.storageKey, clean);
        if (!map.has(ref.storageKey)) {
            map.set(ref.storageKey, {
                label: "",
                storageKey: ref.storageKey,
                source,
                description: description.replace(/\s+/g, " ").slice(0, 48),
            });
        }
    };

    for (const item of thread?.items ?? []) {
        if (item.role === "user" && item.references?.length) {
            for (const ref of item.references) {
                pushRef(ref, "upload", ref.name || "用户上传参考图");
            }
        }
        if (item.role === "tool") {
            if (item.logId) {
                const log = logById.get(item.logId);
                if (log?.images.length) {
                    log.images.forEach((img, idx) => {
                        pushRef(
                            { id: img.id, name: `生成图-${idx + 1}.png`, type: img.mimeType || "image/png", storageKey: img.storageKey },
                            "generated",
                            log.prompt || log.title || "生成图片",
                        );
                    });
                }
            }
            if (item.setItems?.length) {
                for (const sub of item.setItems) {
                    if (sub.storageKey) {
                        pushRef(
                            { id: sub.logId || sub.storageKey, name: `${sub.title}.png`, type: "image/png", storageKey: sub.storageKey },
                            "generated",
                            `${sub.title}：${sub.prompt}`,
                        );
                    }
                }
            }
        }
    }

    for (const ref of currentRefs) {
        pushRef(ref, "upload", ref.name || "本轮上传参考图");
    }

    const list = [...map.values()].map((entry, idx) => ({
        ...entry,
        label: `图${idx + 1}`,
    }));
    const lastGeneratedIndex = list.findLastIndex((entry) => entry.source === "generated");
    if (lastGeneratedIndex >= 0) {
        list[lastGeneratedIndex].isLatest = true;
    } else if (list.length > 0) {
        list[list.length - 1].isLatest = true;
    }
    return { list, refsByKey };
}

function resolveToolReferences(
    explicitKeys: string[] | undefined,
    turnReferences: ReferenceImage[],
    knownByKey: Map<string, ReferenceImage>,
): ReferenceImage[] {
    if (explicitKeys === undefined) return turnReferences;
    const seen = new Set<string>();
    const resolved: ReferenceImage[] = [];
    for (const rawKey of explicitKeys) {
        const key = rawKey.trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        const existing = knownByKey.get(key);
        if (existing) {
            resolved.push(existing);
        } else if (isChatImageKey(key)) {
            resolved.push({ id: nanoid(), name: "参考图.png", type: "image/png", storageKey: key });
        }
    }
    return resolved;
}

async function normalizeReferences(references: ReferenceImage[], signal: AbortSignal): Promise<ReferenceImage[]> {
    const result: ReferenceImage[] = [];
    for (const ref of references) {
        if (ref.storageKey) {
            result.push(stripReferencePayload(ref));
            continue;
        }
        try {
            const blob = await readImageBlob(undefined, ref.url || ref.dataUrl, { signal });
            const storageKey = await saveImageBlob(blob);
            result.push({ id: ref.id, name: ref.name, type: ref.type || blob.type || "image/png", storageKey });
        } catch {
            if (signal.aborted) throw signal.reason;
            result.push(ref);
        }
    }
    return result;
}

function buildInitialSetItems(input: ImageSetToolInput): CreateAgentSetItem[] {
    return input.items.slice(0, 9).map((item, index) => ({
        index,
        title: item.title,
        prompt: item.prompt,
        ratio: item.ratio,
        status: "pending",
    }));
}

/**
 * 创作页图片创作 Agent：支持直出流式生图、多轮视觉改图、首图锚定套图与跨会话记忆。
 */
export function useCreateAgent({
    config,
    logs,
    generateImage,
    openConfigDialog,
}: {
    config: AiConfig;
    logs: CreateLog[];
    generateImage: CreateGeneration["generateImage"];
    openConfigDialog: (shouldPromptContinue?: boolean, tab?: string, model?: string) => void;
}) {
    const [threads, setThreads] = useState<CreateAgentThread[]>([]);
    const [ready, setReady] = useState(false);
    const [runningSession, setRunningSession] = useState<string | null>(null);
    const [compacting, setCompacting] = useState(false);
    const [preparingTool, setPreparingTool] = useState<string | null>(null);
    const threadsRef = useRef<CreateAgentThread[]>([]);
    const logsRef = useRef<CreateLog[]>(logs);
    logsRef.current = logs;
    const runRef = useRef<AbortController | null>(null);
    const removedRef = useRef(new Set<string>());

    useEffect(() => {
        void useCreateMemoryStore.getState().load();
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        void readAgentThreads(controller.signal).then((loaded) => {
            if (controller.signal.aborted) return;
            threadsRef.current = loaded;
            setThreads(loaded);
            setReady(true);
        }).catch((error) => {
            if (controller.signal.aborted) return;
            console.error("[create-agent] read threads", error);
            setReady(true);
        });
        return () => controller.abort();
    }, []);

    useEffect(() => () => runRef.current?.abort(), []);

    const commit = useCallback((thread: CreateAgentThread, persist: boolean) => {
        if (removedRef.current.has(thread.id)) return;
        threadsRef.current = [thread, ...threadsRef.current.filter((item) => item.id !== thread.id)];
        setThreads(threadsRef.current);
        if (persist) void saveAgentThread(thread).catch((error) => console.error("[create-agent] save thread", error));
    }, []);

    const patchItem = useCallback((sessionId: string, itemId: string, updater: (item: CreateAgentItem) => CreateAgentItem) => {
        const current = threadsRef.current.find((thread) => thread.id === sessionId);
        if (!current) return;
        commit({
            ...current,
            items: current.items.map((item) => (item.id === itemId ? updater(item) : item)),
            updatedAt: Date.now(),
        }, true);
    }, [commit]);

    const runSingleImageForItem = useCallback(async (params: {
        sessionId: string;
        prompt: string;
        references: ReferenceImage[];
        overrides: Partial<AiConfig>;
        signal?: AbortSignal;
        patch: (updater: (current: ToolItem) => ToolItem, persist?: boolean) => void;
    }) => {
        params.patch((current) => ({ ...current, status: "generating", references: params.references }), true);
        const stored = await generateImage({
            prompt: params.prompt,
            sessionId: params.sessionId,
            references: params.references,
            overrides: params.overrides,
            signal: params.signal,
            silent: true,
            onLog: (log) => params.patch((current) => ({ ...current, logId: log.id }), true),
        });
        const images = stored?.images ?? [];
        if (images.length > 0) {
            params.patch((current) => ({ ...current, status: "done", logId: stored?.id ?? current.logId }), true);
            return {
                ok: true,
                kind: "image",
                logId: stored?.id,
                images: images.map((img) => ({ storageKey: img.storageKey, width: img.width, height: img.height })),
                message: `已成功生成 ${images.length} 张图片。`,
            };
        }
        const error = firstImageError(stored, { ...config, ...params.overrides });
        params.patch((current) => ({ ...current, status: "failed", logId: stored?.id ?? current.logId }), true);
        return {
            ok: false,
            kind: "image",
            logId: stored?.id,
            error,
            message: `图片生成失败：${error}`,
        };
    }, [config, generateImage]);

    const runImageSetForItem = useCallback(async (params: {
        sessionId: string;
        input: ImageSetToolInput;
        baseReferences: ReferenceImage[];
        baseOverrides: Partial<AiConfig>;
        signal?: AbortSignal;
        patch: (updater: (current: ToolItem) => ToolItem, persist?: boolean) => void;
    }) => {
        const items = params.input.items.slice(0, 9);
        const anchorFirst = params.input.anchorFirst !== false;
        let currentSetItems = buildInitialSetItems({ ...params.input, items });
        let anchorStorageKey: string | undefined;

        const patchSetItem = (index: number, patch: Partial<CreateAgentSetItem>, persist = true) => {
            currentSetItems = currentSetItems.map((entry) => (entry.index === index ? { ...entry, ...patch } : entry));
            params.patch((current) => ({
                ...current,
                setItems: currentSetItems,
                anchorStorageKey: anchorStorageKey ?? current.anchorStorageKey,
            }), persist);
        };

        params.patch((current) => ({
            ...current,
            status: "generating",
            references: params.baseReferences,
            setItems: currentSetItems,
            anchorStorageKey: undefined,
        }), true);

        const runOne = async (index: number, refs: ReferenceImage[], isAnchoredFollower: boolean) => {
            const sub = items[index];
            const itemPrompt = buildSetItemPrompt(params.input.styleSpec, sub, isAnchoredFollower);
            const itemOverrides: Partial<AiConfig> = {
                ...params.baseOverrides,
                ...(sub.ratio
                    ? imageOverridesFromInput({ ratio: sub.ratio, scale: params.input.scale }, config, { forceCount: "1" })
                    : {}),
                count: "1",
            };
            patchSetItem(index, { status: "generating", error: undefined });
            const stored = await generateImage({
                prompt: itemPrompt,
                sessionId: params.sessionId,
                references: refs,
                overrides: itemOverrides,
                signal: params.signal,
                silent: true,
                onLog: (log) => patchSetItem(index, { logId: log.id }),
            });
            const image = stored?.images?.[0];
            if (image) {
                patchSetItem(index, { status: "done", logId: stored?.id, storageKey: image.storageKey, error: undefined });
                return { ok: true as const, image, logId: stored?.id };
            }
            const error = firstImageError(stored, { ...config, ...itemOverrides });
            patchSetItem(index, { status: "failed", logId: stored?.id, error });
            return { ok: false as const, error, logId: stored?.id };
        };

        let followerReferences = params.baseReferences;
        let startIndex = 0;

        if (anchorFirst) {
            const firstResult = await runOne(0, params.baseReferences, false);
            if (!firstResult.ok) {
                currentSetItems = currentSetItems.map((entry, idx) => (idx === 0 ? entry : { ...entry, status: "cancelled" }));
                params.patch((current) => ({ ...current, status: "failed", setItems: currentSetItems }), true);
                return {
                    ok: false,
                    kind: "image_set",
                    title: params.input.title,
                    completed: 0,
                    total: items.length,
                    error: firstResult.error,
                    items: currentSetItems.map(({ index, title, status, storageKey, error }) => ({ index, title, status, storageKey, error })),
                    message: `首图（锚点图）生成失败，已中止后续分镜：${firstResult.error}`,
                };
            }
            anchorStorageKey = firstResult.image.storageKey;
            params.patch((current) => ({ ...current, anchorStorageKey }), true);
            followerReferences = [
                ...params.baseReferences,
                {
                    id: nanoid(),
                    name: "首图锚点.png",
                    type: firstResult.image.mimeType || "image/png",
                    storageKey: anchorStorageKey,
                },
            ];
            startIndex = 1;
        }

        const queue = Array.from({ length: items.length - startIndex }, (_, offset) => startIndex + offset);
        const workers = Array.from({ length: Math.min(SET_CONCURRENCY, queue.length) }, async () => {
            while (queue.length > 0) {
                if (params.signal?.aborted) break;
                const nextIndex = queue.shift();
                if (nextIndex === undefined) break;
                await runOne(nextIndex, followerReferences, anchorFirst);
            }
        });
        await Promise.all(workers);

        const completed = currentSetItems.filter((entry) => entry.status === "done").length;
        const ok = anchorFirst ? currentSetItems[0]?.status === "done" : completed > 0;
        params.patch((current) => ({ ...current, status: ok ? "done" : "failed", setItems: currentSetItems, anchorStorageKey }), true);
        return {
            ok,
            kind: "image_set",
            title: params.input.title,
            anchorStorageKey,
            completed,
            total: items.length,
            items: currentSetItems.map(({ index, title, status, storageKey, error }) => ({ index, title, status, storageKey, error })),
            message: completed === items.length
                ? `套图「${params.input.title}」已全部生成完成（${completed}/${items.length} 张）。`
                : `套图「${params.input.title}」已完成 ${completed}/${items.length} 张，失败的分镜支持在卡片上单独重试。`,
        };
    }, [config, generateImage]);

    const send = useCallback(async (sessionId: string, prompt: string, options: RunOptions) => {
        const text = prompt.trim();
        if (!text || runRef.current) return;

        const controller = new AbortController();
        runRef.current = controller;
        setRunningSession(sessionId);
        const { signal } = controller;

        const current = threadsRef.current.find((item) => item.id === sessionId);
        let normalizedRefs: ReferenceImage[] = [];
        try {
            normalizedRefs = options.references.length ? await normalizeReferences(options.references, signal) : [];
        } catch (error) {
            runRef.current = null;
            setRunningSession(null);
            if (!signal.aborted) console.error("[create-agent] normalize references", error);
            return;
        }

        const entry: CreateAgentItem = options.visible === false
            ? { id: nanoid(), role: "notice", text: options.notice || "继续执行后续步骤。", createdAt: Date.now() }
            : {
                id: nanoid(),
                role: "user",
                text,
                ...(normalizedRefs.length ? { references: normalizedRefs } : {}),
                createdAt: Date.now(),
            };

        const multimodalRefs = normalizedRefs.filter((ref) => Boolean(ref.storageKey));
        const userMessage: ModelMessage = multimodalRefs.length
            ? {
                role: "user",
                content: [
                    {
                        type: "text",
                        text: `${text}\n本轮上传参考图：${JSON.stringify(multimodalRefs.map((ref) => ({ storageKey: ref.storageKey, name: ref.name })))}`,
                    },
                    ...multimodalRefs.map((ref) => ({
                        type: "file" as const,
                        data: ref.storageKey!,
                        mediaType: ref.type || "image/png",
                    })),
                ],
            }
            : { role: "user", content: text };

        const now = Date.now();
        let latest: CreateAgentThread = {
            id: sessionId,
            title: current?.title || agentTitle(text),
            createdAt: current?.createdAt ?? now,
            updatedAt: now,
            items: [...(current?.items ?? []), entry],
            messages: [...(current?.messages ?? []), userMessage],
            contextTokens: current?.contextTokens,
        };

        const update = (nextItems: CreateAgentItem[], nextMessages = latest.messages) => {
            latest = { ...latest, items: nextItems, messages: nextMessages, updatedAt: Date.now() };
            commit(latest, false);
        };
        commit(latest, true);

        const toolItemIds = new Map<string, string>();
        let assistantId = "";
        let pendingReasoning = "";
        let pendingReasoningStarted = false;
        let reasoningStartedAt = 0;
        const completeReasoningSeconds = () => {
            if (!reasoningStartedAt) return undefined;
            const sec = Math.max(1, Math.round((Date.now() - reasoningStartedAt) / 1000));
            reasoningStartedAt = 0;
            return sec;
        };

        const ensureToolItem = (toolCallId: string, toolName: string, input: unknown, extra?: Partial<ToolItem>) => {
            let id = toolItemIds.get(toolCallId);
            if (!id) {
                id = nanoid();
                toolItemIds.set(toolCallId, id);
                latest = {
                    ...latest,
                    items: [...latest.items, { id, role: "tool", toolName, input, status: "running", createdAt: Date.now(), ...extra }],
                    updatedAt: Date.now(),
                };
                commit(latest, true);
            }
            return id;
        };

        const patchLiveToolItem = (toolCallId: string, toolName: string, input: unknown, updater: (item: ToolItem) => ToolItem, persist = true) => {
            const id = ensureToolItem(toolCallId, toolName, input);
            latest = {
                ...latest,
                items: latest.items.map((item) => (item.id === id && item.role === "tool" ? updater(item) : item)),
                updatedAt: Date.now(),
            };
            commit(latest, persist);
        };

        try {
            await Promise.all([callScriptsReady, channelWrites.flush(), useCreateMemoryStore.getState().load()]);
            signal.throwIfAborted();
            if (getModelConfigIssue(config, config.textModel)) {
                openConfigDialog(true, "builtin:channels", config.textModel);
                throw new Error("TEXT_CONFIG_MISSING");
            }
            const confirmBeforeGenerate = Boolean(config.agentConfirmBeforeGenerate);
            const memoryState = useCreateMemoryStore.getState();
            const { list: sessionImages, refsByKey } = collectSessionImages(current, logsRef.current, normalizedRefs);
            const systemPrompt = buildCreateAgentSystemPrompt({
                memories: memoryState.memories,
                memoryEnabled: memoryState.enabled,
                sessionImages,
                confirmBeforeGenerate,
                customSystemPrompt: config.systemPrompt,
            });

            const tools = createCreateAgentTools({
                confirmBeforeGenerate,
                prepareDraftTool: (toolCallId, toolName, input) => {
                    const resolvedRefs = resolveToolReferences(input.referenceStorageKeys, normalizedRefs, refsByKey);
                    patchLiveToolItem(toolCallId, toolName, input, (item) => ({
                        ...item,
                        references: resolvedRefs,
                        ...(toolName === "generate_image_set" ? { setItems: buildInitialSetItems(input as ImageSetToolInput) } : {}),
                    }));
                },
                executeSingleImage: async (toolCallId, input: SingleImageToolInput, abortSignal) => {
                    const resolvedRefs = resolveToolReferences(input.referenceStorageKeys, normalizedRefs, refsByKey);
                    const overrides = imageOverridesFromInput(input, config);
                    return await runSingleImageForItem({
                        sessionId,
                        prompt: input.prompt,
                        references: resolvedRefs,
                        overrides,
                        signal: abortSignal,
                        patch: (updater, persist = true) => patchLiveToolItem(toolCallId, "generate_image", input, updater, persist),
                    });
                },
                executeImageSet: async (toolCallId, input: ImageSetToolInput, abortSignal) => {
                    const baseRefs = resolveToolReferences(input.referenceStorageKeys, normalizedRefs, refsByKey);
                    const baseOverrides = imageOverridesFromInput(input, config, { forceCount: "1" });
                    return await runImageSetForItem({
                        sessionId,
                        input,
                        baseReferences: baseRefs,
                        baseOverrides,
                        signal: abortSignal,
                        patch: (updater, persist = true) => patchLiveToolItem(toolCallId, "generate_image_set", input, updater, persist),
                    });
                },
            });

            const requestConfig = resolveModelRequestConfig(config, config.textModel);
            requestConfig.reasoningEffort = requestConfig.agentSettings?.reasoningEffort ?? config.reasoningEffort;

            const result = await runModelCall<TextAgentResult>({
                capability: "text",
                script: requestConfig.script,
                config: requestConfig,
                tools,
                stopWhen: confirmBeforeGenerate ? hasToolCall("generate_image", "generate_image_set") : undefined,
                messages: [{ role: "system", content: systemPrompt }, ...latest.messages],
                contextTokens: latest.contextTokens,
                signal,
                onAgentCompacting: (value) => setCompacting(value),
                onAgentContextCompacted: (compactedMessages, usage) => {
                    latest = {
                        ...latest,
                        messages: compactedMessages.slice(1),
                        contextTokens: undefined,
                        updatedAt: Date.now(),
                        items: [
                            ...latest.items,
                            { id: nanoid(), role: "notice", text: "已压缩较早的对话，保留最近两轮原文。", usage: usageOf(usage), createdAt: Date.now() },
                        ],
                    };
                    commit(latest, true);
                },
                onReasoningDelta: (delta) => {
                    if (!reasoningStartedAt) reasoningStartedAt = Date.now();
                    if (!assistantId) {
                        pendingReasoningStarted = true;
                        pendingReasoning += delta;
                        return;
                    }
                    update(latest.items.map((item) => (item.id === assistantId && item.role === "assistant"
                        ? { ...item, reasoning: (item.reasoning ?? "") + delta, reasoningDone: false }
                        : item)));
                },
                onAgentEvent: (event) => {
                    if (event.type === "start-step") {
                        setPreparingTool(null);
                        assistantId = nanoid();
                        const hasPending = pendingReasoningStarted || Boolean(pendingReasoning);
                        const reasoning = hasPending ? pendingReasoning : undefined;
                        pendingReasoning = "";
                        pendingReasoningStarted = false;
                        if (!hasPending) reasoningStartedAt = 0;
                        update([...latest.items, {
                            id: assistantId,
                            role: "assistant",
                            text: "",
                            ...(reasoning !== undefined ? { reasoning, reasoningDone: false } : {}),
                            status: "running",
                            createdAt: Date.now(),
                        }]);
                    } else if (event.type === "reasoning-start") {
                        if (!reasoningStartedAt) reasoningStartedAt = Date.now();
                        if (!assistantId) {
                            pendingReasoningStarted = true;
                            return;
                        }
                        update(latest.items.map((item) => (item.id === assistantId && item.role === "assistant"
                            ? { ...item, reasoning: item.reasoning ?? "", reasoningDone: false }
                            : item)));
                    } else if (event.type === "text-delta") {
                        update(latest.items.map((item) => (item.id === assistantId && item.role === "assistant"
                            ? {
                                ...item,
                                text: item.text + event.text,
                                ...(item.reasoning !== undefined ? { reasoningDone: true, reasoningSeconds: item.reasoningSeconds ?? completeReasoningSeconds() } : {}),
                            }
                            : item)));
                    } else if (event.type === "reasoning-delta") {
                        if (!reasoningStartedAt) reasoningStartedAt = Date.now();
                        update(latest.items.map((item) => (item.id === assistantId && item.role === "assistant"
                            ? { ...item, reasoning: (item.reasoning ?? "") + event.text, reasoningDone: false }
                            : item)));
                    } else if (event.type === "reasoning-end") {
                        if (assistantId) {
                            update(latest.items.map((item) => (item.id === assistantId && item.role === "assistant"
                                ? { ...item, reasoningDone: true, reasoningSeconds: item.reasoningSeconds ?? completeReasoningSeconds() }
                                : item)));
                        }
                    } else if (event.type === "tool-input-start") {
                        setPreparingTool(event.toolName);
                        if (assistantId) {
                            update(latest.items.map((item) => (item.id === assistantId && item.role === "assistant" && item.reasoning !== undefined
                                ? { ...item, reasoningDone: true, reasoningSeconds: item.reasoningSeconds ?? completeReasoningSeconds() }
                                : item)));
                        }
                    } else if (event.type === "tool-call") {
                        setPreparingTool(null);
                        if (assistantId) {
                            update(latest.items.map((item) => (item.id === assistantId && item.role === "assistant" && item.reasoning !== undefined
                                ? { ...item, reasoningDone: true, reasoningSeconds: item.reasoningSeconds ?? completeReasoningSeconds() }
                                : item)));
                        }
                        ensureToolItem(event.toolCallId, event.toolName, event.input);
                    } else if (event.type === "tool-result") {
                        const id = toolItemIds.get(event.toolCallId);
                        if (!id) return;
                        const output = event.output && typeof event.output === "object" ? (event.output as { ok?: boolean; status?: string }) : null;
                        const failed = Boolean(output && output.ok === false);
                        const waiting = output?.status === "awaiting_confirmation";
                        update(latest.items.map((item) => (item.id === id && item.role === "tool"
                            ? { ...item, status: failed ? "failed" : waiting ? "waiting" : "done", output: safeOutput(event.output) }
                            : item)));
                        commit(latest, true);
                    } else if (event.type === "tool-error") {
                        const id = toolItemIds.get(event.toolCallId);
                        if (!id) return;
                        update(latest.items.map((item) => (item.id === id && item.role === "tool"
                            ? { ...item, status: "failed", output: "工具没有完成，请稍后重试。" }
                            : item)));
                        commit(latest, true);
                    } else if (event.type === "finish-step") {
                        setPreparingTool(null);
                        const usage = usageOf(event.usage);
                        latest = {
                            ...latest,
                            contextTokens: event.usage.inputTokens !== undefined && event.usage.outputTokens !== undefined
                                ? event.usage.inputTokens + event.usage.outputTokens
                                : latest.contextTokens,
                        };
                        update(latest.items.map((item) => {
                            if (item.id !== assistantId || item.role !== "assistant") return item;
                            if (item.reasoning !== undefined) {
                                return { ...item, status: "done", usage, reasoningDone: true, reasoningSeconds: item.reasoningSeconds ?? completeReasoningSeconds() };
                            }
                            if ((usage.reasoningTokens ?? 0) > 0) {
                                return { ...item, status: "done", usage, reasoning: "", reasoningDone: true };
                            }
                            return { ...item, status: "done", usage };
                        }));
                        commit(latest, true);
                    }
                },
                onAgentStepEnd: (step) => {
                    latest = { ...latest, messages: [...latest.messages, ...step.response.messages], updatedAt: Date.now() };
                    commit(latest, true);
                },
            });
            if (typeof result === "string" || !result.messages) throw new Error("TEXT_TOOLS_UNSUPPORTED");
            signal.throwIfAborted();
            const lastUser = latest.items.findLastIndex((item) => item.role === "user");
            const responded = latest.items.slice(lastUser + 1).some((item) => item.role === "tool" || item.role === "notice" || (item.role === "assistant" && item.text.trim()));
            if (!responded) {
                latest = {
                    ...latest,
                    items: [...latest.items, { id: nanoid(), role: "error", text: "模型本次没有返回内容，请重试或更换文本模型。", createdAt: Date.now() }],
                };
                commit(latest, true);
            }
        } catch (error) {
            if (removedRef.current.has(sessionId)) return;
            const aborted = signal.aborted;
            if (!aborted) console.error("[create-agent] failed", error);
            const message = aborted
                ? "已停止本次 Agent 运行，已完成的生成保留在记录中。"
                : formatTextAgentError(error, "本次 Agent 运行没有完成，请检查模型与渠道设置后重试。");
            const nextItems = latest.items.map((item) => {
                if ((item.role === "assistant" || item.role === "tool") && item.status === "running") {
                    return { ...item, status: "failed" as const };
                }
                if (item.role === "tool" && item.setItems?.length && item.status === "generating") {
                    return {
                        ...item,
                        status: (item.setItems.some((sub) => sub.status === "done") ? "done" : "failed") as "done" | "failed",
                        setItems: item.setItems.map((sub) =>
                            sub.status === "pending" || sub.status === "generating"
                                ? { ...sub, status: "cancelled" as const, error: aborted ? "已停止" : undefined }
                                : sub,
                        ),
                    };
                }
                return item;
            });
            latest = { ...latest, items: [...nextItems, { id: nanoid(), role: "error", text: message, createdAt: Date.now() }] };
            commit(latest, true);
        } finally {
            runRef.current = null;
            setRunningSession(null);
            setCompacting(false);
            setPreparingTool(null);
        }
    }, [commit, config, openConfigDialog, runImageSetForItem, runSingleImageForItem]);

    const continueGeneration = useCallback((sessionId: string, note: string, options: SendOptions) => {
        const current = threadsRef.current.find((thread) => thread.id === sessionId);
        if (!current || runRef.current || current.items.some((item) => item.role === "tool" && (item.status === "waiting" || item.status === "generating"))) return;
        return send(sessionId, note, { ...options, visible: false, notice: "已确认生成，继续执行后续步骤。" });
    }, [send]);

    const confirmGeneration = useCallback(async (sessionId: string, item: ToolItem, overrides: Partial<AiConfig>) => {
        const patch = (updater: (current: ToolItem) => ToolItem) => patchItem(sessionId, item.id, (current) => (current.role === "tool" ? updater(current) : current));
        if (item.toolName === "generate_image_set") {
            const input = item.input as ImageSetToolInput;
            if (!input?.items?.length) return;
            const res = await runImageSetForItem({
                sessionId,
                input,
                baseReferences: item.references ?? [],
                baseOverrides: { ...overrides, count: "1" },
                patch: (updater) => patch(updater),
            });
            const note = res.ok
                ? `用户已确认并完成了套图「${input.title}」生成（${res.completed}/${res.total} 张）。请简短总结结果或给出下一步微调建议。`
                : `用户确认了套图「${input.title}」生成，但未能完成：${res.error || "部分或全部图片失败"}。请向用户说明原因并给出建议。`;
            void continueGeneration(sessionId, note, { references: [] });
            return;
        }
        const input = item.input as SingleImageToolInput;
        const prompt = typeof input?.prompt === "string" ? input.prompt.trim() : "";
        if (!prompt) return;
        const res = await runSingleImageForItem({
            sessionId,
            prompt,
            references: item.references ?? [],
            overrides,
            patch: (updater) => patch(updater),
        });
        const generated = res.ok && "images" in res ? res.images?.[0] : undefined;
        const note = res.ok
            ? `用户已确认并完成了这次图片生成${generated?.storageKey ? `（storageKey="${generated.storageKey}"）` : ""}。请简短总结画面亮点或继续后续步骤。`
            : `用户确认了这次图片生成，但生成失败了：${"error" in res ? res.error : "未知错误"}。请向用户说明原因并给出建议。`;
        void continueGeneration(sessionId, note, { references: [] });
    }, [continueGeneration, patchItem, runImageSetForItem, runSingleImageForItem]);

    const rejectGeneration = useCallback((sessionId: string, item: ToolItem) => {
        patchItem(sessionId, item.id, (current) => (current.role === "tool" ? { ...current, status: "rejected" } : current));
        const note = "用户拒绝了这个生成卡片，没有生成任何内容。请根据用户意图调整提示词、参数或方式，或先询问用户。";
        void continueGeneration(sessionId, note, { references: [] });
    }, [continueGeneration, patchItem]);

    const retrySetItem = useCallback(async (sessionId: string, item: ToolItem, itemIndex: number) => {
        const input = item.input as ImageSetToolInput | undefined;
        if (!input?.items?.[itemIndex]) return;
        const patch = (updater: (current: ToolItem) => ToolItem) => patchItem(sessionId, item.id, (current) => (current.role === "tool" ? updater(current) : current));

        if (itemIndex === 0 && input.anchorFirst !== false) {
            await runImageSetForItem({
                sessionId,
                input,
                baseReferences: item.references ?? [],
                baseOverrides: imageOverridesFromInput(input, config, { forceCount: "1" }),
                patch: (updater) => patch(updater),
            });
            return;
        }

        const sub = input.items[itemIndex];
        const anchorStorageKey = item.anchorStorageKey;
        const isAnchoredFollower = input.anchorFirst !== false && Boolean(anchorStorageKey) && itemIndex > 0;
        const refs: ReferenceImage[] = [
            ...(item.references ?? []),
            ...(isAnchoredFollower ? [{ id: nanoid(), name: "首图锚点.png", type: "image/png", storageKey: anchorStorageKey }] : []),
        ];
        const itemPrompt = buildSetItemPrompt(input.styleSpec, sub, isAnchoredFollower);
        const itemOverrides: Partial<AiConfig> = {
            ...imageOverridesFromInput(input, config, { forceCount: "1" }),
            ...(sub.ratio ? imageOverridesFromInput({ ratio: sub.ratio, scale: input.scale }, config, { forceCount: "1" }) : {}),
            count: "1",
        };
        const updateSub = (nextPatch: Partial<CreateAgentSetItem>) => {
            patch((current) => ({
                ...current,
                setItems: (current.setItems ?? []).map((entry) => (entry.index === itemIndex ? { ...entry, ...nextPatch } : entry)),
            }));
        };
        updateSub({ status: "generating", error: undefined });
        const stored = await generateImage({
            prompt: itemPrompt,
            sessionId,
            references: refs,
            overrides: itemOverrides,
            silent: true,
            onLog: (log) => updateSub({ logId: log.id }),
        });
        const image = stored?.images?.[0];
        if (image) {
            updateSub({ status: "done", logId: stored?.id, storageKey: image.storageKey, error: undefined });
            // 同步更新整体状态为完成（若首图已成功）
            patch((current) => ({ ...current, status: "done" }));
        } else {
            updateSub({ status: "failed", logId: stored?.id, error: firstImageError(stored, { ...config, ...itemOverrides }) });
        }
    }, [config, generateImage, patchItem, runImageSetForItem]);

    const stop = useCallback(() => runRef.current?.abort(), []);

    const remove = useCallback(async (sessionId: string) => {
        removedRef.current.add(sessionId);
        threadsRef.current = threadsRef.current.filter((item) => item.id !== sessionId);
        setThreads(threadsRef.current);
        try { await deleteAgentThread(sessionId); } catch (error) { console.error("[create-agent] delete thread", error); }
        if (runningSession === sessionId) runRef.current?.abort();
    }, [runningSession]);

    return {
        threads,
        ready,
        runningSession,
        compacting,
        preparingTool,
        send,
        continueGeneration,
        confirmGeneration,
        rejectGeneration,
        retrySetItem,
        stop,
        remove,
        patchItem,
    };
}
