import type { ModelCapability } from "@infinite-canvas/shared/models";

const VIDEO_KEYWORDS = ["video", "sora", "veo", "kling", "hailuo", "seedance", "vidu", "runway", "luma", "pixverse", "gemini-omni", "即梦", "可灵", "海螺"];
const AUDIO_KEYWORDS = ["audio", "tts", "speech", "voice", "music", "sound", "suno", "lyria"];
const IMAGE_KEYWORDS = ["seedream", "gpt-image", "image", "dall-e", "dalle", "imagen", "flux", "sdxl", "stable-diffusion", "midjourney", "t2i", "i2i", "nano-banana", "nano_banana", "nano banana", "nanobanana"];

/**
 * 按名称预选新增模型的用途，保存后的用途由用户选择决定。
 */
export function guessCapability(name: string): ModelCapability {
    const value = name.toLowerCase();
    if (VIDEO_KEYWORDS.some((keyword) => value.includes(keyword))) return "video";
    if (AUDIO_KEYWORDS.some((keyword) => value.includes(keyword))) return "audio";
    if (IMAGE_KEYWORDS.some((keyword) => value.includes(keyword))) return "image";
    if (/(?:^|[\/_-])wanx?\d/.test(value)) return "video";
    return "text";
}

/**
 * 新增模型或切换用途时，按名称和用途预选调用脚本。
 */
export function defaultCallScriptId(name: string, capability: ModelCapability) {
    if (capability === "image" && /gemini|nano[-_ ]?banana/i.test(name)) return "gemini-image";
    if (capability === "image" && /grok.*image/i.test(name)) return "grok-image";
    if (capability === "video" && /grok.*video/i.test(name)) return "grok-video-generations";
    if (capability === "audio") return "openai-chat-audio";
    return `openai-${capability}`;
}

/**
 * 按模型名称推断默认上下文窗口大小（仅在接口未返回上下文上限时作为默认值）。
 */
export function defaultContextWindow(name: string): number {
    const value = name.toLowerCase();
    const millionMatch = value.match(/(?:^|[^0-9])([12])m(?:$|[^a-z0-9])/);
    if (millionMatch) return Number(millionMatch[1]) * 1_000_000;
    const kMatch = value.match(/(?:^|[^0-9])(256|200|128|64|32)k(?:$|[^a-z0-9])/);
    if (kMatch) return Number(kMatch[1]) * 1_000;
    if (value.includes("gemini")) return 1_000_000;
    if (/claude|gpt-5|gpt-6|o[134](?:$|[-_ ])|codex/.test(value)) return 200_000;
    return 128_000;
}

export function formatContextWindowLabel(tokens?: number) {
    if (!tokens || !Number.isFinite(tokens) || tokens <= 0) return "";
    if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(1))}M`;
    if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
    return String(tokens);
}

/**
 * 为手动添加和拉取的模型生成初始配置。
 */
export function detectChannelModel(name: string, contextWindow?: number) {
    const capability = guessCapability(name);
    return {
        name,
        capability,
        scriptId: defaultCallScriptId(name, capability),
        ...(capability === "text" ? { agentSettings: { contextWindow: contextWindow ?? defaultContextWindow(name), autoCompact: true } } : {}),
    };
}

/**
 * 按模型名称模糊识别品牌图标；具体品牌优先于泛化前缀（如 gpt-image-grok2.0 匹配 Grok）。
 * 未识别时由展示组件使用通用图标。
 */
export function resolveModelIcon(model: string) {
    const name = model.toLowerCase();
    if (!name) return "";
    if (name.includes("grok") || name.includes("gork") || /(?:^|[:/_-])x-?ai(?:$|[:/_-])/.test(name)) return "/icons/grok.svg";
    if (name.includes("kimi") || name.includes("moonshot")) return "/icons/kimi.svg";
    if (name.includes("qwen") || name.includes("qwq") || name.includes("qvq") || name.includes("tongyi")) return "/icons/qwen.svg";
    if (name.includes("wanx") || name.includes("wan2") || /(?:^|[:/_-])wan[-_\d]/.test(name)) return "/icons/wan.png";
    if (name.includes("hunyuan") || /(?:^|[:/_-])hy(?:\d|[-_]|flash|pro|turbo|lite|vision)/.test(name)) return "/icons/hunyuan.svg";
    if (name.includes("deepseek") || name.includes("deep-seek")) return "/icons/deepseek.svg";
    if (name.includes("glm") || name.includes("zhipu") || name.includes("cogview") || name.includes("cogvideo")) return "/icons/glm.svg";
    if (name.includes("doubao") || name.includes("seedream") || name.includes("seedance") || name.includes("jimeng") || name.includes("即梦") || name.includes("skylark")) return "/icons/doubao.svg";
    if (name.includes("claude") || name.includes("anthropic") || name.includes("sonnet") || name.includes("haiku") || name.includes("opus")) return "/icons/claude.svg";
    if (name.includes("gemini") || name.includes("google") || name.includes("gemma") || name.includes("imagen") || name.includes("veo") || name.includes("lyria") || /nano[-_ ]?banana/.test(name)) return "/icons/gemini.svg";
    if (name.includes("hailuo") || name.includes("海螺")) return "/icons/hailuo.svg";
    if (name.includes("minimax") || name.includes("abab")) return "/icons/minimax.svg";
    if (name.includes("kling") || name.includes("可灵") || name.includes("kolors")) return "/icons/kling.svg";
    if (name.includes("vidu")) return "/icons/vidu.svg";
    if (name.includes("flux") || name.includes("kontext")) return "/icons/flux.svg";
    if (name.includes("midjourney") || name.includes("niji") || /(?:^|[:/_-])mj(?:$|[-_\d])/.test(name)) return "/icons/midjourney.svg";
    if (name.includes("mistral") || name.includes("mixtral") || name.includes("pixtral") || name.includes("codestral") || name.includes("ministral")) return "/icons/mistral.svg";
    if (name.includes("llama")) return "/icons/meta.svg";
    if (name.includes("stepfun") || /(?:^|[:/_-])step-[123v]/.test(name)) return "/icons/stepfun.svg";
    if (/(?:^|[:/_-])yi-(?:large|medium|lightning|vision|vl|34b|6b|spark)/.test(name)) return "/icons/yi.svg";
    if (name.includes("suno") || name.includes("chirp")) return "/icons/suno.svg";
    if (name.includes("gpt") || name.includes("openai") || name.includes("chatgpt") || name.includes("dall-e") || name.includes("dalle") || name.includes("sora") || name.includes("codex") || /(?:^|[:/_-])o[134](?:$|[-_ ])/.test(name)) return "/icons/openai.svg";
    return "";
}

/** 只有 currentColor 的单色图标在暗色下反色；带品牌色的图标保持原色。 */
const MONOCHROME_ICONS = new Set(["/icons/openai.svg", "/icons/grok.svg", "/icons/suno.svg", "/icons/flux.svg", "/icons/midjourney.svg", "/icons/yi.svg"]);

export function isMonochromeModelIcon(icon: string) {
    return MONOCHROME_ICONS.has(icon);
}
