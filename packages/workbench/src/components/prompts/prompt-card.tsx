import { Check, Copy, FileText, FolderPlus, Sparkles } from "lucide-react";
import { useState, type MouseEvent } from "react";

import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";

import { network } from "@workbench/services/network/runtime";
import type { Prompt } from "@workbench/services/api/prompts";

type PromptCardProps = {
    item: Prompt;
    onOpen: () => void;
    onCopy: () => void;
    onSave?: () => void;
    onUse?: () => void;
    compact?: boolean;
};

export function PromptCard({ item, onOpen, onCopy, onSave, onUse, compact = false }: PromptCardProps) {
    const [imageState, setImageState] = useState<"loading" | "loaded" | "failed">("loading");
    const [useProxy, setUseProxy] = useState(false);
    const [copied, setCopied] = useState(false);

    const primaryCover = item.coverUrl ? network.url(item.coverUrl) : "";
    const fallbackCover = item.coverUrl ? (network.fallbackUrl?.(item.coverUrl) || primaryCover) : "";
    const coverSrc = useProxy ? fallbackCover : primaryCover;
    const handleImageError = () => {
        if (!useProxy && fallbackCover && fallbackCover !== primaryCover) {
            setUseProxy(true);
            return;
        }
        setImageState("failed");
    };

    const handleCopy = (event: MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        onCopy();
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
    };

    const handleSave = (event: MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        onSave?.();
    };

    if (!compact) {
        if (item.coverUrl && imageState === "failed") return null;
        if (!item.coverUrl) {
            return (
                <article className="prompt-card group relative overflow-hidden rounded-xl border border-border/70 bg-card/90 p-4 shadow-xs transition duration-200 hover:-translate-y-0.5 hover:border-border hover:shadow-md">
                    <button type="button" aria-label={item.title} className="block w-full cursor-pointer text-left" onClick={onOpen}>
                        <div className="pr-14 text-sm font-semibold leading-snug text-foreground line-clamp-2">{item.title}</div>
                        <p className="mt-2.5 line-clamp-4 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">{item.prompt}</p>
                        {item.category ? <div className="mt-3 text-[11px] text-muted-foreground/75">{item.category}</div> : null}
                    </button>
                    <button
                        type="button"
                        aria-label="复制提示词"
                        onClick={handleCopy}
                        className="absolute right-3 top-3 inline-flex h-7 cursor-pointer items-center gap-1 rounded-md bg-foreground/85 px-2 text-xs font-medium text-background transition hover:bg-foreground"
                    >
                        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                        {copied ? "已复制" : "复制"}
                    </button>
                    {onSave ? (
                        <div className="mt-3 flex justify-end opacity-0 transition-opacity duration-200 group-focus-within:opacity-100 group-hover:opacity-100">
                            <button type="button" onClick={handleSave} className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border px-2 text-xs text-muted-foreground transition hover:bg-accent hover:text-foreground">
                                <FolderPlus className="size-3.5" />加入资产
                            </button>
                        </div>
                    ) : null}
                </article>
            );
        }

        return (
            <article className="prompt-card group relative overflow-hidden rounded-2xl bg-muted/40 shadow-xs transition duration-200 hover:-translate-y-0.5 hover:shadow-md">
                <button
                    type="button"
                    aria-label={item.title}
                    className={cn("block w-full cursor-pointer overflow-hidden text-left", imageState === "loading" && "aspect-[3/4] animate-pulse bg-stone-200 dark:bg-stone-800")}
                    onClick={onOpen}
                >
                    <img
                        src={coverSrc}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className={cn("block h-auto w-full transition duration-300 group-hover:scale-[1.03]", imageState === "loading" ? "opacity-0" : "opacity-100")}
                        loading="lazy"
                        onLoad={() => setImageState("loaded")}
                        onError={handleImageError}
                    />
                </button>
                <button
                    type="button"
                    aria-label="复制提示词"
                    onClick={handleCopy}
                    className="absolute right-2.5 top-2.5 inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-black/55 px-2.5 text-xs font-medium text-white opacity-0 backdrop-blur-md transition hover:bg-black/80 group-focus-within:opacity-100 group-hover:opacity-100"
                >
                    {copied ? <Check className="size-3.5 text-emerald-300" /> : <Copy className="size-3.5" />}
                    {copied ? "已复制" : "复制"}
                </button>
                <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-1.5 bg-gradient-to-t from-black/80 via-black/45 to-transparent p-3 pt-12 opacity-0 transition-opacity duration-200 group-focus-within:opacity-100 group-hover:opacity-100">
                    <h2 className="line-clamp-2 text-sm font-semibold text-white">{item.title}</h2>
                    <p className="line-clamp-2 text-xs leading-relaxed text-white/80">{item.prompt}</p>
                    <div className="pointer-events-auto mt-1 flex items-center gap-1.5">
                        {onUse ? (
                            <button
                                type="button"
                                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-white px-3 text-xs font-medium text-stone-950 transition hover:bg-white/90"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    onUse();
                                }}
                            >
                                <Sparkles className="size-3" />做同款
                            </button>
                        ) : null}
                        {onSave ? (
                            <button type="button" className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-white/15 px-2.5 text-xs text-white backdrop-blur-md transition hover:bg-white/30" onClick={handleSave}>
                                <FolderPlus className="size-3.5" />加入资产
                            </button>
                        ) : null}
                    </div>
                </div>
            </article>
        );
    }

    return (
        <article className="prompt-card group cursor-pointer overflow-hidden transition-transform duration-200 hover:-translate-y-1">
            <button type="button" aria-label={item.title} className="prompt-card-cover block cursor-pointer text-left" onClick={onOpen}>
                {item.coverUrl ? <img src={coverSrc} alt={item.title} referrerPolicy="no-referrer" onError={handleImageError} className="aspect-square w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" loading="lazy" />
                    : <span className="grid aspect-square w-full place-items-center bg-stone-100 text-stone-400 dark:bg-stone-900 dark:text-stone-600"><FileText className="size-8" /></span>}
            </button>
            <button type="button" className="block w-full cursor-pointer text-left" onClick={onOpen}>
                <div className="px-3 py-2.5"><h2 className="line-clamp-1 text-sm font-semibold text-stone-950 dark:text-stone-100">{item.title}</h2></div>
            </button>
        </article>
    );
}
