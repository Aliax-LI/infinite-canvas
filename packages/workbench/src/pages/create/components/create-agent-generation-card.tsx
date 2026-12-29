import {
    Anchor,
    CheckCircle2,
    ChevronDown,
    ChevronUp,
    Clock3,
    Download,
    FolderPlus,
    Image as ImageIcon,
    ImagePlus,
    Layers,
    LoaderCircle,
    RotateCcw,
    SlidersHorizontal,
    XCircle,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@infinite-canvas/plugin-sdk/ui/popover";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import type { StoredOutputImage } from "@infinite-canvas/shared/sync-records";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { ImageThumbnail } from "@workbench/components/image-thumbnail";
import { ImageSettingsPanel, imageQualityLabel, imageSizeLabel } from "@workbench/components/image-settings-panel";
import { ModelPicker } from "@workbench/components/model-picker";
import { canvasThemes } from "@workbench/lib/canvas-theme";
import { inferMediaRatio, parseAspectRatio, parsePixelSize } from "@workbench/lib/media-size";
import { saveGeneratedAsset } from "@workbench/stores/use-asset-store";
import { useConfigStore, type AiConfig } from "@workbench/stores/use-config-store";
import { useThemeStore } from "@workbench/stores/use-theme-store";
import type { CreateAgentItem, CreateAgentSetItem } from "@workbench/services/create/agent-logs";
import type { CreateLog, ImageLog } from "@workbench/services/create/logs";
import { imageOverridesFromInput, type ImageSetToolInput } from "../create-agent-tools";
import { CreateEntry, type CreateEntryActions } from "./create-entry";

type ToolItem = Extract<CreateAgentItem, { role: "tool" }>;

const statusMeta = {
    running: { label: "准备中…", className: "border-border bg-background text-muted-foreground", icon: LoaderCircle, spin: true },
    waiting: { label: "待确认", className: "border-amber-600/30 bg-amber-500/10 text-amber-700 dark:text-amber-400", icon: Clock3, spin: false },
    generating: { label: "生成中…", className: "border-border bg-background text-muted-foreground", icon: LoaderCircle, spin: true },
    done: { label: "已完成", className: "border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400", icon: CheckCircle2, spin: false },
    failed: { label: "失败", className: "border-destructive/30 bg-destructive/10 text-destructive", icon: XCircle, spin: false },
    rejected: { label: "已拒绝", className: "border-border bg-background text-muted-foreground", icon: XCircle, spin: false },
} as const;

function readPrompt(input: unknown) {
    if (!input || typeof input !== "object" || !("prompt" in input)) return "";
    const prompt = (input as { prompt?: unknown }).prompt;
    return typeof prompt === "string" ? prompt.trim() : "";
}

function imageSummary(config: AiConfig, hideCount = false) {
    const parts = [imageQualityLabel(config.quality || "auto"), imageSizeLabel(config.size || "auto")];
    if (!hideCount) parts.push(`${Math.max(1, Number(config.count) || 1)} 张`);
    return parts.join(" · ");
}

function cssRatio(ratio?: string, fallbackSize?: string) {
    const raw = ratio || fallbackSize || "1:1";
    const pixels = parsePixelSize(raw);
    if (pixels && pixels.width > 0 && pixels.height > 0) return `${pixels.width} / ${pixels.height}`;
    const parsed = parseAspectRatio(inferMediaRatio(raw));
    if (parsed && parsed.width > 0 && parsed.height > 0) return `${parsed.width} / ${parsed.height}`;
    return "1 / 1";
}

export function CreateAgentGenerationCard({ item, config, log, actions, onConfirm, onReject }: {
    item: ToolItem;
    config: AiConfig;
    log?: CreateLog;
    actions: CreateEntryActions;
    onConfirm: (overrides: Partial<AiConfig>) => Promise<void>;
    onReject: () => void;
}) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const [values, setValues] = useState<Partial<AiConfig>>(() => imageOverridesFromInput(item.input, config));
    const [busy, setBusy] = useState(false);
    const panelConfig = { ...config, ...values };
    const prompt = readPrompt(item.input);
    const displayStatus = log
        ? (log.status === "success" ? "done" : log.status === "failed" || log.status === "interrupted" ? "failed" : "generating")
        : item.status;
    const status = statusMeta[displayStatus];
    const StatusIcon = status.icon;
    const disabled = busy || item.status === "running" || item.status === "generating";
    const update = (key: keyof AiConfig, value: string) => setValues((current) => ({ ...current, [key]: value }));

    // 已开始或已完成的直出/确认卡片：直接呈现干净的生成结果（无需多余确认壳）。
    if (log) {
        return <CreateEntry log={log} actions={actions} />;
    }

    if (item.status === "rejected") {
        return (
            <section className="not-prose w-full overflow-hidden rounded-xl border bg-card">
                <div className="flex items-center justify-between gap-3 border-b bg-muted/30 px-3 py-2">
                    <div className="flex min-w-0 items-center gap-2">
                        <ImageIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="truncate text-sm font-medium">生成图片</span>
                    </div>
                    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-5 ${status.className}`}>
                        <StatusIcon className="size-3" aria-hidden="true" />
                        {status.label}
                    </span>
                </div>
                <div className="space-y-2 p-3">
                    {prompt ? <p className="line-clamp-2 rounded-lg bg-muted/40 px-3 py-2 text-xs leading-5 text-muted-foreground">{prompt}</p> : null}
                    <p className="text-xs text-muted-foreground">已拒绝这次生成请求。</p>
                </div>
            </section>
        );
    }

    return (
        <section className="not-prose w-full overflow-hidden rounded-xl border bg-card">
            <div className="flex items-center justify-between gap-3 border-b bg-muted/30 px-3 py-2">
                <div className="flex min-w-0 items-center gap-2">
                    <ImageIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="truncate text-sm font-medium">生成图片</span>
                    <span className="shrink-0 text-xs text-muted-foreground">待确认参数</span>
                </div>
                <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-5 ${status.className}`}>
                    <StatusIcon className={`size-3${status.spin ? " animate-spin" : ""}`} aria-hidden="true" />
                    {status.label}
                </span>
            </div>
            <div className="space-y-3 p-3">
                {prompt ? <p className="whitespace-pre-wrap break-words rounded-lg bg-muted/40 px-3 py-2 text-sm leading-6">{prompt}</p> : null}
                {item.references?.length ? (
                    <div className="flex flex-wrap items-center gap-2">
                        {item.references.map((reference) => (
                            <div key={reference.id} className="size-12 shrink-0 overflow-hidden rounded-lg border bg-muted" title={reference.name}>
                                {reference.storageKey
                                    ? <ImageThumbnail storageKey={reference.storageKey} alt={reference.name} className="size-full object-cover" />
                                    : reference.url || reference.dataUrl
                                        ? <img src={reference.url || reference.dataUrl} alt={reference.name} className="size-full object-cover" />
                                        : null}
                            </div>
                        ))}
                    </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                    <ModelPicker
                        config={config}
                        value={panelConfig.imageModel}
                        capability="image"
                        className="max-w-[220px]"
                        onChange={(model) => update("imageModel", model)}
                        onMissingConfig={() => openConfigDialog(true, "builtin:channels")}
                    />
                    <Popover>
                        <PopoverTrigger asChild>
                            <Button type="button" variant="outline" className="h-8 min-w-0 rounded-full px-3 font-normal">
                                <SlidersHorizontal data-icon="inline-start" />
                                <span className="truncate">{imageSummary(panelConfig)}</span>
                            </Button>
                        </PopoverTrigger>
                        <PopoverContent align="start" side="top" collisionPadding={12} onOpenAutoFocus={(event) => event.preventDefault()}
                            className="thin-scrollbar max-h-[min(560px,var(--radix-popover-content-available-height,70dvh))] w-[min(336px,calc(100vw-24px))] overflow-y-auto overscroll-contain rounded-2xl p-3.5">
                            <ImageSettingsPanel config={panelConfig} onConfigChange={update} theme={theme} showTitle={false} className="w-full space-y-3" />
                        </PopoverContent>
                    </Popover>
                    <div className="ml-auto flex items-center gap-2">
                        <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => { if (!busy) onReject(); }}>拒绝</Button>
                        <Button
                            type="button"
                            size="sm"
                            disabled={disabled || !prompt}
                            aria-busy={disabled}
                            onClick={async () => {
                                if (busy) return;
                                setBusy(true);
                                try { await onConfirm(values); } finally { setBusy(false); }
                            }}
                        >
                            {disabled ? <LoaderCircle className="size-4 animate-spin" /> : null}
                            {item.status === "generating" ? "生成中…" : "确认生成"}
                        </Button>
                    </div>
                </div>
            </div>
        </section>
    );
}

export function CreateAgentImageSetCard({
    item,
    config,
    logs,
    actions,
    onConfirm,
    onReject,
    onRetrySetItem,
}: {
    item: ToolItem;
    config: AiConfig;
    logs: CreateLog[];
    actions: CreateEntryActions;
    onConfirm: (overrides: Partial<AiConfig>) => Promise<void>;
    onReject: () => void;
    onRetrySetItem: (itemIndex: number) => Promise<void>;
}) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const input = (item.input && typeof item.input === "object" ? item.input : {}) as Partial<ImageSetToolInput>;
    const title = typeof input.title === "string" && input.title.trim() ? input.title.trim() : "系列套图";
    const styleSpec = typeof input.styleSpec === "string" ? input.styleSpec.trim() : "";
    const anchorFirst = input.anchorFirst !== false;
    const rawItems = Array.isArray(input.items) ? input.items : [];
    const setItems: CreateAgentSetItem[] = item.setItems?.length
        ? item.setItems
        : rawItems.map((sub, index) => ({ index, title: sub.title, prompt: sub.prompt, ratio: sub.ratio, status: "pending" }));
    const total = setItems.length;
    const doneCount = setItems.filter((sub) => sub.status === "done").length;
    const generatingAny = item.status === "generating" || setItems.some((sub) => sub.status === "generating");
    const [values, setValues] = useState<Partial<AiConfig>>(() => imageOverridesFromInput(input, config, { forceCount: "1" }));
    const [specOpen, setSpecOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [batchSaving, setBatchSaving] = useState(false);
    const [batchDownloading, setBatchDownloading] = useState(false);
    const panelConfig = { ...config, ...values };
    const update = (key: keyof AiConfig, value: string) => setValues((current) => ({ ...current, [key]: value }));

    const logById = new Map<string, ImageLog>();
    for (const entry of logs) {
        if (entry.kind === "image") logById.set(entry.id, entry);
    }

    const completedEntries: Array<{ log: ImageLog; image: StoredOutputImage }> = [];
    for (const sub of setItems) {
        const subLog = sub.logId ? logById.get(sub.logId) : undefined;
        const img = subLog?.images[0];
        if (subLog && img) completedEntries.push({ log: subLog, image: img });
    }
    const allCompletedImages = completedEntries.map((entry) => entry.image);

    const statusBadge = (() => {
        if (item.status === "rejected") return statusMeta.rejected;
        if (item.status === "waiting") return statusMeta.waiting;
        if (generatingAny) return { ...statusMeta.generating, label: `生成中 ${doneCount}/${total}` };
        if (item.status === "running") return statusMeta.running;
        if (doneCount === total && total > 0) return { ...statusMeta.done, label: `已完成 ${doneCount}/${total}` };
        if (doneCount > 0) return { ...statusMeta.done, label: `完成 ${doneCount}/${total}` };
        return statusMeta.failed;
    })();
    const StatusIcon = statusBadge.icon;

    const handleSaveAll = async () => {
        if (!completedEntries.length || batchSaving) return;
        setBatchSaving(true);
        try {
            let savedCount = 0;
            for (const entry of completedEntries) {
                const saved = await saveGeneratedAsset({
                    kind: "image",
                    title: entry.log.title || title,
                    coverUrl: "",
                    source: "创作",
                    data: {
                        dataUrl: entry.image.dataUrl,
                        storageKey: entry.image.storageKey,
                        width: entry.image.width,
                        height: entry.image.height,
                        bytes: entry.image.bytes,
                        mimeType: entry.image.mimeType,
                    },
                    metadata: { source: "create-page", prompt: entry.log.prompt },
                });
                if (saved) savedCount += 1;
            }
            if (savedCount > 0) {
                toast.success(`已将 ${savedCount} 张套图加入我的资产`, workbenchMessageOptions.success);
            } else {
                toast.error("套图尚未保存到我的资产，请重试。", workbenchMessageOptions.error);
            }
        } catch {
            toast.error("套图尚未保存到我的资产，请重试。", workbenchMessageOptions.error);
        } finally {
            setBatchSaving(false);
        }
    };

    const handleDownloadAll = async () => {
        if (!allCompletedImages.length || batchDownloading) return;
        setBatchDownloading(true);
        try {
            for (const image of allCompletedImages) {
                await actions.onDownloadImage(image);
            }
        } finally {
            setBatchDownloading(false);
        }
    };

    const waitingConfirm = item.status === "waiting";
    const gridCols = total <= 2 ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3";

    return (
        <section className="not-prose w-full overflow-hidden rounded-2xl border border-border/80 bg-card shadow-xs">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-muted/30 px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                    <Layers className="size-4 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                    <span className="truncate text-sm font-semibold">{title}</span>
                    <span className="shrink-0 rounded-full bg-foreground/[0.06] px-2 py-0.5 text-[11px] text-muted-foreground">
                        {anchorFirst ? `首图锚定 · ${total} 张` : `系列套图 · ${total} 张`}
                    </span>
                </div>
                <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-5 ${statusBadge.className}`}>
                    <StatusIcon className={`size-3${statusBadge.spin ? " animate-spin" : ""}`} aria-hidden="true" />
                    {statusBadge.label}
                </span>
            </header>

            <div className="space-y-3 p-3.5">
                {styleSpec ? (
                    <div className="rounded-xl bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                        <button
                            type="button"
                            onClick={() => setSpecOpen((open) => !open)}
                            className="flex w-full cursor-pointer items-center justify-between gap-2 text-left font-medium text-foreground/80"
                        >
                            <span>系列视觉规范</span>
                            {specOpen ? <ChevronUp className="size-3.5 shrink-0" /> : <ChevronDown className="size-3.5 shrink-0" />}
                        </button>
                        <p className={cn("mt-1 whitespace-pre-wrap break-words", !specOpen && "line-clamp-2")}>{styleSpec}</p>
                    </div>
                ) : null}

                {item.references?.length ? (
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-muted-foreground">初始参考</span>
                        {item.references.map((reference) => (
                            <div key={reference.id} className="size-9 shrink-0 overflow-hidden rounded-lg border bg-muted" title={reference.name}>
                                {reference.storageKey
                                    ? <ImageThumbnail storageKey={reference.storageKey} alt={reference.name} className="size-full object-cover" />
                                    : reference.url || reference.dataUrl
                                        ? <img src={reference.url || reference.dataUrl} alt={reference.name} className="size-full object-cover" />
                                        : null}
                            </div>
                        ))}
                    </div>
                ) : null}

                {item.status === "rejected" ? (
                    <p className="text-xs text-muted-foreground">已拒绝这次套图生成。</p>
                ) : waitingConfirm ? (
                    <div className="space-y-3">
                        <ol className="space-y-1.5 rounded-xl border border-border/60 bg-background/50 p-3 text-xs">
                            {setItems.map((sub, idx) => (
                                <li key={sub.index} className="flex items-start gap-2">
                                    <span className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-foreground/[0.08] text-[10px] font-medium tabular-nums">
                                        {idx + 1}
                                    </span>
                                    <div className="min-w-0 flex-1">
                                        <span className="font-medium text-foreground">{sub.title}</span>
                                        {anchorFirst && idx === 0 ? (
                                            <span className="ml-1.5 rounded bg-sky-500/12 px-1 py-0.5 text-[10px] font-medium text-sky-600 dark:text-sky-400">锚点</span>
                                        ) : null}
                                        <p className="mt-0.5 line-clamp-1 text-muted-foreground">{sub.prompt}</p>
                                    </div>
                                </li>
                            ))}
                        </ol>
                        <div className="flex flex-wrap items-center gap-2">
                            <ModelPicker
                                config={config}
                                value={panelConfig.imageModel}
                                capability="image"
                                className="max-w-[220px]"
                                onChange={(model) => update("imageModel", model)}
                                onMissingConfig={() => openConfigDialog(true, "builtin:channels")}
                            />
                            <Popover>
                                <PopoverTrigger asChild>
                                    <Button type="button" variant="outline" className="h-8 min-w-0 rounded-full px-3 font-normal">
                                        <SlidersHorizontal data-icon="inline-start" />
                                        <span className="truncate">{imageSummary(panelConfig, true)}</span>
                                    </Button>
                                </PopoverTrigger>
                                <PopoverContent align="start" side="top" collisionPadding={12} onOpenAutoFocus={(event) => event.preventDefault()}
                                    className="thin-scrollbar max-h-[min(560px,var(--radix-popover-content-available-height,70dvh))] w-[min(336px,calc(100vw-24px))] overflow-y-auto overscroll-contain rounded-2xl p-3.5">
                                    <ImageSettingsPanel config={panelConfig} onConfigChange={update} theme={theme} showTitle={false} hideCountAndBackground className="w-full space-y-3" />
                                </PopoverContent>
                            </Popover>
                            <div className="ml-auto flex items-center gap-2">
                                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { if (!busy) onReject(); }}>拒绝</Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    disabled={busy}
                                    aria-busy={busy}
                                    onClick={async () => {
                                        if (busy) return;
                                        setBusy(true);
                                        try { await onConfirm(values); } finally { setBusy(false); }
                                    }}
                                >
                                    {busy ? <LoaderCircle className="size-4 animate-spin" /> : null}
                                    {`确认生成套图 (${total} 张)`}
                                </Button>
                            </div>
                        </div>
                    </div>
                ) : (
                    <>
                        <div className={cn("grid gap-2.5", gridCols)}>
                            {setItems.map((sub, idx) => {
                                const subLog = sub.logId ? logById.get(sub.logId) : undefined;
                                const image = subLog?.images[0];
                                const aspectRatio = image?.width && image?.height
                                    ? `${image.width} / ${image.height}`
                                    : cssRatio(sub.ratio || input.ratio, panelConfig.size);
                                const isAnchor = anchorFirst && idx === 0;
                                return (
                                    <SetSlotTile
                                        key={sub.index}
                                        sub={sub}
                                        subLog={subLog}
                                        image={image}
                                        allImages={allCompletedImages}
                                        aspectRatio={aspectRatio}
                                        isAnchor={isAnchor}
                                        actions={actions}
                                        onRetry={() => void onRetrySetItem(sub.index)}
                                    />
                                );
                            })}
                        </div>

                        {allCompletedImages.length > 0 && !generatingAny ? (
                            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/60 pt-2.5">
                                <Button type="button" variant="ghost" size="sm" className="h-7 rounded-lg text-xs" disabled={batchSaving} onClick={() => void handleSaveAll()}>
                                    {batchSaving ? <LoaderCircle className="size-3.5 animate-spin" /> : <FolderPlus className="size-3.5" />}
                                    整套存入资产
                                </Button>
                                <Button type="button" variant="ghost" size="sm" className="h-7 rounded-lg text-xs" disabled={batchDownloading} onClick={() => void handleDownloadAll()}>
                                    {batchDownloading ? <LoaderCircle className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
                                    整套下载
                                </Button>
                            </div>
                        ) : null}
                    </>
                )}
            </div>
        </section>
    );
}

function SetSlotTile({
    sub,
    subLog,
    image,
    allImages,
    aspectRatio,
    isAnchor,
    actions,
    onRetry,
}: {
    sub: CreateAgentSetItem;
    subLog?: ImageLog;
    image?: StoredOutputImage;
    allImages: StoredOutputImage[];
    aspectRatio: string;
    isAnchor: boolean;
    actions: CreateEntryActions;
    onRetry: () => void;
}) {
    const [saving, setSaving] = useState(false);
    const [referencing, setReferencing] = useState(false);
    const storageKey = image?.storageKey || sub.storageKey;

    return (
        <div className="group flex flex-col overflow-hidden rounded-xl border border-border/60 bg-muted/30">
            <div className="relative w-full overflow-hidden bg-muted/60" style={{ aspectRatio }}>
                {image && subLog ? (
                    <>
                        <button
                            type="button"
                            className="block size-full cursor-zoom-in"
                            aria-label={`查看 ${sub.title}`}
                            onClick={() => actions.onPreviewImage(image, allImages, subLog)}
                        >
                            {storageKey
                                ? <ImageThumbnail storageKey={storageKey} alt={sub.title} className="size-full object-cover transition duration-300 group-hover:scale-[1.03]" />
                                : image.dataUrl
                                    ? <img src={image.dataUrl} alt={sub.title} className="size-full object-cover transition duration-300 group-hover:scale-[1.03]" />
                                    : null}
                        </button>
                        <div className="pointer-events-none absolute right-1.5 top-1.5 flex items-center gap-0.5 rounded-lg bg-black/60 p-0.5 opacity-100 backdrop-blur-md transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
                            <TileIconBtn label="下载" icon={<Download className="size-3" />} onClick={() => void actions.onDownloadImage(image)} />
                            <TileIconBtn
                                label="收藏到资产"
                                busy={saving}
                                icon={<FolderPlus className="size-3" />}
                                onClick={async () => {
                                    setSaving(true);
                                    try { await actions.onSaveImage(subLog, image); } finally { setSaving(false); }
                                }}
                            />
                            <TileIconBtn
                                label="用作参考图"
                                busy={referencing}
                                icon={<ImagePlus className="size-3" />}
                                onClick={async () => {
                                    setReferencing(true);
                                    try { await actions.onAddReference(image); } finally { setReferencing(false); }
                                }}
                            />
                        </div>
                    </>
                ) : sub.status === "generating" ? (
                    <div className="relative flex size-full flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-[#cfd9ea] via-[#e8d8d5] to-[#c7dfe4] text-foreground/75 dark:from-[#1b2238] dark:via-[#3b3345] dark:to-[#1d3c47]">
                        <LoaderCircle className="size-5 animate-spin" />
                        <span className="text-[11px] font-medium">{isAnchor ? "生成首图锚点…" : "生成中…"}</span>
                    </div>
                ) : sub.status === "pending" ? (
                    <div className="flex size-full flex-col items-center justify-center gap-1.5 text-muted-foreground/80">
                        <Clock3 className="size-4 opacity-70" />
                        <span className="text-[11px]">排队中</span>
                    </div>
                ) : sub.status === "cancelled" ? (
                    <div className="flex size-full flex-col items-center justify-center gap-1.5 px-3 text-center text-muted-foreground">
                        <span className="text-[11px] leading-4">等待首图完成后生成</span>
                    </div>
                ) : (
                    <div className="flex size-full flex-col items-center justify-center gap-2 bg-destructive/[0.06] px-3 text-center text-destructive">
                        <XCircle className="size-4 shrink-0" />
                        <p className="line-clamp-2 text-[11px] leading-4">{sub.error || "生成失败"}</p>
                        <Button type="button" size="xs" variant="outline" className="h-6 border-destructive/30 px-2 text-[11px]" onClick={onRetry}>
                            <RotateCcw className="size-3" />
                            {isAnchor ? "重试套图" : "重试此张"}
                        </Button>
                    </div>
                )}

                {isAnchor ? (
                    <span className="pointer-events-none absolute left-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-xs">
                        <Anchor className="size-2.5" />
                        锚点
                    </span>
                ) : null}
            </div>
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 text-[11.5px]">
                <span className="shrink-0 tabular-nums text-muted-foreground">{sub.index + 1}</span>
                <span className="min-w-0 flex-1 truncate font-medium text-foreground/90" title={sub.prompt}>{sub.title}</span>
            </div>
        </div>
    );
}

function TileIconBtn({ label, icon, busy, onClick }: { label: string; icon: ReactNode; busy?: boolean; onClick: () => void }) {
    return (
        <button
            type="button"
            aria-label={label}
            title={label}
            aria-busy={busy}
            onClick={(event) => {
                event.stopPropagation();
                onClick();
            }}
            className="pointer-events-auto grid size-6 cursor-pointer place-items-center rounded text-white/90 transition hover:bg-white/15 hover:text-white"
        >
            {busy ? <LoaderCircle className="size-3 animate-spin" /> : icon}
        </button>
    );
}
