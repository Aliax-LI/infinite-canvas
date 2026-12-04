import { Plus, X } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { createPortal } from "react-dom";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";

import { ImageThumbnail } from "@workbench/components/image-thumbnail";
import type { ReferenceImage } from "@workbench/types/image";

type CreateReferenceDeckProps = {
    references: ReferenceImage[];
    fileDragOver?: boolean;
    onTriggerUpload: () => void;
    onRemove: (id: string) => void;
    onPreview: (reference: ReferenceImage, references: ReferenceImage[]) => void;
    onReorder?: (next: ReferenceImage[]) => void;
    onDropFiles?: (files: File[]) => void;
};

const COLLAPSED_TRANSFORMS = [
    "rotate(-3deg) translate(0px, 0px)",
    "rotate(6deg) translate(5px, -2px) scale(0.96)",
    "rotate(-8deg) translate(-4px, 2px) scale(0.92)",
];

const FAN_ANGLES = [-5, 3.5, -3, 4, -3.5, 3];

export function CreateReferenceDeck({
    references,
    fileDragOver = false,
    onTriggerUpload,
    onRemove,
    onPreview,
    onReorder,
    onDropFiles,
}: CreateReferenceDeckProps) {
    const [expanded, setExpanded] = useState(false);
    const [hoveredId, setHoveredId] = useState<string | null>(null);
    const [draggingId, setDraggingId] = useState<string | null>(null);
    const [dragOverId, setDragOverId] = useState<string | null>(null);
    const [previewPos, setPreviewPos] = useState<{ left: number; bottom: number } | null>(null);
    const deckRef = useRef<HTMLDivElement>(null);
    const closeTimer = useRef<number | null>(null);

    const clearCloseTimer = () => {
        if (closeTimer.current !== null) {
            window.clearTimeout(closeTimer.current);
            closeTimer.current = null;
        }
    };

    const openDeck = () => {
        clearCloseTimer();
        if (references.length > 0) {
            setExpanded(true);
            setHoveredId((curr) => curr ?? references[0].id);
            updatePreviewAnchor(deckRef.current);
        }
    };

    const scheduleCloseDeck = () => {
        clearCloseTimer();
        closeTimer.current = window.setTimeout(() => {
            if (!draggingId) {
                setExpanded(false);
                setHoveredId(null);
            }
        }, 140);
    };

    useEffect(() => {
        if (references.length === 0) {
            setExpanded(false);
            setHoveredId(null);
        }
    }, [references.length]);

    useEffect(() => () => clearCloseTimer(), []);

    const updatePreviewAnchor = (el: HTMLElement | null) => {
        const target = el ?? deckRef.current;
        if (!target) return;
        const rect = target.getBoundingClientRect();
        const left = Math.max(12, Math.min(rect.left, window.innerWidth - 232));
        const bottom = Math.max(12, window.innerHeight - rect.top + 14);
        setPreviewPos({ left, bottom });
    };

    const hoveredIndex = hoveredId ? references.findIndex((item) => item.id === hoveredId) : -1;
    const hoveredItem = hoveredIndex >= 0 ? references[hoveredIndex] : null;

    // 0 张参考图：单张微倾虚线上传卡
    if (references.length === 0) {
        return (
            <button
                type="button"
                title="上传参考图（支持拖拽或 Cmd+V 粘贴）"
                onClick={onTriggerUpload}
                className={cn(
                    "grid h-[68px] w-[52px] shrink-0 -rotate-6 cursor-pointer place-items-center rounded-xl border border-dashed transition duration-200 hover:rotate-0",
                    fileDragOver
                        ? "scale-105 rotate-0 border-sky-500 bg-sky-500/10 text-sky-500"
                        : "border-border bg-foreground/[0.045] text-muted-foreground hover:border-foreground/30 hover:bg-foreground/[0.08] hover:text-foreground",
                )}
            >
                <Plus className="size-4" />
                <span className="sr-only">添加参考图</span>
            </button>
        );
    }

    const handleCardDragStart = (event: DragEvent<HTMLDivElement>, id: string) => {
        event.stopPropagation();
        setDraggingId(id);
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", id);
    };

    const handleCardDragOver = (event: DragEvent<HTMLDivElement>, targetId: string) => {
        event.preventDefault();
        event.stopPropagation();
        if (!draggingId || draggingId === targetId) return;
        setDragOverId(targetId);
    };

    const handleCardDrop = (event: DragEvent<HTMLDivElement>, targetId: string) => {
        event.preventDefault();
        event.stopPropagation();
        setDragOverId(null);
        if (event.dataTransfer.files?.length && !draggingId) {
            onDropFiles?.(Array.from(event.dataTransfer.files));
            return;
        }
        const sourceId = draggingId || event.dataTransfer.getData("text/plain");
        setDraggingId(null);
        if (!sourceId || sourceId === targetId || !onReorder) return;
        const fromIndex = references.findIndex((item) => item.id === sourceId);
        const toIndex = references.findIndex((item) => item.id === targetId);
        if (fromIndex < 0 || toIndex < 0) return;
        const next = [...references];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, moved);
        onReorder(next);
    };

    const handleCardDragEnd = () => {
        setDraggingId(null);
        setDragOverId(null);
    };

    const visibleStack = references.slice(0, 3);

    return (
        <div
            ref={deckRef}
            onMouseEnter={openDeck}
            onMouseLeave={scheduleCloseDeck}
            className="relative shrink-0 select-none pt-0.5"
        >
            {!expanded ? (
                /* 折叠态：即梦同款多图扑克叠放 + 右下角 + 圆形徽标 */
                <div className="relative h-[70px] w-[62px]">
                    {[...visibleStack].reverse().map((item, revIdx) => {
                        const stackIndex = visibleStack.length - 1 - revIdx;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                aria-label={`参考图 ${stackIndex + 1}（悬停展开全部 ${references.length} 张）`}
                                onClick={() => {
                                    setExpanded(true);
                                    setHoveredId(item.id);
                                    updatePreviewAnchor(deckRef.current);
                                }}
                                style={{
                                    transform: COLLAPSED_TRANSFORMS[stackIndex] || COLLAPSED_TRANSFORMS[2],
                                    zIndex: 10 - stackIndex,
                                }}
                                className="absolute left-0.5 top-0.5 h-[64px] w-[50px] cursor-pointer overflow-hidden rounded-lg border-[1.5px] border-white/85 bg-muted shadow-[0_6px_16px_rgba(0,0,0,0.22)] transition-transform duration-200 dark:border-white/25"
                            >
                                <RefThumb item={item} />
                            </button>
                        );
                    })}

                    {references.length > 1 && (
                        <span
                            style={{ zIndex: 15 }}
                            className="pointer-events-none absolute -left-1 -top-1 rounded-full bg-stone-900/85 px-1.5 py-0.5 text-[10px] font-semibold leading-none tabular-nums text-white shadow-xs ring-1 ring-white/25"
                        >
                            {references.length}
                        </span>
                    )}

                    <button
                        type="button"
                        aria-label="继续添加参考图"
                        title="继续添加参考图"
                        style={{ zIndex: 16 }}
                        onClick={(event) => {
                            event.stopPropagation();
                            onTriggerUpload();
                        }}
                        className="absolute bottom-0 right-0 grid size-6 cursor-pointer place-items-center rounded-full bg-stone-700/95 text-white shadow-md ring-1.5 ring-card transition hover:scale-105 hover:bg-stone-600 dark:bg-stone-600 dark:hover:bg-stone-500"
                    >
                        <Plus className="size-3.5 stroke-[2.25]" />
                    </button>
                </div>
            ) : (
                /* 展开态：即梦同款横向扇形铺开 + 悬停大图预览 + 拖拽排序 + 右上角删除 + 末尾斜卡新增 */
                <div className="-m-2.5 flex max-w-[min(560px,calc(100vw-80px))] items-center gap-2 overflow-x-auto p-2.5">
                    {references.map((item, index) => {
                        const angle = FAN_ANGLES[index % FAN_ANGLES.length];
                        const isHovered = hoveredId === item.id;
                        const isDragging = draggingId === item.id;
                        const isDragTarget = dragOverId === item.id && draggingId !== item.id;

                        return (
                            <div
                                key={item.id}
                                draggable={Boolean(onReorder) && references.length > 1}
                                onDragStart={(event) => handleCardDragStart(event, item.id)}
                                onDragOver={(event) => handleCardDragOver(event, item.id)}
                                onDrop={(event) => handleCardDrop(event, item.id)}
                                onDragEnd={handleCardDragEnd}
                                onMouseEnter={(event) => {
                                    setHoveredId(item.id);
                                    updatePreviewAnchor(event.currentTarget);
                                }}
                                onMouseMove={(event) => {
                                    if (hoveredId !== item.id) {
                                        setHoveredId(item.id);
                                        updatePreviewAnchor(event.currentTarget);
                                    }
                                }}
                                onMouseLeave={() => setHoveredId((curr) => (curr === item.id ? null : curr))}
                                style={{
                                    transform: isHovered ? "rotate(0deg) translateY(-3px)" : `rotate(${angle}deg)`,
                                }}
                                className={cn(
                                    "group/ref relative h-[68px] w-[52px] shrink-0 transition duration-200",
                                    onReorder && references.length > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in",
                                    isDragging && "scale-95 opacity-45",
                                    isDragTarget && "ring-2 ring-sky-500 rounded-lg",
                                )}
                            >
                                <button
                                    type="button"
                                    aria-label={`预览参考图 ${index + 1}`}
                                    onClick={() => onPreview(item, references)}
                                    className="block size-full cursor-zoom-in overflow-hidden rounded-lg border-[1.5px] border-white/85 bg-muted shadow-[0_8px_20px_rgba(0,0,0,0.22)] dark:border-white/25"
                                >
                                    <RefThumb item={item} />
                                    <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-black/60 px-1 py-0.5 text-[9.5px] font-medium leading-none tabular-nums text-white/95 backdrop-blur-xs">
                                        {`图${index + 1}`}
                                    </span>
                                </button>

                                <button
                                    type="button"
                                    aria-label={`移除参考图 ${index + 1}`}
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        if (hoveredId === item.id) setHoveredId(null);
                                        onRemove(item.id);
                                    }}
                                    className="absolute -right-1.5 -top-1.5 z-20 grid size-5 cursor-pointer place-items-center rounded-full bg-stone-800/95 text-white opacity-100 shadow-md ring-1 ring-white/25 transition hover:scale-110 hover:bg-stone-950 sm:opacity-0 sm:group-hover/ref:opacity-100 sm:focus-visible:opacity-100"
                                >
                                    <X className="size-3 stroke-[2.5]" />
                                </button>
                            </div>
                        );
                    })}

                    {/* 末尾斜置 + 卡片：继续添加参考图 */}
                    <button
                        type="button"
                        aria-label="继续添加参考图"
                        title="继续添加参考图（支持拖拽排序）"
                        onClick={onTriggerUpload}
                        className="ml-0.5 grid h-[68px] w-[52px] shrink-0 rotate-6 cursor-pointer place-items-center rounded-xl border border-dashed border-border bg-foreground/[0.06] text-muted-foreground transition duration-200 hover:rotate-0 hover:border-foreground/30 hover:bg-foreground/[0.1] hover:text-foreground"
                    >
                        <Plus className="size-4" />
                    </button>
                </div>
            )}

            {/* 悬停单张参考图时，在输入框上方弹出即梦同款高清大浮窗预览 */}
            {expanded && hoveredItem && previewPos && !draggingId && typeof document !== "undefined" && createPortal(
                <div
                    style={{ left: previewPos.left, bottom: previewPos.bottom }}
                    className="pointer-events-none fixed z-[1300] size-[212px] overflow-hidden rounded-2xl border border-white/20 bg-popover shadow-[0_20px_50px_rgba(0,0,0,0.38)] animate-in fade-in-0 zoom-in-95 duration-150"
                >
                    <RefThumb item={hoveredItem} />
                    <div className="absolute inset-x-0 top-0 bg-gradient-to-b from-black/65 via-black/25 to-transparent px-3 pb-5 pt-2.5">
                        <span className="text-xs font-medium text-white drop-shadow-xs">
                            {`智能参考 · 图${hoveredIndex + 1}`}
                        </span>
                    </div>
                </div>,
                document.body,
            )}
        </div>
    );
}

function RefThumb({ item }: { item: ReferenceImage }) {
    if (item.storageKey) return <ImageThumbnail storageKey={item.storageKey} alt={item.name} className="size-full object-cover" />;
    if (item.url || item.dataUrl) return <img src={item.url || item.dataUrl} alt={item.name} className="size-full object-cover" draggable={false} />;
    return null;
}
