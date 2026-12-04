import { AlertCircle, ArrowUpRight, Check, Copy, ImageOff, LoaderCircle, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Dialog } from "radix-ui";
import type { StoredOutputImage } from "@infinite-canvas/shared/sync-records";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";

import { ImageThumbnail } from "@workbench/components/image-thumbnail";
import { modelOptionName } from "@workbench/stores/use-config-store";
import type { CreateLog, ImageLog } from "@workbench/services/create/logs";

type CreateHistoryProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    logs: CreateLog[];
    onLoadLog: (log: CreateLog) => void;
    onPreviewImage: (image: StoredOutputImage, images: StoredOutputImage[]) => void;
    onCopyPrompt: (prompt: string) => void;
    onDeleteLogs: (ids: string[]) => Promise<void> | void;
};

function toMs(value: number | string) {
    if (typeof value === "number") return value;
    const n = Number(value);
    return Number.isFinite(n) ? n : Date.parse(value);
}

function formatTime(value: number | string) {
    const date = new Date(toMs(value));
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(date);
}

function failureText(log: CreateLog) {
    if (log.kind === "image") return log.slots.find((slot) => slot.error)?.error || "生成失败";
    return log.error || "生成失败";
}

export function CreateHistory({ open, onOpenChange, logs, onLoadLog, onPreviewImage, onCopyPrompt, onDeleteLogs }: CreateHistoryProps) {
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [expandedId, setExpandedId] = useState<string | null>(null);
    const [copiedId, setCopiedId] = useState<string | null>(null);
    const [deleting, setDeleting] = useState(false);

    const sortedLogs = useMemo(
        () => [...logs].sort((left, right) => toMs(right.createdAt) - toMs(left.createdAt)),
        [logs],
    );
    const allSelected = sortedLogs.length > 0 && selectedIds.length === sortedLogs.length;

    const toggleSelect = (id: string) => {
        setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
    };

    const toggleAll = () => {
        setSelectedIds(allSelected ? [] : sortedLogs.map((item) => item.id));
    };

    const handleDelete = async (ids: string[]) => {
        if (!ids.length || deleting) return;
        setDeleting(true);
        try {
            await onDeleteLogs(ids);
            setSelectedIds((current) => current.filter((id) => !ids.includes(id)));
        } finally {
            setDeleting(false);
        }
    };

    const handleCopy = (log: CreateLog) => {
        onCopyPrompt(log.prompt);
        setCopiedId(log.id);
        window.setTimeout(() => setCopiedId((current) => (current === log.id ? null : current)), 1500);
    };

    return (
        <Dialog.Root
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    setSelectedIds([]);
                    setExpandedId(null);
                }
                onOpenChange(next);
            }}
        >
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-[1000] bg-black/45 backdrop-blur-[2px]" />
                <Dialog.Content
                    aria-describedby={undefined}
                    className="fixed inset-0 z-[1000] flex flex-col bg-background text-foreground outline-none sm:inset-4 sm:rounded-2xl sm:border sm:border-border/80 sm:shadow-2xl"
                >
                    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border/70 px-4 sm:px-6">
                        <div className="flex min-w-0 items-baseline gap-3">
                            <Dialog.Title className="text-base font-semibold tracking-tight">创作记录</Dialog.Title>
                            <span className="text-xs tabular-nums text-muted-foreground">{`共 ${sortedLogs.length} 条`}</span>
                            {sortedLogs.length > 0 && (
                                <div className="ml-1 flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={toggleAll}
                                        className="cursor-pointer rounded-md px-2 py-1 text-xs text-muted-foreground transition hover:bg-foreground/[0.06] hover:text-foreground outline-none"
                                    >
                                        {allSelected ? "取消全选" : "全选"}
                                    </button>
                                    {selectedIds.length > 0 && (
                                        <button
                                            type="button"
                                            disabled={deleting}
                                            onClick={() => void handleDelete(selectedIds)}
                                            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-destructive transition hover:bg-destructive/10 disabled:opacity-40 outline-none"
                                        >
                                            <Trash2 className="size-3.5" />
                                            {`删除 (${selectedIds.length})`}
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                        <Dialog.Close
                            aria-label="关闭"
                            className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-foreground/[0.06] hover:text-foreground outline-none"
                        >
                            <X className="size-4" />
                        </Dialog.Close>
                    </header>

                    <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
                        {sortedLogs.length === 0 ? (
                            <div className="flex h-full min-h-[280px] flex-col items-center justify-center gap-2 text-center text-muted-foreground">
                                <ImageOff className="size-8 opacity-40" />
                                <p className="text-sm">还没有创作记录</p>
                            </div>
                        ) : (
                            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                                {sortedLogs.map((log) => {
                                    const imageLog = log.kind === "image" ? (log as ImageLog) : null;
                                    const cover = imageLog?.images[0];
                                    const selected = selectedIds.includes(log.id);
                                    const expanded = expandedId === log.id;
                                    const isFailed = log.status === "failed";
                                    const isPending = log.status === "pending";
                                    const modelName = modelOptionName(log.model);

                                    return (
                                        <article
                                            key={log.id}
                                            className={cn(
                                                "group relative flex aspect-[4/5] flex-col overflow-hidden rounded-xl border bg-muted/35 transition",
                                                selected ? "border-foreground/50 ring-2 ring-foreground/20" : "border-border/70 hover:border-foreground/25",
                                            )}
                                        >
                                            {cover ? (
                                                <button
                                                    type="button"
                                                    aria-label={`预览：${log.prompt || "生成结果"}`}
                                                    className="relative min-h-0 flex-1 cursor-zoom-in overflow-hidden bg-muted/50"
                                                    onClick={() => onPreviewImage(cover, imageLog!.images)}
                                                >
                                                    {cover.storageKey ? (
                                                        <ImageThumbnail storageKey={cover.storageKey} alt={log.prompt || "生成结果"} className="size-full object-cover transition duration-300 group-hover:scale-[1.03]" />
                                                    ) : cover.dataUrl ? (
                                                        <img src={cover.dataUrl} alt={log.prompt || "生成结果"} className="size-full object-cover transition duration-300 group-hover:scale-[1.03]" loading="lazy" />
                                                    ) : null}
                                                </button>
                                            ) : (
                                                <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-4 text-center">
                                                    {isPending ? (
                                                        <LoaderCircle className="size-6 animate-spin text-muted-foreground" />
                                                    ) : isFailed ? (
                                                        <AlertCircle className="size-6 text-destructive/80" />
                                                    ) : (
                                                        <ImageOff className="size-6 text-muted-foreground/50" />
                                                    )}
                                                    <p className={cn("line-clamp-3 text-xs leading-relaxed", isFailed ? "text-destructive/90" : "text-muted-foreground")}>
                                                        {isPending ? "生成中…" : isFailed ? failureText(log) : "暂无图片"}
                                                    </p>
                                                </div>
                                            )}

                                            <button
                                                type="button"
                                                aria-label={selected ? "取消选择" : "选择记录"}
                                                aria-pressed={selected}
                                                onClick={() => toggleSelect(log.id)}
                                                className={cn(
                                                    "absolute left-2 top-2 z-10 grid size-6 cursor-pointer place-items-center rounded-full border transition outline-none",
                                                    selected
                                                        ? "border-foreground bg-foreground text-background opacity-100 shadow-xs"
                                                        : "border-white/70 bg-black/35 text-white opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100",
                                                )}
                                            >
                                                {selected ? <Check className="size-3.5 stroke-[2.5]" /> : null}
                                            </button>

                                            {imageLog && imageLog.images.length > 1 && (
                                                <span className="pointer-events-none absolute right-2 top-2 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-xs">
                                                    {`${imageLog.images.length} 张`}
                                                </span>
                                            )}

                                            <div className="shrink-0 border-t border-border/60 bg-card/95 p-2.5 backdrop-blur-xs">
                                                <button
                                                    type="button"
                                                    onClick={() => setExpandedId(expanded ? null : log.id)}
                                                    className="block w-full cursor-pointer text-left outline-none"
                                                    title={log.prompt}
                                                >
                                                    <p className={cn("text-xs leading-snug text-foreground", expanded ? "whitespace-pre-wrap" : "line-clamp-2")}>
                                                        {log.prompt || "未命名生成"}
                                                    </p>
                                                </button>
                                                <div className="mt-1.5 flex items-center justify-between gap-2 text-[10.5px] text-muted-foreground">
                                                    <span className="min-w-0 truncate">{modelName || "默认模型"}</span>
                                                    <span className="shrink-0 tabular-nums">{formatTime(log.createdAt)}</span>
                                                </div>
                                                <div className="mt-2 flex items-center justify-between gap-1 border-t border-border/50 pt-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => onLoadLog(log)}
                                                        className="inline-flex cursor-pointer items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-medium text-foreground/85 transition hover:bg-foreground/[0.06] hover:text-foreground outline-none"
                                                    >
                                                        <ArrowUpRight className="size-3" />
                                                        载入工作台
                                                    </button>
                                                    <div className="flex items-center gap-0.5">
                                                        <button
                                                            type="button"
                                                            aria-label="复制提示词"
                                                            title="复制提示词"
                                                            onClick={() => handleCopy(log)}
                                                            className="grid size-6 cursor-pointer place-items-center rounded text-muted-foreground transition hover:bg-foreground/[0.06] hover:text-foreground outline-none"
                                                        >
                                                            {copiedId === log.id ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            aria-label="删除记录"
                                                            title="删除记录"
                                                            disabled={deleting}
                                                            onClick={() => void handleDelete([log.id])}
                                                            className="grid size-6 cursor-pointer place-items-center rounded text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive disabled:opacity-40 outline-none"
                                                        >
                                                            <Trash2 className="size-3" />
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        </article>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
}
