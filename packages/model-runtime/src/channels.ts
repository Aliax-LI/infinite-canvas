import axios from "axios";
import type { FetchedChannelModel, ModelListFormat } from "@infinite-canvas/shared/channels";
import { ModelExecutionError } from "@infinite-canvas/shared/model-http";
import { buildModelApiUrl } from "./script.js";

const CONTEXT_WINDOW_KEYS = [
    "context_length",
    "context_window",
    "contextWindow",
    "contextLength",
    "inputTokenLimit",
    "input_token_limit",
    "max_context_length",
    "max_context_tokens",
    "max_input_tokens",
    "max_prompt_tokens",
    "max_model_len",
] as const;

function parsePositiveContextWindow(value: unknown): number | undefined {
    const num = typeof value === "number"
        ? value
        : typeof value === "string" && /^\d+$/.test(value.trim())
            ? Number(value.trim())
            : NaN;
    if (!Number.isFinite(num) || num < 1024) return undefined;
    return Math.round(num);
}

function extractModelContextWindow(item: unknown): number | undefined {
    if (!item || typeof item !== "object") return undefined;
    const record = item as Record<string, unknown>;
    const containers: Record<string, unknown>[] = [record];
    for (const nestedKey of ["limits", "top_provider", "architecture", "metadata"]) {
        const nested = record[nestedKey];
        if (nested && typeof nested === "object") containers.push(nested as Record<string, unknown>);
    }
    for (const container of containers) {
        for (const key of CONTEXT_WINDOW_KEYS) {
            const parsed = parsePositiveContextWindow(container[key]);
            if (parsed !== undefined) return parsed;
        }
    }
    return undefined;
}

export async function fetchChannelModels(
    baseUrl: string,
    apiKey: string,
    format: ModelListFormat,
    mapUrl: (url: string) => string,
    signal?: AbortSignal,
    fallbackUrl?: (url: string) => string,
): Promise<FetchedChannelModel[]> {
    const base = baseUrl.replace(/\/+$/, "");
    const root = /\/v1(?:beta)?$/i.test(base) ? base : `${base}/v1beta`;
    const endpoint = format === "gemini" ? `${root}/models` : buildModelApiUrl(baseUrl, "/models");
    const url = mapUrl(endpoint);
    const fallback = fallbackUrl?.(endpoint);
    const headers = format === "gemini" ? { "x-goog-api-key": apiKey, "Content-Type": "application/json" } : { Authorization: `Bearer ${apiKey}` };
    try {
        let response;
        try {
            response = await axios.get(url, { headers, signal });
        } catch (error) {
            if (!fallback || fallback === url || axios.isCancel(error) || signal?.aborted || !axios.isAxiosError(error) || error.response !== undefined) {
                throw error;
            }
            response = await axios.get(fallback, { headers, signal });
        }
        if (response.data.error) throw new axios.AxiosError("Model list failed", undefined, response.config, response.request, response);
        const rawList: unknown[] = format === "gemini"
            ? (Array.isArray(response.data.models) ? response.data.models : [])
            : (Array.isArray(response.data.data) ? response.data.data : []);
        const byName = new Map<string, FetchedChannelModel>();
        for (const item of rawList) {
            if (!item || typeof item !== "object") continue;
            const rawName = format === "gemini"
                ? (item as { name?: string }).name?.replace(/^models\//, "")
                : (item as { id?: string }).id;
            const name = rawName?.trim();
            if (!name) continue;
            const contextWindow = extractModelContextWindow(item);
            const existing = byName.get(name);
            if (!existing) {
                byName.set(name, contextWindow !== undefined ? { name, contextWindow } : { name });
            } else if (existing.contextWindow === undefined && contextWindow !== undefined) {
                byName.set(name, { name, contextWindow });
            }
        }
        return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
    } catch (error) {
        signal?.throwIfAborted();
        if (axios.isCancel(error)) throw error;
        if (axios.isAxiosError(error)) {
            const status = error.response?.status;
            console.warn("[channels] model list request failed", { status, code: error.code });
            if (status === 401 || status === 403 || error.response?.data?.error?.code === "invalid_api_key") throw new ModelExecutionError("MODEL_LIST_AUTH");
            if (status === 429) throw new ModelExecutionError("MODEL_LIST_LIMITED");
            if (!error.response) throw new ModelExecutionError(url !== endpoint ? "MODEL_PROXY" : "MODEL_LIST_CONNECTION");
        }
        throw new ModelExecutionError("MODEL_LIST_FAILED");
    }
}
