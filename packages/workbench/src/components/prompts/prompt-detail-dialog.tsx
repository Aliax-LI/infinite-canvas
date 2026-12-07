import { Check, Copy, FileText, FolderPlus, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog } from "radix-ui";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";

import { ImagePreview } from "@workbench/components/ui/image-preview-group";
import { network } from "@workbench/services/network/runtime";
import { formatPromptDate, isRestrictedPromptTag, type Prompt } from "@workbench/services/api/prompts";

type PromptDetailDialogProps = {
    prompt: Prompt | null;
    onClose: () => void;
    onCopy: (prompt: string) => void;
    onSaveAsset?: (prompt: Prompt) => void;
    container?: HTMLElement | null;
};

export function PromptDetailDialog({ prompt: selected, onClose, onCopy, onSaveAsset, container: parent }: PromptDetailDialogProps) {
    const [closing, setClosing] = useState<{ prompt: Prompt; container?: HTMLElement | null } | null>(null);
    const [activeImage, setActiveImage] = useState("");
    const [proxyImages, setProxyImages] = useState<Set<string>>(() => new Set());
    const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set());
    const [copied, setCopied] = useState(false);
    const [zoomOpen, setZoomOpen] = useState(false);
    const dialogContentRef = useRef<HTMLDivElement>(null);
    const prompt = selected ?? closing?.prompt;
    const container = selected ? parent : closing?.container;
    const trigger = useRef<HTMLElement | null>(null);
    const scrollTop = useRef(0);
    const restoreScroll = useCallback((element: HTMLDivElement | null) => {
        if (element) element.scrollTop = scrollTop.current;
    }, []);

    useEffect(() => {
        setActiveImage(selected?.coverUrl || selected?.referenceImageUrls[0] || "");
        setProxyImages(new Set());
        setFailedImages(new Set());
        setCopied(false);
        setZoomOpen(false);
        scrollTop.current = 0;
    }, [selected]);

    const resolveImageSrc = (url: string) => {
        if (!url) return "";
        const primary = network.url(url);
        if (!proxyImages.has(url)) return primary;
        return network.fallbackUrl?.(url) || primary;
    };
    const handleImageError = (url: string) => {
        const primary = network.url(url);
        const fallback = network.fallbackUrl?.(url);
        if (!proxyImages.has(url) && fallback && fallback !== primary) {
            setProxyImages((prev) => new Set(prev).add(url));
            return;
        }
        setFailedImages((prev) => new Set(prev).add(url));
    };

    const images = prompt
        ? Array.from(new Set([prompt.coverUrl, ...prompt.referenceImageUrls].filter((url) => Boolean(url) && !failedImages.has(url))))
        : [];
    const currentImage = (activeImage && !failedImages.has(activeImage) ? activeImage : images[0]) || "";
    const resolvedCurrentImage = resolveImageSrc(currentImage);
    const visibleTags = prompt ? prompt.tags.filter((tag) => !isRestrictedPromptTag(tag)) : [];
    const layer = { zIndex: container ? 1200 : 1000 };

    const handleCopy = () => {
        if (!prompt) return;
        onCopy(prompt.prompt);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
    };

    return (
        <Dialog.Root open={Boolean(selected)} onOpenChange={(open) => {
            if (open || !selected) return;
            setClosing({ prompt: selected, container: parent });
            onClose();
        }}>
            {prompt && <Dialog.Portal container={container}>
                <Dialog.Overlay className="fixed inset-0 bg-black/50 backdrop-blur-[2px] duration-300 motion-safe:data-open:animate-in motion-safe:data-open:fade-in-0 motion-safe:data-closed:animate-out motion-safe:data-closed:fade-out-0" style={layer} />
                <Dialog.Content ref={dialogContentRef} aria-describedby={undefined} style={layer}
                    className={cn(
                        "workbench-dialog prompt-detail fixed inset-0 m-auto h-fit w-[calc(100%_-_24px)] overflow-hidden rounded-xl bg-(--workbench-elevated-panel) text-(--workbench-elevated-text) shadow-2xl outline-none duration-200 motion-safe:data-open:animate-in motion-safe:data-open:fade-in-0 motion-safe:data-closed:animate-out motion-safe:data-closed:fade-out-0",
                        currentImage ? "max-w-[960px] md:w-fit md:max-w-[min(95vw,1240px)]" : "max-w-[640px]",
                    )}
                    onOpenAutoFocus={() => {
                        trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                    }}
                    onEscapeKeyDown={(event) => {
                        if (zoomOpen) event.preventDefault();
                        else event.stopPropagation();
                    }}
                    onPointerDownOutside={(event) => {
                        if (zoomOpen) event.preventDefault();
                    }}
                    onCloseAutoFocus={(event) => {
                        event.preventDefault();
                        setClosing(null);
                        if (trigger.current?.isConnected && (document.activeElement === document.body || document.activeElement === container || event.currentTarget instanceof HTMLElement && event.currentTarget.contains(document.activeElement))) {
                            trigger.current.focus({ preventScroll: true });
                        }
                    }}>
                    <Dialog.Close aria-label="关闭" className="absolute right-3 top-3 z-10 grid size-8 cursor-pointer place-items-center rounded-md text-current/55 transition hover:bg-muted hover:text-current">
                        <X aria-hidden className="size-4" />
                    </Dialog.Close>
                    <div className={cn("flex max-h-[90vh] min-h-0 flex-col", currentImage && "md:h-[min(88vh,860px)] md:max-h-none md:flex-row")}>
                        {currentImage ? (
                            <div className="flex min-h-0 flex-col items-center justify-center bg-stone-100/80 p-4 md:h-full md:min-w-[min(320px,48vw)] dark:bg-stone-950/60">
                                <div className="flex min-h-0 flex-1 items-center justify-center">
                                    <img
                                        src={resolvedCurrentImage}
                                        alt={prompt.title}
                                        referrerPolicy="no-referrer"
                                        title="点击全屏放大预览"
                                        onClick={() => setZoomOpen(true)}
                                        onError={() => handleImageError(currentImage)}
                                        className={cn(
                                            "block h-auto w-auto max-w-full cursor-zoom-in rounded-lg object-contain md:max-w-[calc(min(95vw,1240px)-360px-2rem)]",
                                            images.length > 1
                                                ? "max-h-[40vh] md:max-h-[calc(min(88vh,860px)-6rem)]"
                                                : "max-h-[46vh] md:max-h-[calc(min(88vh,860px)-2rem)]",
                                        )}
                                    />
                                </div>
                                {images.length > 1 && (
                                    <div className="mt-3 flex shrink-0 justify-center gap-2 overflow-x-auto pb-0.5">
                                        {images.slice(0, 6).map((url) => (
                                            <button key={url} type="button" onClick={() => setActiveImage(url)}
                                                className={cn("size-12 shrink-0 cursor-pointer overflow-hidden rounded-md border-2 transition", currentImage === url ? "border-primary" : "border-transparent opacity-70 hover:opacity-100")}>
                                                <img src={resolveImageSrc(url)} alt="" referrerPolicy="no-referrer" className="size-full object-cover" loading="lazy" onError={() => handleImageError(url)} />
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        ) : null}
                        <div className={cn("flex min-h-0 flex-1 flex-col p-5 md:p-6", currentImage && "md:h-full md:w-[360px] md:flex-none")}>
                            <div className="shrink-0 pr-7">
                                <Dialog.Title className="text-base font-semibold leading-6">{prompt.title}</Dialog.Title>
                                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                                    {prompt.author ? <span>{prompt.author}</span> : null}
                                    {prompt.category ? <span>{prompt.category}</span> : null}
                                    {prompt.updatedAt || prompt.createdAt ? (
                                        <span>{formatPromptDate(prompt.updatedAt || prompt.createdAt)}</span>
                                    ) : null}
                                </div>
                            </div>
                            <div ref={restoreScroll} onScroll={(event) => { scrollTop.current = event.currentTarget.scrollTop; }} role="region" aria-label="提示词内容" tabIndex={0}
                                className="thin-scrollbar mt-4 min-h-0 flex-1 overflow-y-auto border-y border-border/70 py-4 pr-1">
                                {visibleTags.length > 0 && (
                                    <div className="mb-3 flex flex-wrap gap-1.5">
                                        {visibleTags.map((tag) => <span key={tag} className="prompt-detail-tag">{tag}</span>)}
                                    </div>
                                )}
                                {prompt.description && <p className="mb-3 text-sm leading-6 text-muted-foreground">{prompt.description}</p>}
                                {prompt.preview && <pre className="mb-3 whitespace-pre-wrap rounded-lg bg-muted/70 p-3 text-xs leading-5 text-muted-foreground">{prompt.preview}</pre>}
                                <div className="rounded-lg bg-muted/45 p-3.5">
                                    {!currentImage && <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><FileText className="size-3.5" />提示词</div>}
                                    <p className="whitespace-pre-wrap text-sm leading-7 text-foreground/90">{prompt.prompt}</p>
                                </div>
                            </div>
                            <div className="flex shrink-0 flex-wrap gap-2 pt-4">
                                <Button size="sm" type="button" onClick={handleCopy}>
                                    {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                                    {copied ? "已复制" : "复制提示词"}
                                </Button>
                                {onSaveAsset && <Button type="button" size="sm" variant="outline" onClick={() => onSaveAsset(prompt)}><FolderPlus className="size-4" />加入我的资产</Button>}
                            </div>
                        </div>
                    </div>
                    {zoomOpen && resolvedCurrentImage ? (
                        <ImagePreview
                            src={resolvedCurrentImage}
                            alt={prompt.title}
                            container={dialogContentRef.current ?? container ?? undefined}
                            onClose={() => setZoomOpen(false)}
                        />
                    ) : null}
                </Dialog.Content>
            </Dialog.Portal>}
        </Dialog.Root>
    );
}
