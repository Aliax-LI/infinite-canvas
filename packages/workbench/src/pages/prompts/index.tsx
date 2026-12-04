import { Search, Sparkles } from "lucide-react";
import { type UIEvent, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import { toast } from "sonner";

import { PromptMasonry } from "@workbench/components/prompts/prompt-masonry";
import { ListEmpty } from "@workbench/components/ui/list-empty";
import { usePromptList } from "@workbench/components/prompts/use-prompt-list";
import { PromptDetailDialog } from "@workbench/components/prompts/prompt-detail-dialog";
import { useCopyText } from "@workbench/hooks/use-copy-text";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { ALL_PROMPTS_OPTION, type Prompt } from "@workbench/services/api/prompts";
import { savePromptAssets } from "@workbench/services/prompt-assets";

const SKELETON_RATIOS = ["aspect-[3/4]", "aspect-square", "aspect-[4/5]", "aspect-[3/5]"];

function PromptSkeletonGrid({ count = 8 }: { count?: number }) {
    return (
        <div className="grid grid-cols-2 gap-3.5 md:grid-cols-3 xl:grid-cols-4">
            {Array.from({ length: count }, (_, index) => (
                <div key={index} className={cn("animate-pulse rounded-2xl bg-foreground/[0.06]", SKELETON_RATIOS[index % SKELETON_RATIOS.length])} />
            ))}
        </div>
    );
}

export default function PromptsPage() {
    const navigate = useNavigate();
    const [titleKeyword, setTitleKeyword] = useState("");
    const [selectedCategory, setSelectedCategory] = useState(ALL_PROMPTS_OPTION);
    const [selectedTags, setSelectedTags] = useState<string[]>([]);
    const [selectedPrompt, setSelectedPrompt] = useState<Prompt | null>(null);
    const copyText = useCopyText();
    const { query, items: promptItems, tags: promptTags, categories: promptCategoryOptions, total: totalPrompts } = usePromptList({
        keyword: titleKeyword,
        tags: selectedTags,
        category: selectedCategory,
    });

    useEffect(() => {
        if (query.isError) {
            console.error("[提示词] 读取列表失败", query.error);
            toast.error("获取提示词失败", workbenchMessageOptions.error);
        }
    }, [query.error, query.isError]);

    const toggleTag = (tag: string) => {
        if (tag === ALL_PROMPTS_OPTION) {
            setSelectedTags([]);
            return;
        }
        setSelectedTags((current) => (current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag]));
    };

    const savePromptAsset = async (item: Prompt) => {
        try {
            const result = await savePromptAssets(item);
            if (result.imageFailed) toast.warning("文本已加入，封面图片暂时无法保存。", workbenchMessageOptions.warning);
            else toast.success("已加入我的资产", workbenchMessageOptions.success);
        } catch (error) {
            console.error("[提示词] 加入资产失败", error);
            toast.error("暂时无法保存素材，请重试。", workbenchMessageOptions.error);
        }
    };

    const trySameStyle = (item: Prompt) => {
        navigate(`/create?prompt=${encodeURIComponent(item.prompt)}&type=image`);
    };

    const handleListScroll = (event: UIEvent<HTMLDivElement>) => {
        const target = event.currentTarget;
        if (query.hasNextPage && !query.isFetchingNextPage && target.scrollTop + target.clientHeight >= target.scrollHeight - 280) void query.fetchNextPage();
    };

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
            <main className="min-h-0 flex-1 overflow-y-auto bg-gradient-to-b from-background via-background to-muted/40 dark:to-muted/20" onScroll={handleListScroll}>
                <div className="sticky top-0 z-10 border-b border-border/50 bg-background/85 backdrop-blur-xl">
                    <div className="mx-auto max-w-[1440px] px-4 py-3.5 sm:px-6">
                        <div className="flex flex-wrap items-center gap-3">
                            <div className="flex items-center gap-2">
                                <Sparkles className="size-4 text-foreground/80" />
                                <h1 className="text-base font-semibold tracking-tight">灵感素材</h1>
                                <span className="rounded-full bg-foreground/[0.06] px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground">
                                    {query.isFetching && !query.isFetchingNextPage ? "更新中…" : totalPrompts}
                                </span>
                            </div>
                            <div className="ml-auto flex w-full items-center gap-2 sm:w-auto">
                                <label className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full bg-foreground/[0.045] px-3.5 transition-colors focus-within:bg-foreground/[0.07] sm:w-64 sm:flex-none">
                                    <Search aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                                    <input
                                        value={titleKeyword}
                                        onChange={(event) => setTitleKeyword(event.target.value)}
                                        aria-label="搜索灵感提示词"
                                        placeholder="搜索灵感、风格或标签"
                                        className="h-full min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground/75 outline-none"
                                    />
                                </label>
                                <Select value={selectedCategory} onValueChange={setSelectedCategory}>
                                    <SelectTrigger className="h-9 w-36 shrink-0 rounded-full border-0 bg-foreground/[0.045] px-3.5 text-xs shadow-none hover:bg-foreground/[0.07] sm:w-40">
                                        <SelectValue placeholder="全部来源" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {promptCategoryOptions.map((option) => (
                                            <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>
                        {promptTags.length > 1 && (
                            <div className="hide-scrollbar mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5" role="group" aria-label="标签筛选">
                                {promptTags.map((tag) => {
                                    const active = tag === ALL_PROMPTS_OPTION ? selectedTags.length === 0 : selectedTags.includes(tag);
                                    return (
                                        <button
                                            key={tag}
                                            type="button"
                                            aria-pressed={active}
                                            onClick={() => toggleTag(tag)}
                                            className={cn(
                                                "shrink-0 cursor-pointer rounded-full px-3 py-1 text-xs transition",
                                                active
                                                    ? "bg-foreground font-medium text-background"
                                                    : "bg-foreground/[0.045] text-muted-foreground hover:bg-foreground/[0.09] hover:text-foreground",
                                            )}
                                        >
                                            {tag === ALL_PROMPTS_OPTION ? "全部" : tag}
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>

                <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
                    <section className="min-w-0">
                        {query.isLoading && !promptItems.length ? (
                            <PromptSkeletonGrid count={8} />
                        ) : (
                            <>
                                {promptItems.length > 0 ? (
                                    <PromptMasonry
                                        items={promptItems}
                                        onOpen={setSelectedPrompt}
                                        onCopy={(item) => copyText(item.prompt, "提示词已复制")}
                                        onSave={(item) => void savePromptAsset(item)}
                                        onUse={trySameStyle}
                                    />
                                ) : (
                                    <ListEmpty className="py-20" text="没有找到匹配的灵感素材" />
                                )}
                                {query.isFetchingNextPage && <div className="mt-4"><PromptSkeletonGrid count={4} /></div>}
                            </>
                        )}
                        <div className="mt-8 pb-4 text-center text-xs text-muted-foreground/80">
                            {query.isFetchingNextPage ? "加载中…" : query.hasNextPage ? "继续向下滚动发现更多灵感" : promptItems.length > 0 ? "已经到底了" : null}
                        </div>
                    </section>
                </div>
            </main>

            <PromptDetailDialog
                prompt={selectedPrompt}
                onClose={() => setSelectedPrompt(null)}
                onCopy={(prompt) => copyText(prompt, "提示词已复制")}
                onSaveAsset={savePromptAsset}
            />
        </div>
    );
}
