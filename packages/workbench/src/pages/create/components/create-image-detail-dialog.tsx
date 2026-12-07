import { Check, ChevronLeft, ChevronRight, Copy, Download, FolderPlus, ImagePlus, LoaderCircle, Maximize2, PencilLine, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Dialog } from "radix-ui";
import type { StoredOutputImage } from "@infinite-canvas/shared/sync-records";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";

import { ImageThumbnail } from "@workbench/components/image-thumbnail";
import { ImagePreview } from "@workbench/components/ui/image-preview-group";
import { imageQualityLabel, imageSizeLabel } from "@workbench/components/image-settings-panel";
import { formatBytes, formatDuration } from "@workbench/lib/image-utils";
import { getImagePreviewRevision, loadImagePreview, previewUrlFor, readImageBlob, subscribeImagePreviews } from "@workbench/services/image-storage";
import { modelOptionName } from "@workbench/stores/use-config-store";
import type { ImageLog } from "@workbench/services/create/logs";

export type DetailSlide = {
    log: ImageLog;
    image: StoredOutputImage;
};

type CreateImageDetailDialogProps = {
    slides: DetailSlide[];
    currentIndex: number;
    open: boolean;
    signal?: AbortSignal;
    onIndexChange: (index: number) => void;
    onOpenChange: (open: boolean) => void;
    onSaveAsset: (log: ImageLog, image: StoredOutputImage) => Promise<void>;
    onDownload: (image: StoredOutputImage) => Promise<void>;
    onUseAsReference: (image: StoredOutputImage) => Promise<void>;
    onEditPrompt: (log: ImageLog) => void;
    onRegenerate: (log: ImageLog) => void;
    onCopyPrompt: (prompt: string) => void;
};

export function CreateImageDetailDialog({
    slides,
    currentIndex,
    open,
    signal,
    onIndexChange,
    onOpenChange,
    onSaveAsset,
    onDownload,
    onUseAsReference,
    onEditPrompt,
    onRegenerate,
    onCopyPrompt,
}: CreateImageDetailDialogProps) {
    const [saving, setSaving] = useState(false);
    const [referencing, setReferencing] = useState(false);
    const [copied, setCopied] = useState(false);
    const [zoomSrc, setZoomSrc] = useState<string | null>(null);
    const dialogContentRef = useRef<HTMLDivElement>(null);

    const safeIndex = Math.min(Math.max(0, currentIndex), Math.max(0, slides.length - 1));
    const current = slides[safeIndex];

    useEffect(() => {
        setCopied(false);
        setZoomSrc(null);
    }, [safeIndex, open]);

    useEffect(() => {
        if (!open || zoomSrc || slides.length <= 1) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                event.preventDefault();
                onIndexChange((safeIndex - 1 + slides.length) % slides.length);
            } else if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                event.preventDefault();
                onIndexChange((safeIndex + 1) % slides.length);
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [open, onIndexChange, safeIndex, slides.length, zoomSrc]);

    if (!current) return null;
    const { log, image } = current;
    const modelName = modelOptionName(log.config.imageModel || log.model) || "默认模型";
    const sizeText = imageSizeLabel(log.config.size);
    const qualityText = imageQualityLabel(log.config.quality);

    return (
        <Dialog.Root open={open} onOpenChange={onOpenChange}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-[1050] bg-black/65 backdrop-blur-sm" />
                <Dialog.Content
                    ref={dialogContentRef}
                    aria-describedby={undefined}
                    onEscapeKeyDown={(event) => {
                        if (zoomSrc) event.preventDefault();
                    }}
                    onPointerDownOutside={(event) => {
                        if (zoomSrc) event.preventDefault();
                    }}
                    className="fixed inset-0 z-[1050] m-auto flex h-fit max-h-[92vh] w-[calc(100vw-20px)] flex-col overflow-hidden rounded-2xl border border-border/70 bg-background text-foreground shadow-2xl outline-none lg:h-[min(90vh,920px)] lg:max-h-none lg:w-fit lg:max-w-[min(95vw,1360px)] lg:flex-row"
                >
                    <Dialog.Title className="sr-only">生成图片详情</Dialog.Title>

                    {/* 左侧大图舞台（按真实宽高比完整展示，点击进入全屏滚轮缩放预览） */}
                    <div className="group/stage relative flex min-h-0 flex-1 items-center justify-center bg-muted/45 p-4 sm:p-5 lg:h-full lg:min-w-[min(400px,54vw)] lg:flex-none dark:bg-black/35">
                        <FullResPreviewImage
                            storageKey={image.storageKey}
                            dataUrl={image.dataUrl}
                            width={image.width}
                            height={image.height}
                            signal={signal}
                            alt={log.prompt || "生成结果"}
                            onOpenZoom={setZoomSrc}
                        />

                        {slides.length > 1 && (
                            <>
                                <button
                                    type="button"
                                    aria-label="上一张"
                                    onClick={() => onIndexChange((safeIndex - 1 + slides.length) % slides.length)}
                                    className="absolute left-3 top-1/2 grid size-9 -translate-y-1/2 cursor-pointer place-items-center rounded-full border border-border/60 bg-background/85 text-foreground shadow-md backdrop-blur-md transition hover:bg-background"
                                >
                                    <ChevronLeft className="size-4" />
                                </button>
                                <button
                                    type="button"
                                    aria-label="下一张"
                                    onClick={() => onIndexChange((safeIndex + 1) % slides.length)}
                                    className="absolute right-3 top-1/2 grid size-9 -translate-y-1/2 cursor-pointer place-items-center rounded-full border border-border/60 bg-background/85 text-foreground shadow-md backdrop-blur-md transition hover:bg-background"
                                >
                                    <ChevronRight className="size-4" />
                                </button>
                                <span className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/55 px-2.5 py-0.5 text-[11px] tabular-nums text-white backdrop-blur-md">
                                    {`${safeIndex + 1} / ${slides.length}`}
                                </span>
                            </>
                        )}
                    </div>

                    {/* 右侧信息与动作栏（即梦同款详情面板） */}
                    <aside className="flex min-h-0 w-full shrink-0 flex-col border-t border-border/70 bg-card lg:h-full lg:w-[350px] lg:border-l lg:border-t-0">
                        <header className="flex h-13 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-4">
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-8 gap-1.5 rounded-lg px-2.5 text-xs font-medium"
                                onClick={() => void onDownload(image)}
                            >
                                <Download className="size-3.5" />
                                下载
                            </Button>
                            <div className="flex items-center gap-1">
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon-sm"
                                    aria-label="加入我的资产"
                                    title="加入我的资产"
                                    disabled={saving}
                                    className="size-8 rounded-lg text-muted-foreground hover:text-foreground"
                                    onClick={async () => {
                                        setSaving(true);
                                        try { await onSaveAsset(log, image); } finally { setSaving(false); }
                                    }}
                                >
                                    {saving ? <LoaderCircle className="size-4 animate-spin" /> : <FolderPlus className="size-4" />}
                                </Button>
                                <Dialog.Close
                                    aria-label="关闭"
                                    className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-foreground/[0.06] hover:text-foreground"
                                >
                                    <X className="size-4" />
                                </Dialog.Close>
                            </div>
                        </header>

                        <div className="thin-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
                            <div>
                                <div className="flex items-center justify-between">
                                    <span className="text-xs font-medium text-muted-foreground">图片提示词</span>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            onCopyPrompt(log.prompt);
                                            setCopied(true);
                                            window.setTimeout(() => setCopied(false), 1500);
                                        }}
                                        className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition hover:bg-foreground/[0.06] hover:text-foreground"
                                    >
                                        {copied ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
                                        {copied ? "已复制" : "复制"}
                                    </button>
                                </div>
                                <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-foreground/90">
                                    {log.prompt || "无提示词"}
                                </p>

                                <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                                    {log.references.length > 0 && (
                                        <span className="inline-flex items-center gap-1.5 rounded-md bg-foreground/[0.05] px-1.5 py-0.5">
                                            <span className="size-4 overflow-hidden rounded-xs bg-muted">
                                                {log.references[0].storageKey ? (
                                                    <ImageThumbnail storageKey={log.references[0].storageKey} alt="" className="size-full" />
                                                ) : log.references[0].url || log.references[0].dataUrl ? (
                                                    <img src={log.references[0].url || log.references[0].dataUrl} alt="" className="size-full object-cover" />
                                                ) : null}
                                            </span>
                                            <span>{log.references.length > 1 ? `参考图 ×${log.references.length}` : "参考图"}</span>
                                        </span>
                                    )}
                                    <span className="rounded-md bg-foreground/[0.05] px-1.5 py-0.5">{modelName}</span>
                                    {sizeText ? <span className="rounded-md bg-foreground/[0.05] px-1.5 py-0.5">{sizeText}</span> : null}
                                    {qualityText && qualityText !== "自动" ? <span className="rounded-md bg-foreground/[0.05] px-1.5 py-0.5">{qualityText}</span> : null}
                                </div>
                                <div className="mt-2 text-[11px] tabular-nums text-muted-foreground/75">
                                    {image.width && image.height ? `${image.width} × ${image.height}` : ""}
                                    {image.bytes ? ` · ${formatBytes(image.bytes)}` : ""}
                                    {image.durationMs ? ` · 耗时 ${formatDuration(image.durationMs)}` : ""}
                                </div>
                            </div>

                            <div className="space-y-1.5 rounded-xl bg-foreground/[0.035] p-2">
                                <button
                                    type="button"
                                    disabled={referencing}
                                    onClick={async () => {
                                        setReferencing(true);
                                        try {
                                            await onUseAsReference(image);
                                            onOpenChange(false);
                                        } finally {
                                            setReferencing(false);
                                        }
                                    }}
                                    className="flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 text-xs font-medium text-foreground/90 transition hover:bg-foreground/[0.06] hover:text-foreground disabled:opacity-50"
                                >
                                    {referencing ? <LoaderCircle className="size-3.5 animate-spin" /> : <ImagePlus className="size-3.5 text-muted-foreground" />}
                                    用作参考图继续创作
                                </button>
                            </div>
                        </div>

                        <footer className="grid shrink-0 grid-cols-2 gap-2 border-t border-border/60 p-3">
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-9 gap-1.5 rounded-xl border-border/70 text-xs font-medium shadow-none"
                                onClick={() => {
                                    onEditPrompt(log);
                                    onOpenChange(false);
                                }}
                            >
                                <PencilLine className="size-3.5" />
                                重新编辑
                            </Button>
                            <Button
                                type="button"
                                size="sm"
                                className="h-9 gap-1.5 rounded-xl text-xs font-medium"
                                onClick={() => {
                                    onRegenerate(log);
                                    onOpenChange(false);
                                }}
                            >
                                <RotateCcw className="size-3.5" />
                                重新生成
                            </Button>
                        </footer>
                    </aside>
                    {zoomSrc ? (
                        <ImagePreview
                            src={zoomSrc}
                            alt={log.prompt || "生成结果"}
                            container={dialogContentRef.current ?? undefined}
                            onClose={() => setZoomSrc(null)}
                        />
                    ) : null}
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
}

function FullResPreviewImage({
    storageKey,
    dataUrl,
    width,
    height,
    signal,
    alt,
    onOpenZoom,
}: {
    storageKey?: string;
    dataUrl?: string;
    width?: number;
    height?: number;
    signal?: AbortSignal;
    alt: string;
    onOpenZoom: (src: string) => void;
}) {
    useSyncExternalStore(subscribeImagePreviews, getImagePreviewRevision);
    const [src, setSrc] = useState<string | undefined>(() => (!storageKey ? dataUrl : undefined));
    const preview = previewUrlFor(storageKey);

    useEffect(() => {
        if (storageKey) void loadImagePreview(storageKey);
    }, [storageKey]);

    useEffect(() => {
        if (!storageKey) {
            setSrc(dataUrl);
            return;
        }
        let revoked = false;
        let objectUrl = "";
        setSrc(undefined);
        void readImageBlob(storageKey, dataUrl, { signal }).then((blob) => {
            if (revoked) return;
            objectUrl = URL.createObjectURL(blob);
            setSrc(objectUrl);
        }).catch(() => {
            if (!revoked && dataUrl) setSrc(dataUrl);
        });
        return () => {
            revoked = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [storageKey, dataUrl, signal]);

    const displaySrc = src || preview;
    if (!displaySrc) {
        return (
            <div
                className="grid min-h-48 min-w-48 place-items-center"
                style={width && height ? { aspectRatio: `${width} / ${height}` } : undefined}
            >
                <LoaderCircle className="size-6 animate-spin text-muted-foreground" />
            </div>
        );
    }
    return (
        <div className="relative inline-flex items-center justify-center">
            <img
                src={displaySrc}
                alt={alt}
                referrerPolicy="no-referrer"
                title="点击全屏放大查看原图"
                onClick={() => onOpenZoom(displaySrc)}
                className="block h-auto w-auto max-h-[48vh] max-w-full cursor-zoom-in rounded-xl object-contain shadow-lg lg:max-h-[calc(min(90vh,920px)-2.5rem)] lg:max-w-[calc(min(95vw,1360px)-350px-2.5rem)]"
            />
            <button
                type="button"
                aria-label="全屏查看原图"
                title="全屏查看原图（支持滚轮缩放与旋转）"
                onClick={() => onOpenZoom(displaySrc)}
                className="absolute right-2.5 top-2.5 inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-black/55 px-2.5 text-[11px] font-medium text-white opacity-100 backdrop-blur-md transition hover:bg-black/80 sm:opacity-0 sm:group-hover/stage:opacity-100 sm:focus-visible:opacity-100"
            >
                <Maximize2 className="size-3" />
                <span>原图放大</span>
            </button>
        </div>
    );
}
