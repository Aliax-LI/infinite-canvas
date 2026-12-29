import { ArrowUp, BookOpen, Check, ChevronDown, FolderPlus, Image as ImageIcon, Layers, LoaderCircle, Ratio, Sparkles, Square } from "lucide-react";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@infinite-canvas/plugin-sdk/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@infinite-canvas/plugin-sdk/ui/tooltip";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { AudioSettingsPanel } from "@workbench/components/audio-settings-panel";
import { CreateAgentSettings } from "./create-agent-settings";
import { CreateReferenceDeck } from "./create-reference-deck";
import { ImageSettingsPanel, imageSizeLabel } from "@workbench/components/image-settings-panel";
import { ModelPicker } from "@workbench/components/model-picker";
import { VideoSettingsPanel, videoResolutionLabel, videoSecondsLabel, videoSizeLabel } from "@workbench/components/video-settings-panel";
import { audioFormatLabel, audioSpeedLabel, audioVoiceLabel } from "@workbench/lib/audio-generation";
import { canvasThemes } from "@workbench/lib/canvas-theme";
import { normalizeGenerationOptions, visibleOptions } from "@workbench/lib/generation-options";
import { useThemeStore } from "@workbench/stores/use-theme-store";
import type { AiConfig } from "@workbench/stores/use-config-store";
import type { ReferenceImage } from "@workbench/types/image";
import type { CreateMode } from "@workbench/services/create/logs";
import { CreationPromptEditor } from "./create-prompt-editor";

type UpdateAiConfig = <K extends Exclude<keyof AiConfig, "channels">>(key: K, value: AiConfig[K]) => unknown;

export function CreateComposer({ type, onTypeChange, prompt, onPromptChange, references, running, config, updateConfig, onGenerate, onAddFiles, onRemoveReference, onReorderReferences, onPreviewReference, onOpenPrompts, onOpenAssets, openConfigDialog, onStop, inline = false }: {
    type: CreateMode;
    onTypeChange: (type: CreateMode) => void;
    prompt: string;
    onPromptChange: (prompt: string) => void;
    references: ReferenceImage[];
    running: boolean;
    config: AiConfig;
    updateConfig: UpdateAiConfig;
    onGenerate: () => void;
    onAddFiles: (files: File[]) => void;
    onRemoveReference: (id: string) => void;
    onReorderReferences?: (next: ReferenceImage[]) => void;
    onPreviewReference: (reference: ReferenceImage, references?: ReferenceImage[]) => void;
    onOpenPrompts: () => void;
    onOpenAssets: () => void;
    openConfigDialog: (shouldPromptContinue?: boolean) => void;
    onStop?: () => void;
    inline?: boolean;
}) {
    const fileInput = useRef<HTMLInputElement>(null);
    const [modeOpen, setModeOpen] = useState(false);
    const [countOpen, setCountOpen] = useState(false);
    const [fileDragOver, setFileDragOver] = useState(false);
    const dragCounter = useRef(0);
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const disabled = !prompt || running;
    const imageCount = Math.max(1, Math.min(10, Number(config.count) || 1));
    const countOptions = visibleOptions(normalizeGenerationOptions(config.generationOptions).imageCount.filter((option) => option.enabled), String(imageCount))
        .sort((a, b) => Number(a.value) - Number(b.value));
    const sizeText = imageSizeLabel(config.size).replace(/^(\d+)k/i, "$1K");
    const transparentBg = config.background === "transparent";
    const otherSummary = type === "video"
        ? `${videoResolutionLabel(config.vquality)} · ${videoSizeLabel(config.videoSize)} · ${videoSecondsLabel(config.videoSeconds)}`
        : `${audioVoiceLabel(config.audioVoice)} · ${audioFormatLabel(config.audioFormat)} · ${audioSpeedLabel(config.audioSpeed)}`;
    const modelKey = type === "agent" ? "textModel" : type === "image" ? "imageModel" : type === "video" ? "videoModel" : "audioModel";

    const hasFileTransfer = (event: DragEvent) => Array.from(event.dataTransfer.types || []).includes("Files");

    return (
        <div className={inline ? "relative w-full" : "pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-background via-background/95 to-transparent px-3 pb-3 pt-10 sm:px-6 sm:pb-5"}>
            <div
                className={cn(
                    "pointer-events-auto relative mx-auto max-w-[920px] rounded-[22px] border bg-card/95 px-4 pb-3 pt-3.5 shadow-[0_14px_44px_rgba(0,0,0,0.08)] backdrop-blur-xl transition-colors dark:bg-card/90 dark:shadow-[0_16px_48px_rgba(0,0,0,0.45)]",
                    fileDragOver ? "border-sky-500 ring-2 ring-sky-500/20" : "border-border/80",
                )}
                onDragEnter={(event) => {
                    if (!hasFileTransfer(event)) return;
                    event.preventDefault();
                    dragCounter.current += 1;
                    setFileDragOver(true);
                }}
                onDragOver={(event) => {
                    if (!hasFileTransfer(event)) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "copy";
                }}
                onDragLeave={(event) => {
                    if (!hasFileTransfer(event)) return;
                    dragCounter.current = Math.max(0, dragCounter.current - 1);
                    if (dragCounter.current === 0) setFileDragOver(false);
                }}
                onDrop={(event) => {
                    dragCounter.current = 0;
                    setFileDragOver(false);
                    if (!event.dataTransfer.files?.length) return;
                    event.preventDefault();
                    onAddFiles(Array.from(event.dataTransfer.files));
                }}
            >
                <div className="flex items-start gap-3">
                    <CreateReferenceDeck
                        references={references}
                        fileDragOver={fileDragOver}
                        onTriggerUpload={() => fileInput.current?.click()}
                        onRemove={onRemoveReference}
                        onPreview={(item, items) => onPreviewReference(item, items)}
                        onReorder={onReorderReferences}
                        onDropFiles={onAddFiles}
                    />
                    <div className="min-w-0 flex-1">
                        <CreationPromptEditor
                            value={prompt}
                            references={references}
                            placeholder={
                                type === "agent"
                                    ? "描述想画的画面、上传图片连续微调，或让 AI 助手一次规划整套系列图…"
                                    : references.length > 0
                                        ? "结合参考、输入文字或 @ 引用参考图，描述你想如何调整图片（回车直接生图）"
                                        : "上传参考图、输入文字，描述你想生成的图片（回车直接生图）"
                            }
                            onChange={onPromptChange}
                            onSubmit={onGenerate}
                        />
                    </div>
                </div>

                <div className="mt-2.5 flex items-center gap-1 overflow-x-auto pt-1 sm:gap-1.5">
                    <Popover open={modeOpen} onOpenChange={setModeOpen}>
                        <PopoverTrigger asChild>
                            <button
                                type="button"
                                aria-label="创作类型"
                                className={cn(
                                    "group/mode inline-flex h-8 w-auto shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition outline-none",
                                    type === "agent"
                                        ? "bg-sky-500/10 text-sky-600 hover:bg-sky-500/15 dark:bg-sky-400/15 dark:text-sky-400 dark:hover:bg-sky-400/20"
                                        : "bg-foreground/[0.06] text-foreground/90 hover:bg-foreground/[0.1] dark:bg-white/10 dark:text-foreground dark:hover:bg-white/15",
                                )}
                            >
                                {type === "agent" ? <Sparkles className="size-3.5" /> : <ImageIcon className="size-3.5" />}
                                <span>{type === "agent" ? "AI 助手" : "图片生成"}</span>
                                <ChevronDown className={cn("size-3 opacity-75 transition-transform duration-150", modeOpen && "rotate-180")} />
                            </button>
                        </PopoverTrigger>
                        <PopoverContent
                            side="top"
                            align="start"
                            sideOffset={8}
                            onOpenAutoFocus={(event) => event.preventDefault()}
                            className="w-[292px] space-y-1 rounded-2xl border border-border/80 bg-popover/95 p-1.5 shadow-[0_14px_38px_rgba(0,0,0,0.12)] backdrop-blur-xl dark:shadow-[0_16px_42px_rgba(0,0,0,0.5)]"
                        >
                            {([
                                {
                                    value: "agent" as const,
                                    title: "AI 助手",
                                    badge: "Agent",
                                    description: "多轮对话改图、系列套图与创作记忆",
                                    icon: Sparkles,
                                },
                                {
                                    value: "image" as const,
                                    title: "图片生成",
                                    description: "指定提示词、比例与张数快速直出",
                                    icon: ImageIcon,
                                },
                            ]).map((option) => {
                                const active = (type === "agent" ? "agent" : "image") === option.value;
                                const Icon = option.icon;
                                return (
                                    <button
                                        key={option.value}
                                        type="button"
                                        role="menuitemradio"
                                        aria-checked={active}
                                        onClick={() => {
                                            onTypeChange(option.value);
                                            setModeOpen(false);
                                        }}
                                        className={cn(
                                            "flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition outline-none",
                                            active
                                                ? option.value === "agent"
                                                    ? "bg-sky-500/[0.09] text-foreground dark:bg-sky-400/12"
                                                    : "bg-foreground/[0.06] text-foreground"
                                                : "hover:bg-foreground/[0.045]",
                                        )}
                                    >
                                        <span
                                            className={cn(
                                                "grid size-8 shrink-0 place-items-center rounded-xl transition",
                                                active
                                                    ? option.value === "agent"
                                                        ? "bg-sky-500/15 text-sky-600 dark:bg-sky-400/20 dark:text-sky-400"
                                                        : "bg-foreground/10 text-foreground"
                                                    : "bg-foreground/[0.05] text-muted-foreground",
                                            )}
                                        >
                                            <Icon className="size-4" />
                                        </span>
                                        <span className="min-w-0 flex-1">
                                            <span className="flex items-center gap-1.5">
                                                <span className="text-[12.5px] font-semibold leading-tight">{option.title}</span>
                                                {option.badge ? (
                                                    <span className="rounded bg-sky-500/12 px-1.5 py-0.5 text-[10px] font-medium leading-none text-sky-600 dark:bg-sky-400/18 dark:text-sky-400">
                                                        {option.badge}
                                                    </span>
                                                ) : null}
                                            </span>
                                            <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">
                                                {option.description}
                                            </span>
                                        </span>
                                        {active ? (
                                            <Check
                                                className={cn(
                                                    "size-4 shrink-0",
                                                    option.value === "agent" ? "text-sky-600 dark:text-sky-400" : "text-foreground",
                                                )}
                                            />
                                        ) : null}
                                    </button>
                                );
                            })}
                        </PopoverContent>
                    </Popover>

                    {type === "agent" ? (
                        <>
                            <ModelPicker
                                config={config}
                                value={config.textModel}
                                capability="text"
                                badge="助手"
                                heading="助手模型 · 对话策划与编排"
                                placeholder="选择助手模型"
                                onChange={(model) => updateConfig("textModel", model)}
                                className="h-8 min-w-0 max-w-[165px] shrink-0 rounded-full border-0 bg-transparent px-2 text-xs text-foreground/85 shadow-none hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-0 sm:max-w-[190px] dark:bg-transparent dark:hover:bg-white/10"
                                onMissingConfig={() => openConfigDialog(false)}
                            />
                            <ModelPicker
                                config={config}
                                value={config.imageModel || config.model}
                                capability="image"
                                badge="生图"
                                heading="生图模型 · 画面渲染出图"
                                placeholder="选择生图模型"
                                onChange={(model) => updateConfig("imageModel", model)}
                                className="h-8 min-w-0 max-w-[165px] shrink-0 rounded-full border-0 bg-transparent px-2 text-xs text-foreground/85 shadow-none hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-0 sm:max-w-[190px] dark:bg-transparent dark:hover:bg-white/10"
                                onMissingConfig={() => openConfigDialog(false)}
                            />
                        </>
                    ) : (
                        <ModelPicker
                            config={config}
                            value={config[modelKey] || config.model}
                            capability={type}
                            onChange={(model) => updateConfig(modelKey, model)}
                            className="h-8 min-w-0 max-w-[170px] rounded-full border-0 bg-transparent px-2 text-xs text-foreground/85 shadow-none hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-0 sm:min-w-0 dark:bg-transparent dark:hover:bg-white/10"
                            onMissingConfig={() => openConfigDialog(false)}
                        />
                    )}

                    {type === "agent" ? (
                        <CreateAgentSettings />
                    ) : type === "image" ? (
                        <>
                            <Popover>
                                <PopoverTrigger asChild>
                                    <button
                                        type="button"
                                        aria-label="画面比例与分辨率"
                                        className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs text-muted-foreground transition hover:bg-foreground/[0.06] hover:text-foreground data-[state=open]:bg-foreground/[0.07] data-[state=open]:text-foreground"
                                    >
                                        <Ratio className="size-3.5 opacity-80" />
                                        <span className="tabular-nums">{sizeText}</span>
                                    </button>
                                </PopoverTrigger>
                                <PopoverContent align="start" side="top" collisionPadding={12} onOpenAutoFocus={(event) => event.preventDefault()}
                                    className="thin-scrollbar max-h-[min(560px,var(--radix-popover-content-available-height,70dvh))] w-[min(336px,calc(100vw-24px))] overflow-y-auto overscroll-contain rounded-2xl p-3.5">
                                    <ImageSettingsPanel config={config} onConfigChange={(key, value) => updateConfig(key, value)} theme={theme} showTitle={false} hideCountAndBackground className="w-full space-y-3" />
                                </PopoverContent>
                            </Popover>
                            <Popover open={countOpen} onOpenChange={setCountOpen}>
                                <PopoverTrigger asChild>
                                    <button
                                        type="button"
                                        aria-label={`选择生成数量：${imageCount}`}
                                        className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs text-muted-foreground transition hover:bg-foreground/[0.06] hover:text-foreground data-[state=open]:bg-foreground/[0.07] data-[state=open]:text-foreground"
                                    >
                                        <Layers className="size-3.5 opacity-80" />
                                        <span className="tabular-nums">{`${imageCount}张`}</span>
                                    </button>
                                </PopoverTrigger>
                                <PopoverContent align="start" side="top" sideOffset={8} collisionPadding={12} onOpenAutoFocus={(event) => event.preventDefault()}
                                    className="w-auto min-w-[230px] rounded-2xl p-3">
                                    <div className="mb-2 text-[11.5px] font-medium text-muted-foreground">选择生成数量</div>
                                    <div
                                        className="grid gap-0.5 rounded-lg bg-foreground/[0.05] p-0.5"
                                        style={{ gridTemplateColumns: `repeat(${Math.min(countOptions.length, 8)}, minmax(30px, 1fr))` }}
                                    >
                                        {countOptions.map((item) => {
                                            const active = imageCount === Number(item.value);
                                            return (
                                                <button
                                                    key={item.value}
                                                    type="button"
                                                    onClick={() => {
                                                        updateConfig("count", item.value);
                                                        setCountOpen(false);
                                                    }}
                                                    className={cn(
                                                        "h-7 cursor-pointer rounded-md px-2 text-xs tabular-nums transition",
                                                        active
                                                            ? "bg-background font-semibold text-foreground shadow-xs dark:bg-foreground/15"
                                                            : "text-muted-foreground hover:text-foreground",
                                                    )}
                                                >
                                                    {item.value}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </PopoverContent>
                            </Popover>
                            <button
                                type="button"
                                aria-pressed={transparentBg}
                                onClick={() => updateConfig("background", transparentBg ? "" : "transparent")}
                                className={cn(
                                    "hidden h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs transition sm:inline-flex",
                                    transparentBg
                                        ? "bg-foreground/[0.09] font-medium text-foreground"
                                        : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground",
                                )}
                            >
                                <span>{transparentBg ? "透明背景" : "自动背景"}</span>
                            </button>
                        </>
                    ) : (
                        <Popover>
                            <PopoverTrigger asChild>
                                <button type="button" aria-label="生成参数" className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs text-muted-foreground transition hover:bg-foreground/[0.06] hover:text-foreground">
                                    <span className="truncate">{otherSummary}</span>
                                </button>
                            </PopoverTrigger>
                            <PopoverContent align="start" side="top" collisionPadding={12} onOpenAutoFocus={(event) => event.preventDefault()}
                                className="thin-scrollbar max-h-[min(560px,var(--radix-popover-content-available-height,70dvh))] w-[min(340px,calc(100vw-24px))] overflow-y-auto overscroll-contain rounded-2xl p-3.5">
                                {type === "video"
                                    ? <VideoSettingsPanel config={config} onConfigChange={(key, value) => updateConfig(key, value)} theme={theme} showTitle={false} className="w-full space-y-3" />
                                    : <AudioSettingsPanel config={config} onConfigChange={(key, value) => updateConfig(key, value)} theme={theme} showTitle={false} className="w-full space-y-3" />}
                            </PopoverContent>
                        </Popover>
                    )}

                    <TooltipProvider>
                        <ComposerTool label="提示词库" icon={<BookOpen className="size-3.5" />} onClick={onOpenPrompts} />
                        <ComposerTool label="我的资产" icon={<FolderPlus className="size-3.5" />} onClick={onOpenAssets} />
                    </TooltipProvider>

                    <Button
                        type="button"
                        size="icon"
                        className="ml-auto size-8 shrink-0 rounded-full"
                        disabled={running ? !onStop : disabled}
                        aria-busy={running}
                        onClick={running && onStop ? onStop : onGenerate}
                    >
                        {running && onStop ? <Square className="size-3.5 fill-current" /> : running ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowUp className="size-4 stroke-[2.25]" />}
                        <span className="sr-only">{running && onStop ? "停止" : "生成"}</span>
                    </Button>
                </div>
            </div>
            <input
                ref={fileInput}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(event) => {
                    if (event.target.files) onAddFiles(Array.from(event.target.files));
                    event.target.value = "";
                }}
            />
        </div>
    );
}

function ComposerTool({ label, icon, onClick }: { label: string; icon: ReactNode; onClick: () => void }) {
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                <Button type="button" variant="ghost" size="icon-sm" className="size-8 shrink-0 rounded-full text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground" aria-label={label} onClick={onClick}>{icon}</Button>
            </TooltipTrigger>
            <TooltipContent>{label}</TooltipContent>
        </Tooltip>
    );
}
