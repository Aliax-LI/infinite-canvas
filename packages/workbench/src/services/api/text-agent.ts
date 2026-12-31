import { networkFetch } from "@workbench/services/network/runtime";
import { APICallError, ToolLoopAgent, wrapLanguageModel, type ModelMessage } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { getModelErrorMessage } from "@infinite-canvas/model-runtime/execute";
import { ModelExecutionError, modelErrorMessages } from "@infinite-canvas/shared/model-http";
import { StorageError } from "@infinite-canvas/shared/storage-data";

import { models } from "./models/runtime";
import { modelCallMiddleware } from "./models/observe-text";
import type { TextAgentProtocol } from "@infinite-canvas/shared/model-execution";
import { isChatImageKey } from "@infinite-canvas/shared/chat";
import type { RunPluginArgs } from "./model-plugin";
import { compactAgentContext } from "./agent-context";
import { getImageBlob } from "@workbench/services/image-storage";
import { createImageThumbnail } from "@workbench/lib/image-thumbnail";

const AGENT_VISION_MAX_EDGE = 1536;

async function compressVisionBlob(blob: Blob): Promise<Blob> {
    if (!blob.type.startsWith("image/") || blob.type === "image/svg+xml") return blob;
    try {
        const compressed = await createImageThumbnail(blob, AGENT_VISION_MAX_EDGE);
        return compressed && compressed.size < blob.size ? compressed : blob;
    } catch {
        return blob;
    }
}

export type TextAgentSettings = Pick<ConstructorParameters<typeof ToolLoopAgent>[0], "providerOptions" | "maxOutputTokens">;

export type TextAgentResult = { text: string; messages: ModelMessage[] };

/**
 * Chat Completions 兼容服务（如 DeepSeek）把思考放在 delta.reasoning_content，
 * OpenAI 提供方会丢弃该字段，这里旁路复制一份原始流并转发思考增量。
 */
function reasoningText(value: unknown, depth = 0): string {
    if (!value || typeof value !== "object" || depth > 6) return "";
    if (Array.isArray(value)) {
        for (const item of value) { const text = reasoningText(item, depth + 1); if (text) return text; }
        return "";
    }
    const record = value as Record<string, unknown>;
    for (const key of ["reasoning_content", "reasoning_text"]) {
        if (typeof record[key] === "string" && record[key]) return record[key] as string;
    }
    for (const child of Object.values(record)) { const text = reasoningText(child, depth + 1); if (text) return text; }
    return "";
}

function forwardReasoning(response: Response, onDelta: (text: string) => void) {
    if (!response.body) return response;
    const [body, monitor] = response.body.tee();
    void (async () => {
        const reader = monitor.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let sawSummaryDelta = false;
        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                let index = buffer.indexOf("\n\n");
                while (index >= 0) {
                    const event = buffer.slice(0, index);
                    buffer = buffer.slice(index + 2);
                    for (const line of event.split("\n")) {
                        if (!line.startsWith("data:")) continue;
                        const payload = line.slice(5).trim();
                        if (!payload || payload === "[DONE]") continue;
                        try {
                            const parsed = JSON.parse(payload) as {
                                type?: unknown;
                                delta?: unknown;
                                text?: unknown;
                                item?: { type?: unknown; summary?: Array<{ text?: unknown }> };
                            };
                            if (parsed.type === "response.reasoning_summary_text.delta" && typeof parsed.delta === "string" && parsed.delta) {
                                sawSummaryDelta = true;
                                continue;
                            }
                            if (!sawSummaryDelta && parsed.type === "response.reasoning_summary_text.done" && typeof parsed.text === "string" && parsed.text) {
                                sawSummaryDelta = true;
                                onDelta(parsed.text);
                                continue;
                            }
                            if (!sawSummaryDelta && parsed.type === "response.output_item.done" && parsed.item?.type === "reasoning" && Array.isArray(parsed.item.summary)) {
                                const summaryText = parsed.item.summary
                                    .map((part) => (typeof part?.text === "string" ? part.text : ""))
                                    .filter(Boolean)
                                    .join("\n\n");
                                if (summaryText) {
                                    sawSummaryDelta = true;
                                    onDelta(summaryText);
                                    continue;
                                }
                            }
                            // DeepSeek 的 Responses 用 response.reasoning_text.delta 返回思考正文，AI SDK 只处理摘要事件，会丢掉它。
                            const text = parsed.type === "response.reasoning_text.delta" && typeof parsed.delta === "string" ? parsed.delta : reasoningText(parsed);
                            if (text) onDelta(text);
                        } catch { /* 忽略非 JSON 心跳 */ }
                    }
                    index = buffer.indexOf("\n\n");
                }
            }
        } catch (error) {
            if (!(error instanceof DOMException && error.name === "AbortError")) console.error("[text-agent] reasoning stream", error);
        } finally {
            reader.releaseLock();
        }
    })();
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

const textAgentErrorMessages: Record<string, string> = {
    TEXT_TOOLS_UNSUPPORTED: "当前调用方式不支持工具调用，请在渠道设置中选择支持工具调用的文本模型或调用方式。",
    TEXT_CONFIG_MISSING: "请先在渠道设置中选择可用的文本模型。",
    TEXT_PROXY_FAILED: "使用本地代理的请求未能完成，请确认代理已启动，并在设置的「本地代理」中测试连接。",
    TEXT_NETWORK_FAILED: "无法连接所选渠道，请检查网络与渠道地址；如果服务不允许网页直接访问，可在设置中配置本地代理后重试。",
    TEXT_UPSTREAM_TIMEOUT: "模型响应超时或连接已断开（上游首包超过网关等待时间），请重试或切换响应更快的助手模型。",
    TEXT_REASONING_UNSUPPORTED: "当前模型的调用方式不支持所选思考强度，请选择自动或其他档位。",
    CHAT_REFERENCE_MISSING: "参考图暂时无法读取，请重新添加图片后发送。",
    CHAT_COMPACTION_FAILED: "上下文压缩没有完成，本次运行已停止。可稍后重试，或新建对话继续。",
    CHAT_CONTEXT_TOO_RECENT: "最近两轮内容需要保留，目前没有更早的内容可以压缩，请新建对话后继续。",
    TEXT_INCOMPLETE: modelErrorMessages.SCRIPT_TEXT_INCOMPLETE,
};

function parseErrorPayload(body: string | undefined): unknown {
    if (!body) return undefined;
    try { return JSON.parse(body); } catch { return body; }
}

/** 统一提取 Agent 与对话调用失败的用户可读说明。 */
export function formatTextAgentError(error: unknown, fallback: string): string {
    if (error instanceof ModelExecutionError || error instanceof StorageError) return error.message;
    if (APICallError.isInstance(error)) {
        const detail = getModelErrorMessage(error.data ?? parseErrorPayload(error.responseBody));
        if (detail) return detail;
        if (error.statusCode === 401 || error.statusCode === 403) return modelErrorMessages.MODEL_AUTH;
        if (error.statusCode === 429) return modelErrorMessages.MODEL_LIMITED;
        if (error.statusCode === 404) return modelErrorMessages.MODEL_NOT_FOUND;
        if (error.statusCode === 502) return modelErrorMessages.MODEL_BAD_GATEWAY;
        if (error.statusCode === 503) return modelErrorMessages.MODEL_BUSY;
        return fallback;
    }
    if (error instanceof Error && Object.hasOwn(textAgentErrorMessages, error.message)) return textAgentErrorMessages[error.message];
    return fallback;
}

/**
 * 使用成熟 SDK 处理流式文本、工具参数和各协议的推理上下文。
 */
export async function runTextAgent(protocol: TextAgentProtocol, args: RunPluginArgs, settings: TextAgentSettings = {}): Promise<TextAgentResult> {
    const { config, signal } = args;
    let address: URL;
    try { address = new URL(config.baseUrl); } catch { throw new ModelExecutionError("MODEL_CONFIG_MISSING"); }
    const version = protocol === "gemini" ? "v1beta" : "v1";
    if (!/\/v1(?:beta)?\/?$/.test(address.pathname)) address.pathname += `${address.pathname.endsWith("/") ? "" : "/"}${version}`;
    const options = {
        apiKey: config.apiKey,
        baseURL: address.href.replace(/\/$/, ""),
        fetch: async (url: RequestInfo | URL, init?: RequestInit) => {
            const response = await models.fetchText(config, protocol, String(url), init);
            return (protocol === "chat-completions" || protocol === "responses") && args.onReasoningDelta ? forwardReasoning(response, args.onReasoningDelta) : response;
        },
    };
    const baseModel = protocol === "gemini" ? createGoogleGenerativeAI(options)(config.model)
        : protocol === "anthropic" ? createAnthropic({ ...options, headers: { "anthropic-dangerous-direct-browser-access": "true" } })(config.model)
        : protocol === "responses" ? createOpenAI(options).responses(config.model)
        : createOpenAI(options).chat(config.model);
    const model = args.tools ? wrapLanguageModel({ model: baseModel, middleware: modelCallMiddleware(config, "chat") }) : baseModel;
    const summaryModel = wrapLanguageModel({ model: baseModel, middleware: modelCallMiddleware(config, "summary") });
    if (args.compactContext) {
        await compactAgentContext(summaryModel, args.messages as ModelMessage[], args);
        return { text: "", messages: [] };
    }
    const agent = new ToolLoopAgent({
        model,
        allowSystemInMessages: true,
        tools: args.tools,
        // 沿用原先的串行执行方式；调用方可以指定在某个工具后暂停，不额外设置轮次上限。
        stopWhen: args.stopWhen ?? [],
        toolCallConcurrency: 1,
        onStepStart: args.onAgentStepStart,
        onStepEnd: args.onAgentStepEnd,
        maxRetries: 0,
        maxOutputTokens: settings.maxOutputTokens,
        prepareStep: async ({ messages, steps }) => {
            signal?.throwIfAborted();
            const usage = steps.at(-1)?.usage;
            const contextTokens = steps.length ? usage?.inputTokens !== undefined && usage.outputTokens !== undefined ? usage.inputTokens + usage.outputTokens : undefined : args.contextTokens;
            if (config.agentSettings?.contextWindow && config.agentSettings.autoCompact !== false && contextTokens !== undefined && contextTokens >= config.agentSettings.contextWindow * 0.8) {
                return { messages: await compactAgentContext(summaryModel, messages, args) };
            }
        },
        experimental_download: async (requests) => Promise.all(requests.map(async ({ url, isUrlSupportedByModel }) => {
            signal?.throwIfAborted();
            if (isChatImageKey(url.href)) {
                const rawBlob = await getImageBlob(url.href);
                if (!rawBlob) throw new Error("CHAT_REFERENCE_MISSING");
                const blob = await compressVisionBlob(rawBlob);
                signal?.throwIfAborted();
                return { data: new Uint8Array(await blob.arrayBuffer()), mediaType: blob.type || rawBlob.type };
            }
            if (isUrlSupportedByModel) return null;
            const response = await networkFetch(url.href, { signal });
            if (!response.ok) throw new Error("CHAT_REFERENCE_MISSING");
            const contentType = response.headers.get("content-type") ?? undefined;
            const buffer = await response.arrayBuffer();
            if (contentType?.startsWith("image/")) {
                const rawBlob = new Blob([buffer], { type: contentType });
                const blob = await compressVisionBlob(rawBlob);
                signal?.throwIfAborted();
                return { data: new Uint8Array(await blob.arrayBuffer()), mediaType: blob.type || contentType };
            }
            return { data: new Uint8Array(buffer), mediaType: contentType };
        })),
        providerOptions: settings.providerOptions,
    });
    const result = await agent.stream({ messages: args.messages as ModelMessage[], abortSignal: signal });
    let text = "";
    for await (const event of result.fullStream) {
        if (event.type === "error") throw event.error;
        args.onAgentEvent?.(event);
        if (event.type === "text-delta") {
            text += event.text;
            args.onDelta?.(text);
        }
    }
    signal?.throwIfAborted();
    const finishReason = await result.finishReason;
    if (finishReason === "length" || finishReason === "content-filter" || finishReason === "error") throw new Error("TEXT_INCOMPLETE");
    return { text: await result.text, messages: await result.responseMessages };
}
