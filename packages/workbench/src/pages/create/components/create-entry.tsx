import { AlertCircle, Check, Copy, Download, FolderPlus, ImagePlus, LoaderCircle, Quote, RotateCcw } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import type { StoredOutputAudio, StoredOutputImage, StoredOutputVideo } from "@infinite-canvas/shared/sync-records";
import { ImageThumbnail } from "@workbench/components/image-thumbnail";
import { MediaPlayer } from "@workbench/components/media-player";
import { audioFormatLabel, audioSpeedLabel, audioVoiceLabel } from "@workbench/lib/audio-generation";
import { formatBytes, formatDuration } from "@workbench/lib/image-utils";
import { inferMediaRatio, parseAspectRatio, parsePixelSize } from "@workbench/lib/media-size";
import { hasUnverifiedVideoTask } from "@workbench/services/generation-records";
import { imageQualityLabel, imageSizeLabel } from "@workbench/components/image-settings-panel";
import { videoResolutionLabel, videoSecondsLabel, videoSizeLabel } from "@workbench/components/video-settings-panel";
import { Shimmer } from "@workbench/components/ai-elements/shimmer";
import { readImageBlob } from "@workbench/services/image-storage";
import { modelOptionName } from "@workbench/stores/use-config-store";
import type { ReferenceImage } from "@workbench/types/image";
import type { AudioLog, CreateLog, ImageLog, VideoLog } from "@workbench/services/create/logs";

export type CreateEntryActions = {
    signal: AbortSignal;
    onPreviewImage: (image: StoredOutputImage, images?: StoredOutputImage[], log?: ImageLog) => void;
    onPreviewReference: (reference: ReferenceImage, references?: ReferenceImage[]) => void;
    onAddReference: (image: StoredOutputImage) => Promise<void>;
    onSaveImage: (log: ImageLog, image: StoredOutputImage) => Promise<void>;
    onDownloadImage: (image: StoredOutputImage) => Promise<void>;
    onSaveVideo: (log: VideoLog, video: StoredOutputVideo) => Promise<void>;
    onDownloadVideo: (video: StoredOutputVideo) => Promise<void>;
    onDownloadAudio: (audio: StoredOutputAudio) => Promise<void>;
    onReuse: (log: CreateLog) => void;
    onRegenerate: (log: CreateLog) => void;
    onWaitVideo: (log: VideoLog) => void;
    onCopyPrompt?: (prompt: string) => void;
};

function toTimestampMs(value: number | string | undefined): number {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string") {
        const asNum = Number(value);
        if (Number.isFinite(asNum) && asNum > 0) return asNum;
        const parsed = Date.parse(value);
        if (!Number.isNaN(parsed)) return parsed;
    }
    return Date.now();
}

function useElapsedSeconds(startedAt: number | string | undefined, active: boolean) {
    const [elapsed, setElapsed] = useState(() => {
        if (!active) return 0;
        return Math.max(0, (Date.now() - toTimestampMs(startedAt)) / 1000);
    });

    useEffect(() => {
        if (!active) return;
        const base = toTimestampMs(startedAt);
        const tick = () => setElapsed(Math.max(0, (Date.now() - base) / 1000));
        tick();
        const timer = window.setInterval(tick, 250);
        return () => window.clearInterval(timer);
    }, [active, startedAt]);

    return elapsed;
}

export function CreateEntry({ log, actions, hidePrompt = false }: { log: CreateLog; actions: CreateEntryActions; hidePrompt?: boolean }) {
    const [expanded, setExpanded] = useState(false);
    const [copied, setCopied] = useState(false);
    const summaryItems = entrySummary(log);
    const isPending = log.status === "pending";
    const elapsedSec = useElapsedSeconds(log.createdAt, isPending);

    const stageLabel = log.kind === "video"
        ? "视频任务已提交，正在云端渲染画面"
        : log.kind === "audio"
            ? "正在合成自然人声与韵律"
            : elapsedSec < 2.2
                ? "已进入生成队列，正在解析构图与意图"
                : elapsedSec < 9
                    ? "成功进入生成阶段"
                    : elapsedSec < 20
                        ? "正在铺陈光影与材质细节"
                        : "正在精修边缘与高清成图";

    return (
        <article className="space-y-3">
            {!hidePrompt && (
                <div className="flex items-end gap-3">
                    {log.references.length > 0 && (
                        <div className="relative flex shrink-0 items-center pb-0.5 pl-1">
                            <button
                                type="button"
                                title={`查看参考图（共 ${log.references.length} 张）`}
                                aria-label={`查看参考图 ${log.references[0].name}`}
                                onClick={() => actions.onPreviewReference(log.references[0], log.references)}
                                className="group/entryref relative h-11 w-9 -rotate-6 cursor-zoom-in overflow-hidden rounded-md border-[1.5px] border-white/85 bg-muted shadow-[0_6px_14px_rgba(0,0,0,0.2)] transition duration-200 hover:rotate-0 dark:border-white/25"
                            >
                                {log.references[0].storageKey
                                    ? <ImageThumbnail storageKey={log.references[0].storageKey} alt={log.references[0].name} className="size-full object-cover" />
                                    : log.references[0].url || log.references[0].dataUrl
                                        ? <img src={log.references[0].url || log.references[0].dataUrl} alt={log.references[0].name} className="size-full object-cover" />
                                        : null}
                            </button>
                            <span className="pointer-events-none absolute -bottom-0.5 -left-0.5 grid size-4 place-items-center rounded-full bg-stone-800 text-white shadow-xs ring-1 ring-white/20">
                                <Quote className="size-2.5" />
                            </span>
                            {log.references.length > 1 && (
                                <span className="pointer-events-none absolute -right-1.5 -top-1.5 rounded-full bg-stone-900/90 px-1 py-0.5 text-[9.5px] font-semibold leading-none tabular-nums text-white ring-1 ring-white/25">
                                    {log.references.length}
                                </span>
                            )}
                        </div>
                    )}
                    <div className="min-w-0 flex-1">
                        <p
                            onClick={() => setExpanded((value) => !value)}
                            className={cn(
                                "cursor-pointer whitespace-pre-wrap break-words text-[14px] leading-relaxed text-foreground/95",
                                !expanded && "line-clamp-3",
                            )}
                        >
                            <span className="font-medium">{log.prompt}</span>
                            {summaryItems.length > 0 && (
                                <span className="ml-2.5 inline-flex flex-wrap items-center gap-1.5 align-baseline text-xs font-normal text-muted-foreground">
                                    {summaryItems.map((item, idx) => (
                                        <span key={`${item}-${idx}`} className="inline-flex items-center gap-1.5">
                                            {idx > 0 && <span className="opacity-35">|</span>}
                                            <span>{item}</span>
                                        </span>
                                    ))}
                                </span>
                            )}
                        </p>
                    </div>
                </div>
            )}

            <CreateEntryResults log={log} actions={actions} elapsedSec={elapsedSec} />

            {/* 运行态显示即梦同款「队列标签 + 阶段进度」，完成态切换为操作按钮栏 */}
            {isPending ? (
                <div className="flex items-center gap-2 pt-0.5 text-xs text-muted-foreground">
                    <span className="rounded bg-foreground/[0.07] px-1.5 py-0.5 text-[11px] font-medium text-foreground/75">
                        实时生成
                    </span>
                    <Shimmer className="text-xs">{stageLabel}</Shimmer>
                    {elapsedSec >= 1 && (
                        <span className="ml-auto text-[11px] tabular-nums text-muted-foreground/70">
                            {`${Math.floor(elapsedSec)}s`}
                        </span>
                    )}
                </div>
            ) : (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <button
                        type="button"
                        onClick={() => actions.onRegenerate(log)}
                        className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg bg-foreground/[0.05] px-2.5 text-xs font-medium text-foreground/85 transition hover:bg-foreground/[0.09] hover:text-foreground"
                    >
                        <RotateCcw className="size-3.5" />
                        重新生成
                    </button>
                    <button
                        type="button"
                        title="引用提示词与参考图到输入框"
                        aria-label="复用提示词"
                        onClick={() => actions.onReuse(log)}
                        className="grid size-7 cursor-pointer place-items-center rounded-lg bg-foreground/[0.05] text-muted-foreground transition hover:bg-foreground/[0.09] hover:text-foreground"
                    >
                        <Quote className="size-3.5" />
                    </button>
                    {actions.onCopyPrompt && (
                        <button
                            type="button"
                            title="复制提示词"
                            aria-label="复制提示词"
                            onClick={() => {
                                actions.onCopyPrompt?.(log.prompt);
                                setCopied(true);
                                window.setTimeout(() => setCopied(false), 1500);
                            }}
                            className="grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-foreground/[0.06] hover:text-foreground"
                        >
                            {copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                        </button>
                    )}
                    {log.durationMs > 0 && (
                        <span className="ml-1 text-[11px] tabular-nums text-muted-foreground/70">
                            {`耗时 ${formatDuration(log.durationMs)}`}
                        </span>
                    )}
                </div>
            )}
        </article>
    );
}

export function CreateEntryResults({ log, actions, elapsedSec = 0 }: { log: CreateLog; actions: CreateEntryActions; elapsedSec?: number }) {
    return log.kind === "image"
        ? <ImageResults log={log} actions={actions} elapsedSec={elapsedSec} />
        : log.kind === "video"
            ? <VideoResults log={log} actions={actions} elapsedSec={elapsedSec} />
            : <AudioResults log={log} actions={actions} elapsedSec={elapsedSec} />;
}

/** 读取用户设置的比例（支持 16:9、自定义 1920x1080，以及 auto 时自动探测首张参考图比例）。 */
function useResolvedLogRatio(log: ImageLog) {
    const rawSize = log.config?.size || log.size || "1:1";
    const [autoRatio, setAutoRatio] = useState<{ width: number; height: number } | null>(null);
    const firstRef = log.references[0];

    useEffect(() => {
        if (rawSize && rawSize !== "auto") {
            setAutoRatio(null);
            return;
        }
        if (!firstRef) {
            setAutoRatio(null);
            return;
        }
        let cancelled = false;
        let objectUrl = "";
        const measure = (src: string) => {
            const img = new Image();
            img.onload = () => {
                if (!cancelled && img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setAutoRatio({ width: img.naturalWidth, height: img.naturalHeight });
                }
            };
            img.src = src;
        };
        if (firstRef.storageKey) {
            void readImageBlob(firstRef.storageKey, firstRef.dataUrl).then((blob) => {
                if (cancelled) return;
                objectUrl = URL.createObjectURL(blob);
                measure(objectUrl);
            }).catch(() => undefined);
        } else if (firstRef.dataUrl || (firstRef.url && !firstRef.url.startsWith("blob:"))) {
            measure(firstRef.dataUrl || firstRef.url || "");
        }
        return () => {
            cancelled = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [firstRef, rawSize]);

    const firstImg = log.images[0];
    if (firstImg?.width && firstImg?.height) {
        return { width: firstImg.width, height: firstImg.height, css: `${firstImg.width} / ${firstImg.height}` };
    }
    const pixels = parsePixelSize(rawSize);
    if (pixels && pixels.width > 0 && pixels.height > 0) {
        return { width: pixels.width, height: pixels.height, css: `${pixels.width} / ${pixels.height}` };
    }
    const parsed = parseAspectRatio(inferMediaRatio(rawSize));
    if (parsed && parsed.width > 0 && parsed.height > 0) {
        return { width: parsed.width, height: parsed.height, css: `${parsed.width} / ${parsed.height}` };
    }
    if (autoRatio) {
        return { width: autoRatio.width, height: autoRatio.height, css: `${autoRatio.width} / ${autoRatio.height}` };
    }
    return { width: 1, height: 1, css: "1 / 1" };
}

function ImageResults({ log, actions, elapsedSec }: { log: ImageLog; actions: CreateEntryActions; elapsedSec: number }) {
    const count = log.slots.length;
    const ratio = useResolvedLogRatio(log);
    const numericRatio = ratio.width / Math.max(1, ratio.height);
    const isLandscape = numericRatio > 1.18;
    const isPortrait = numericRatio < 0.85;

    // 首个仍在生成的槽位显示左上角实时百分比胶囊（与即梦一致）
    const firstPendingIndex = log.slots.findIndex((slot) => !slot.error && !log.images.some((item) => item.id === slot.id));
    const progressPercent = Math.min(96, Math.max(1, Math.round(96 * (1 - Math.exp(-elapsedSec / 13)))));

    return (
        <div className="@container">
            <div
                className={cn(
                    "grid gap-[3px] overflow-hidden rounded-xl",
                    count >= 4
                        ? "max-w-[920px] grid-cols-2 sm:grid-cols-4"
                        : count === 3
                            ? "max-w-[780px] grid-cols-2 sm:grid-cols-3"
                            : count === 2
                                ? isPortrait ? "max-w-[460px] grid-cols-2" : "max-w-[640px] grid-cols-2"
                                : isLandscape
                                    ? "max-w-[460px] grid-cols-1"
                                    : isPortrait
                                        ? "max-w-[248px] grid-cols-1"
                                        : "max-w-[310px] grid-cols-1",
                )}
            >
                {log.slots.map((slot, index) => {
                    const image = log.images.find((item) => item.id === slot.id);
                    const slotRatio = image?.width && image?.height ? `${image.width} / ${image.height}` : ratio.css;
                    if (image) {
                        return (
                            <ImageResult
                                key={slot.id}
                                log={log}
                                image={image}
                                index={index}
                                aspectRatio={slotRatio}
                                actions={actions}
                            />
                        );
                    }
                    if (slot.error) return <ResultMessage key={slot.id} tone="error" aspectRatio={ratio.css} text={slot.error} />;
                    if (log.status === "interrupted") return <ResultMessage key={slot.id} tone="error" aspectRatio={ratio.css} text="页面已重新打开，无法确认这张图片的结果。" />;
                    return (
                        <PendingAuroraSlot
                            key={slot.id}
                            aspectRatio={ratio.css}
                            slotIndex={index}
                            percent={index === firstPendingIndex ? progressPercent : undefined}
                        />
                    );
                })}
            </div>
        </div>
    );
}

/** 即梦同款全景流光极光生成槽位：按真实比例渲染，多槽位相位错开形成连贯流动光晕，左上角显示进度百分比。 */
function PendingAuroraSlot({ aspectRatio, slotIndex = 0, percent }: { aspectRatio: string; slotIndex?: number; percent?: number }) {
    const delay = -slotIndex * 1.35;
    return (
        <div
            style={{ aspectRatio }}
            className="relative w-full overflow-hidden bg-[#dfe4ee] dark:bg-[#191d2b]"
        >
            {/* 浅色 / 深色自适应极光底色 */}
            <div className="absolute inset-0 bg-gradient-to-br from-[#cfd9ea] via-[#e8d8d5] to-[#c7dfe4] dark:from-[#1b2238] dark:via-[#3b3345] dark:to-[#1d3c47]" />

            {/* 流动暖色弥散光团 */}
            <motion.div
                aria-hidden
                initial={{ x: "-22%", y: "-18%", scale: 1.05 }}
                animate={{
                    x: ["-22%", "28%", "-10%", "-22%"],
                    y: ["-18%", "16%", "26%", "-18%"],
                    scale: [1.05, 1.28, 1.12, 1.05],
                }}
                transition={{ duration: 7.2, repeat: Infinity, ease: "easeInOut", delay }}
                className="pointer-events-none absolute -inset-1/4 rounded-full bg-[radial-gradient(circle,rgba(244,179,147,0.68)_0%,rgba(244,179,147,0)_65%)] blur-xl dark:bg-[radial-gradient(circle,rgba(218,162,144,0.48)_0%,rgba(218,162,144,0)_65%)]"
            />

            {/* 流动青蓝冷色弥散光团 */}
            <motion.div
                aria-hidden
                initial={{ x: "24%", y: "22%", scale: 1.15 }}
                animate={{
                    x: ["24%", "-24%", "14%", "24%"],
                    y: ["22%", "-16%", "-24%", "22%"],
                    scale: [1.15, 0.95, 1.24, 1.15],
                }}
                transition={{ duration: 8.4, repeat: Infinity, ease: "easeInOut", delay: delay - 1.8 }}
                className="pointer-events-none absolute -inset-1/4 rounded-full bg-[radial-gradient(circle,rgba(110,178,204,0.65)_0%,rgba(110,178,204,0)_65%)] blur-xl dark:bg-[radial-gradient(circle,rgba(68,148,176,0.52)_0%,rgba(68,148,176,0)_65%)]"
            />

            {/* 丝绸斜向扫光层 */}
            <motion.div
                aria-hidden
                initial={{ x: "-120%" }}
                animate={{ x: ["-120%", "140%"] }}
                transition={{ duration: 2.8, repeat: Infinity, ease: [0.4, 0, 0.2, 1], delay: slotIndex * 0.22 }}
                className="pointer-events-none absolute inset-y-0 w-3/4 -skew-x-12 bg-gradient-to-r from-transparent via-white/30 to-transparent dark:via-white/12"
            />

            {/* 细腻颗粒质感柔化层 */}
            <div className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-black/[0.05] dark:ring-white/[0.07]" />

            {/* 左上角即梦同款百分比毛玻璃角标 */}
            {percent !== undefined && (
                <span className="pointer-events-none absolute left-2.5 top-2.5 z-10 rounded-md bg-black/28 px-2 py-0.5 text-[11.5px] font-medium tabular-nums text-white backdrop-blur-md ring-1 ring-white/15 dark:bg-white/12">
                    {`${percent}%`}
                </span>
            )}
        </div>
    );
}

function ImageResult({ log, image, index, aspectRatio, actions }: { log: ImageLog; image: StoredOutputImage; index: number; aspectRatio: string; actions: CreateEntryActions }) {
    const [saving, setSaving] = useState(false);
    const [referencing, setReferencing] = useState(false);
    return (
        <motion.div
            initial={{ opacity: 0.35, scale: 0.99 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.35, ease: "easeOut" }}
            className="group relative w-full overflow-hidden bg-muted/60"
            style={{ aspectRatio }}
        >
            <button
                type="button"
                className="block size-full cursor-zoom-in"
                aria-label={`查看生成结果 ${index + 1}`}
                onClick={() => actions.onPreviewImage(image, log.images, log)}
            >
                {image.storageKey
                    ? <ImageThumbnail storageKey={image.storageKey} alt={`生成结果 ${index + 1}`} className="size-full object-cover transition duration-300 group-hover:scale-[1.02]" />
                    : <img src={image.dataUrl} alt={`生成结果 ${index + 1}`} referrerPolicy="no-referrer" className="size-full object-cover transition duration-300 group-hover:scale-[1.02]" />}
            </button>

            <div className="pointer-events-none absolute right-2 top-2 flex items-center gap-0.5 rounded-lg bg-black/60 p-1 opacity-100 backdrop-blur-md transition-opacity duration-150 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
                <HoverIconBtn
                    label="下载图片"
                    icon={<Download className="size-3.5" />}
                    onClick={() => void actions.onDownloadImage(image)}
                />
                <HoverIconBtn
                    label="收藏到我的资产"
                    busy={saving}
                    icon={<FolderPlus className="size-3.5" />}
                    onClick={async () => {
                        setSaving(true);
                        try { await actions.onSaveImage(log, image); } finally { setSaving(false); }
                    }}
                />
            </div>

            <div className="pointer-events-none absolute bottom-2 left-2 flex items-center gap-0.5 rounded-lg bg-black/60 p-1 opacity-100 backdrop-blur-md transition-opacity duration-150 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
                <HoverIconBtn
                    label="用作参考图"
                    busy={referencing}
                    icon={<ImagePlus className="size-3.5" />}
                    onClick={async () => {
                        setReferencing(true);
                        try { await actions.onAddReference(image); } finally { setReferencing(false); }
                    }}
                />
            </div>
        </motion.div>
    );
}

function HoverIconBtn({ label, icon, busy, onClick }: { label: string; icon: ReactNode; busy?: boolean; onClick: () => void }) {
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
            className="pointer-events-auto grid size-7 cursor-pointer place-items-center rounded-md text-white/90 transition hover:bg-white/15 hover:text-white"
        >
            {busy ? <LoaderCircle className="size-3.5 animate-spin" /> : icon}
        </button>
    );
}

function VideoResults({ log, actions, elapsedSec }: { log: VideoLog; actions: CreateEntryActions; elapsedSec: number }) {
    const rawSize = log.config?.size || log.size || "16:9";
    const parsed = parsePixelSize(rawSize) ?? parseAspectRatio(inferMediaRatio(rawSize, "16:9")) ?? { width: 16, height: 9 };
    const ratioCss = `${parsed.width} / ${parsed.height}`;
    const percent = Math.min(95, Math.max(1, Math.round(95 * (1 - Math.exp(-elapsedSec / 35)))));

    if (log.video) return <VideoResult log={log} video={log.video} actions={actions} />;
    if (hasUnverifiedVideoTask(log)) return <div className="max-w-[480px] rounded-xl border p-4 text-sm text-muted-foreground">无法核实这项视频任务的原连接。请到提交时的渠道查看任务结果。</div>;
    if (log.status === "pending" && !log.error) return <div className="max-w-[480px] overflow-hidden rounded-xl"><PendingAuroraSlot aspectRatio={ratioCss} percent={percent} /></div>;
    if (log.status === "pending") return <div className="max-w-[480px]"><div className="grid aspect-video place-items-center rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">{log.error || "等待查询结果"}<Button className="mt-3" variant="outline" size="xs" onClick={() => actions.onWaitVideo(log)}>查询原任务</Button></div></div>;
    return <div className="max-w-[480px]"><ResultMessage tone="error" text={log.status === "interrupted" ? "页面已重新打开，无法确认这次生成的结果。" : log.error || "生成失败"} /></div>;
}

function VideoResult({ log, video, actions }: { log: VideoLog; video: StoredOutputVideo; actions: CreateEntryActions }) {
    const [saving, setSaving] = useState(false);
    return (
        <div className="max-w-[480px] overflow-hidden rounded-xl border bg-background">
            <MediaPlayer source={{ kind: "video", storageKey: video.storageKey, url: video.url, signal: actions.signal }} className="aspect-video w-full bg-black object-contain" />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2.5">
                <p className="min-w-0 truncate text-[11px] tabular-nums text-muted-foreground">{`${video.width} × ${video.height} · ${formatBytes(video.bytes)} · ${formatDuration(video.durationMs)}`}</p>
                <div className="flex shrink-0 gap-1">
                    <ResultButton label="加入资产" busy={saving} icon={<FolderPlus className="size-3.5" />} onClick={async () => {
                        setSaving(true);
                        try { await actions.onSaveVideo(log, video); } finally { setSaving(false); }
                    }} />
                    <ResultButton label="下载" icon={<Download className="size-3.5" />} onClick={() => void actions.onDownloadVideo(video)} />
                </div>
            </div>
        </div>
    );
}

function AudioResults({ log, actions, elapsedSec }: { log: AudioLog; actions: CreateEntryActions; elapsedSec: number }) {
    const percent = Math.min(95, Math.max(1, Math.round(95 * (1 - Math.exp(-elapsedSec / 10)))));
    if (log.audio) return <AudioResult log={log} audio={log.audio} actions={actions} />;
    if (log.status === "pending" && !log.error) {
        return (
            <div className="max-w-[420px] overflow-hidden rounded-xl">
                <PendingAuroraSlot aspectRatio="4 / 1" percent={percent} />
            </div>
        );
    }
    return <div className="max-w-[480px]"><ResultMessage tone="error" text={log.status === "interrupted" ? "页面已重新打开，这次音频结果无法确认。" : log.error || "生成失败"} /></div>;
}

function AudioResult({ log, audio, actions }: { log: AudioLog; audio: StoredOutputAudio; actions: CreateEntryActions }) {
    return (
        <div className="max-w-[480px] overflow-hidden rounded-xl border bg-background">
            <div className="p-3">
                <MediaPlayer source={{ kind: "audio", storageKey: audio.storageKey, url: audio.url, signal: actions.signal }} className="w-full" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2.5">
                <p className="min-w-0 truncate text-[11px] tabular-nums text-muted-foreground">{`${formatBytes(audio.bytes)} · ${audioFormatLabel(log.config.audioFormat)} · ${audioVoiceLabel(log.config.audioVoice)}`}</p>
                <div className="flex shrink-0 gap-1">
                    <ResultButton label="下载" icon={<Download className="size-3.5" />} onClick={() => void actions.onDownloadAudio(audio)} />
                </div>
            </div>
        </div>
    );
}

function ResultButton({ label, icon, busy, onClick }: { label: string; icon: ReactNode; busy?: boolean; onClick: () => void }) {
    return <Button variant="outline" size="xs" className="min-w-0 text-[11px]" aria-busy={busy} onClick={onClick}>{busy ? <LoaderCircle className="size-3.5 animate-spin" /> : icon}<span className="truncate">{label}</span></Button>;
}

function ResultMessage({ tone, text, aspectRatio }: { tone: "error" | "muted"; text: string; aspectRatio?: string }) {
    return (
        <div
            style={aspectRatio ? { aspectRatio } : undefined}
            className={cn(
                "flex flex-col items-center justify-center gap-2 bg-muted/40 p-4 text-center text-xs leading-relaxed",
                !aspectRatio && "min-h-24 rounded-xl border",
                tone === "error" ? "bg-destructive/[0.06] text-destructive" : "text-muted-foreground",
            )}
        >
            {tone === "error" ? <AlertCircle className="size-5 shrink-0 opacity-80" /> : null}
            <p className="line-clamp-5 break-words">{text}</p>
        </div>
    );
}

function entrySummary(log: CreateLog) {
    if (log.kind === "audio") return [
        modelOptionName(log.config.audioModel || log.model),
        audioVoiceLabel(log.config.audioVoice),
        audioFormatLabel(log.config.audioFormat),
        audioSpeedLabel(log.config.audioSpeed),
    ].filter(Boolean);
    if (log.kind === "image") return [
        modelOptionName(log.config.imageModel || log.model),
        imageSizeLabel(log.config.size),
        imageQualityLabel(log.config.quality) === "自动" ? "" : imageQualityLabel(log.config.quality),
    ].filter(Boolean);
    return [
        modelOptionName(log.config.videoModel || log.model),
        videoResolutionLabel(log.config.vquality),
        videoSizeLabel(log.config.size),
        videoSecondsLabel(log.config.videoSeconds),
        log.config.videoGenerateAudio === "true" ? "有声" : "",
    ].filter(Boolean);
}
