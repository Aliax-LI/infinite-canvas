import { tool, zodSchema, type ToolSet } from "ai";
import { z } from "zod";
import { toolDescriptions, toolInputSchemas } from "@infinite-canvas/shared/canvas/tools/schemas";
import { readViewImage, runSiteTool } from "@workbench/lib/agent/agent-site-tools";
import { computeMediaSize } from "@workbench/lib/media-size";
import { selectableModelsByCapability, type AiConfig } from "@workbench/stores/use-config-store";
import { createMemoryCategoryLabels, useCreateMemoryStore, type CreateAgentMemory } from "@workbench/stores/use-create-memory-store";

const siteSchemas = {
    canvas_list_models: toolInputSchemas.canvas_list_models,
    prompts_search: toolInputSchemas.prompts_search,
    assets_add: toolInputSchemas.assets_add,
} as const;

const planStepSchema = z.object({
    title: z.string().min(1),
    status: z.enum(["pending", "in_progress", "completed"]),
});

const imageParams = {
    referenceStorageKeys: z.array(z.string().min(1)).optional().describe("要参考的图片 storageKey 列表，来自当前会话图片索引。多轮改图/局部微调/融图/延续角色时传入；全新无关画面不传"),
    model: z.string().optional().describe("仅当用户在对话中明确指定使用某个特定生图模型时才传（必须来自 list_models 返回的 id）；默认不要传，直接使用用户在底部工具栏选定的生图模型"),
    quality: z.string().optional().describe("图片质量，如 auto、low、medium、high"),
    ratio: z.string().optional().describe("宽高比，如 1:1、2:3、3:4、4:3、16:9、9:16"),
    scale: z.string().optional().describe("分辨率档位，如 1k、2k、4k、auto"),
    count: z.number().int().min(1).max(10).optional().describe("同一提示词并行抽卡张数，默认 1"),
    background: z.enum(["auto", "transparent"]).optional().describe("透明背景贴纸/图标/素材可设为 transparent"),
};

const singleImageSchema = z.object({
    prompt: z.string().min(1).describe("详尽的图片生成或编辑提示词，写清主体、构图、光线、材质、风格与细节"),
    ...imageParams,
});

const imageSetItemSchema = z.object({
    title: z.string().min(1).describe("分镜或子图短标题，如：春·樱花庭院"),
    prompt: z.string().min(1).describe("该张子图独有的场景、动作、构图与细节描述"),
    ratio: z.string().optional().describe("可选单独覆盖该张子图的宽高比"),
});

const imageSetSchema = z.object({
    title: z.string().min(1).describe("套图总标题"),
    styleSpec: z.string().min(1).describe("贯穿整套图的全局视觉规范：统一画风、配色、光影、材质及核心角色/主体的固定外观特征"),
    anchorFirst: z.boolean().optional().default(true).describe("是否开启首图锚定：先生成第 1 张作为风格与角色参考图，再自动带入后续分镜保持一致性"),
    referenceStorageKeys: z.array(z.string().min(1)).optional().describe("可选的初始参考图 storageKey 列表（如用户上传的角色设定图）"),
    model: z.string().optional().describe("仅当用户在对话中明确指定使用某个特定生图模型时才传（必须来自 list_models 返回的 id）；默认不要传，直接使用用户在底部工具栏选定的生图模型"),
    quality: z.string().optional().describe("图片质量，如 auto、low、medium、high"),
    ratio: z.string().optional().describe("整套图默认宽高比，如 1:1、3:4、16:9"),
    scale: z.string().optional().describe("分辨率档位，如 1k、2k、4k、auto"),
    items: z.array(imageSetItemSchema).min(2).max(9).describe("套图分镜清单，2 到 9 张"),
});

export type SingleImageToolInput = z.infer<typeof singleImageSchema>;
export type ImageSetToolInput = z.infer<typeof imageSetSchema>;

export function imageOverridesFromInput(input: unknown, config: AiConfig, options?: { forceCount?: string }): Partial<AiConfig> {
    const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
    const values: Partial<AiConfig> = {};
    const model = typeof raw.model === "string" ? raw.model : "";
    if (model && selectableModelsByCapability(config, "image").includes(model)) {
        values.imageModel = model;
    }
    if (typeof raw.quality === "string" && raw.quality) values.quality = raw.quality;
    if (typeof raw.ratio === "string" && raw.ratio) {
        values.size = computeMediaSize(typeof raw.scale === "string" ? raw.scale : "auto", raw.ratio);
    }
    if (typeof raw.background === "string") {
        values.background = raw.background === "transparent" ? "transparent" : "";
    }
    if (options?.forceCount !== undefined) {
        values.count = options.forceCount;
    } else if (typeof raw.count === "number" && Number.isFinite(raw.count)) {
        values.count = String(Math.max(1, Math.min(10, Math.floor(raw.count))));
    }
    return values;
}

export type SessionImageRef = {
    label: string;
    storageKey: string;
    source: "upload" | "generated";
    description: string;
    isLatest?: boolean;
};

export type CreateAgentToolHandlers = {
    confirmBeforeGenerate: boolean;
    executeSingleImage: (toolCallId: string, input: SingleImageToolInput, signal?: AbortSignal) => Promise<unknown>;
    executeImageSet: (toolCallId: string, input: ImageSetToolInput, signal?: AbortSignal) => Promise<unknown>;
    prepareDraftTool?: (toolCallId: string, toolName: "generate_image" | "generate_image_set", input: SingleImageToolInput | ImageSetToolInput) => void;
};

export function createCreateAgentTools(handlers: CreateAgentToolHandlers): ToolSet {
    return {
        generate_image: tool({
            description: handlers.confirmBeforeGenerate
                ? "准备一次图片生成或编辑：只创建待确认卡片，不会立即生成。用户确认后再发起生图。"
                : "直接生成或编辑一张（或同提示词多张）图片，结果会实时显示在对话流中。支持传入 referenceStorageKeys 引用会话历史图或上传图做连续改图、局部调整和风格延续。",
            inputSchema: zodSchema(singleImageSchema),
            execute: async (input, { toolCallId, abortSignal }) => {
                if (handlers.confirmBeforeGenerate) {
                    handlers.prepareDraftTool?.(toolCallId, "generate_image", input);
                    return { ok: true, status: "awaiting_confirmation", kind: "image", ...input, message: "已创建图片生成卡片，等待用户确认，尚未生成。" };
                }
                return await handlers.executeSingleImage(toolCallId, input, abortSignal);
            },
        }),
        generate_image_set: tool({
            description: handlers.confirmBeforeGenerate
                ? "准备一组 2–9 张主题/分镜连贯的系列套图：只创建待确认卡片，不会立即生成。"
                : "一次生成 2–9 张风格与角色连贯的系列套图（绘本分镜、品牌 KV 系列、四季/多视角海报、IP 套图等）。默认开启 anchorFirst 首图锚定：先生成第 1 张定妆锚点图，成功后自动作为参考图喂给后续分镜。",
            inputSchema: zodSchema(imageSetSchema),
            execute: async (input, { toolCallId, abortSignal }) => {
                if (handlers.confirmBeforeGenerate) {
                    handlers.prepareDraftTool?.(toolCallId, "generate_image_set", input);
                    return { ok: true, status: "awaiting_confirmation", kind: "image_set", ...input, message: `已创建套图规划卡片（${input.items.length} 张），等待用户确认，尚未生成。` };
                }
                return await handlers.executeImageSet(toolCallId, input, abortSignal);
            },
        }),
        view_image: tool({
            description: "查看当前会话中指定 storageKey 的图片画面细节，用于检查生成结果、确认修改位置或理解用户上传的参考图。",
            inputSchema: zodSchema(z.object({ storageKey: z.string().min(1).describe("要查看的图片 storageKey") })),
            toModelOutput: async ({ output }: { output: unknown }) => {
                const { ok, storageKey } = output as { ok?: boolean; storageKey?: string };
                if (!ok || !storageKey) return { type: "json" as const, value: output as never };
                const image = await readViewImage(storageKey);
                return {
                    type: "content" as const,
                    value: [{ type: "file" as const, mediaType: image.mimeType, data: { type: "data" as const, data: image.data } }],
                };
            },
            execute: async ({ storageKey }, { abortSignal }) => {
                try {
                    await readViewImage(storageKey, abortSignal);
                    return { ok: true, storageKey };
                } catch (error) {
                    if (abortSignal?.aborted) throw error;
                    return { ok: false, error: "无法读取该图片，请确认 storageKey 是否正确。" };
                }
            },
        }),
        memory_save: tool({
            description: "保存或更新用户的长期创作记忆（跨会话生效），例如偏好的画风、固定角色/IP 外观设定、品牌视觉规范、常用比例或禁忌项。已有相近记忆时传入 id 覆盖更新；上限 30 条。",
            inputSchema: zodSchema(z.object({
                content: z.string().min(1).describe("简洁明确的记忆内容（单条不超过 240 字）"),
                category: z.enum(["style", "character", "preference"]).default("preference").describe("记忆分类：style 画风、character 角色/IP、preference 通用偏好"),
                id: z.string().optional().describe("要覆盖更新的已有记忆 id"),
            })),
            execute: async (input) => {
                const store = useCreateMemoryStore.getState();
                if (!store.enabled) {
                    return { ok: false, error: "用户已关闭创作记忆开关，本次未写入记忆。" };
                }
                return await store.saveMemory(input);
            },
        }),
        memory_delete: tool({
            description: "按 id 删除一条已过时或用户要求忘掉的创作记忆。",
            inputSchema: zodSchema(z.object({ id: z.string().min(1).describe("要删除的记忆 id") })),
            execute: async ({ id }) => {
                const removed = await useCreateMemoryStore.getState().removeMemory(id);
                return removed
                    ? { ok: true, id, message: "已移除该条创作记忆。" }
                    : { ok: false, id, error: "未找到对应的创作记忆。" };
            },
        }),
        update_plan: tool({
            description: "为需要多阶段配合的复杂创作任务建立或更新执行清单。简单的单图或直接套图请求不必调用。",
            inputSchema: zodSchema(z.object({ steps: z.array(planStepSchema).min(1).max(12) })),
            execute: async ({ steps }) => ({ ok: true, steps, message: `任务计划已更新，共 ${steps.length} 项。` }),
        }),
        list_models: tool({
            description: toolDescriptions.canvas_list_models,
            inputSchema: zodSchema(siteSchemas.canvas_list_models),
            execute: async (input, { abortSignal }) => {
                try { return { ok: true, result: await runSiteTool("canvas_list_models", input as Record<string, unknown>, { signal: abortSignal }) }; }
                catch (error) {
                    if (abortSignal?.aborted) throw error;
                    console.error("[create-agent] list models", error);
                    return { ok: false, error: "暂时无法读取模型列表，请稍后重试。" };
                }
            },
        }),
        search_prompts: tool({
            description: toolDescriptions.prompts_search,
            inputSchema: zodSchema(siteSchemas.prompts_search),
            execute: async (input, { abortSignal }) => {
                try { return { ok: true, result: await runSiteTool("prompts_search", input as Record<string, unknown>, { signal: abortSignal }) }; }
                catch (error) {
                    if (abortSignal?.aborted) throw error;
                    console.error("[create-agent] search prompts", error);
                    return { ok: false, error: "提示词搜索没有完成，请稍后重试。" };
                }
            },
        }),
        add_asset: tool({
            description: toolDescriptions.assets_add,
            inputSchema: zodSchema(siteSchemas.assets_add),
            execute: async (input, { abortSignal }) => {
                try { return { ok: true, result: await runSiteTool("assets_add", input as Record<string, unknown>, { signal: abortSignal }) }; }
                catch (error) {
                    if (abortSignal?.aborted) throw error;
                    console.error("[create-agent] add asset", error);
                    return { ok: false, error: "写入资产没有完成，请确认标题和内容后重试。" };
                }
            },
        }),
    };
}

export function buildCreateAgentSystemPrompt(options: {
    memories: CreateAgentMemory[];
    memoryEnabled: boolean;
    sessionImages: SessionImageRef[];
    confirmBeforeGenerate: boolean;
    customSystemPrompt?: string;
}) {
    const sections: string[] = [
        "你是专注图片创作的 AI 助手（类似 ChatGPT 网页端的图像创作体验）。你擅长将自然语言需求转化为高质量的生图提示词、执行多轮连续改图、编排风格与角色一致的系列套图，并记住用户的长期审美偏好。",
        options.confirmBeforeGenerate
            ? "当前模式为「生成前手动确认」：调用 generate_image 或 generate_image_set 只会创建待确认卡片，不会立即出图。调用后不要再输出多余文字或调用其他工具，直接结束本次回复等待用户确认。"
            : "当前模式为「直接出图」：能明确判断出画面意图时，直接调用 generate_image 或 generate_image_set 开始生成，不要为风格、比例、分辨率、光线等可合理补全的细节反复追问；生成完成后简短总结画面亮点，并可自然地给出一两句下一步微调建议。",
        "只有当用户意图极其模糊、完全不知道要画什么时，才简短追问一句。",
        "【多轮改图与视觉引用规则】\n- 用户本轮上传的参考图会附带在消息中，可直接理解画面。\n- 当用户说「把背景换成…」「改一下表情」「去掉…」「基于上一张/第 N 张/原图继续调整」时，必须从下方「当前会话图片索引」中挑选正确的 storageKey 填入 referenceStorageKeys；默认连续修改引用最新生成的图片。\n- 若用户提出全新、无关的新画面主题，不要传旧图的 referenceStorageKeys。\n- 需要仔细检查某张历史图或刚生成结果的画面细节时，可先调用 view_image 查看。",
        "【套图规则】\n- 用户要求一组 2–9 张不同场景、分镜、主题或视角的系列图（如四季海报、绘本分镜、品牌 KV 套图、IP 多姿态套图）时，优先调用 generate_image_set。\n- 在 styleSpec 中写清统一的画风、配色、光影、材质与角色固定外观特征；items 中每张图写清独立标题与分镜画面。\n- 角色/画风需要强一致时保持 anchorFirst: true（先生成第 1 张定妆锚点图，再自动带入后续分镜）；单张四宫格/九宫格拼图用 generate_image。",
        "【创作记忆规则】\n- 当用户明确表达长期偏好（画风、常用比例、配色、禁忌项）或可复用的角色/品牌设定（如「以后都用 3:4」「我的 IP 叫小橘是一只戴红围巾的橘猫」）时，主动调用 memory_save 记住；已有相似记忆时传入其 id 覆盖更新。\n- 当用户要求忘掉某条记忆时调用 memory_delete。\n- 若记忆达到 30 条上限，按返回提示引导用户或覆盖更新。",
        "需要查询模型列表用 list_models，需要参考现成提示词用 search_prompts，需要保存素材用 add_asset。不要向用户编造未返回的链接或结果，不要暴露密钥和内部报错。使用中文回答，简洁自然。",
    ];

    if (options.memoryEnabled) {
        if (options.memories.length > 0) {
            const lines = options.memories.map(
                (m) => `- [${m.id}] (${createMemoryCategoryLabels[m.category]}) ${m.content}`,
            );
            sections.push(`【用户创作记忆（跨会话生效，默认遵循，用户当轮明确覆盖时以当轮为准）】\n${lines.join("\n")}`);
        } else {
            sections.push("【用户创作记忆】当前暂无保存的记忆。");
        }
    }

    if (options.sessionImages.length > 0) {
        const lines = options.sessionImages.map((img) => {
            const tag = img.isLatest ? " [最新]" : "";
            const src = img.source === "upload" ? "上传" : "生成";
            return `- ${img.label} (${src}${tag}) storageKey="${img.storageKey}"：${img.description}`;
        });
        sections.push(`【当前会话图片索引】\n${lines.join("\n")}`);
    }

    if (options.customSystemPrompt?.trim()) {
        sections.push(`【用户附加系统提示】\n${options.customSystemPrompt.trim()}`);
    }

    return sections.join("\n\n");
}
