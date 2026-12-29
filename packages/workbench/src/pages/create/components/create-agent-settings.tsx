import { useEffect, useState } from "react";
import { Plus, Settings2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@infinite-canvas/plugin-sdk/ui/popover";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import type { AgentModelSettings, ReasoningEffort } from "@infinite-canvas/shared/model-execution";
import { reasoningEffortLabel } from "@workbench/components/text-settings-panel";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { findGroupModel, updateChannels, useConfigStore } from "@workbench/stores/use-config-store";
import {
    MAX_CREATE_AGENT_MEMORIES,
    createMemoryCategoryLabels,
    useCreateMemoryStore,
    type CreateAgentMemoryCategory,
} from "@workbench/stores/use-create-memory-store";

const CONTEXT_PRESETS = [
    { label: "200K", value: 200000 },
    { label: "1M", value: 1000000 },
] as const;

const MEMORY_CATEGORIES: CreateAgentMemoryCategory[] = ["preference", "style", "character"];

/** AI 助手设置：模型思考层级、上下文压缩、生图确认方式与跨会话创作记忆。 */
export function CreateAgentSettings() {
    const config = useConfigStore((state) => state.config);
    const target = findGroupModel(config, config.textModel);
    const settings = target?.model?.agentSettings;
    const [draft, setDraft] = useState<string | null>(null);
    const [memoryText, setMemoryText] = useState("");
    const [memoryCategory, setMemoryCategory] = useState<CreateAgentMemoryCategory>("preference");

    const memories = useCreateMemoryStore((state) => state.memories);
    const memoryEnabled = useCreateMemoryStore((state) => state.enabled);
    const loadMemories = useCreateMemoryStore((state) => state.load);
    const setMemoryEnabled = useCreateMemoryStore((state) => state.setEnabled);
    const saveMemory = useCreateMemoryStore((state) => state.saveMemory);
    const removeMemory = useCreateMemoryStore((state) => state.removeMemory);
    const clearMemories = useCreateMemoryStore((state) => state.clearMemories);

    useEffect(() => {
        void loadMemories();
    }, [loadMemories]);

    const update = (patch: Partial<AgentModelSettings>) => {
        const current = useConfigStore.getState().config;
        if (!target?.model || current.textModel !== config.textModel) return;
        const name = target.model.name;
        void updateChannels(current.channels.map((channel) => channel.id !== target.channel.id ? channel : {
            ...channel, groups: channel.groups.map((group) => group.id !== target.group.id ? group : {
                ...group, models: group.models.map((model) => model.name !== name ? model : { ...model, agentSettings: { ...model.agentSettings, ...patch } }),
            }),
        })).catch(() => toast.error("模型设置尚未保存，请检查连接后重试。", { ...workbenchMessageOptions.error, id: "create-agent-model-save" }));
    };

    const efforts: ReasoningEffort[] = target?.model?.scriptId === "gemini-text" ? ["auto", "low", "medium", "high"] : ["auto", "low", "medium", "high", "xhigh"];
    const activeEffort = settings?.reasoningEffort ?? config.reasoningEffort;

    const commit = (input: HTMLInputElement) => {
        if (Number.isFinite(input.valueAsNumber)) {
            const next = Math.max(1, Math.round(input.valueAsNumber));
            if (next !== settings?.contextWindow) update({ contextWindow: next });
        }
        setDraft(null);
    };

    const handleAddMemory = async () => {
        const content = memoryText.trim();
        if (!content) return;
        const result = await saveMemory({ content, category: memoryCategory });
        if (!result.ok) {
            toast.warning(result.message, workbenchMessageOptions.warning);
            return;
        }
        setMemoryText("");
    };

    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-8 shrink-0 rounded-full text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
                    aria-label="AI 助手设置"
                    title="助手设置、生图确认与创作记忆"
                >
                    <Settings2 className="size-3.5" />
                </Button>
            </PopoverTrigger>
            <PopoverContent side="top" align="start" sideOffset={8} className="thin-scrollbar max-h-[min(640px,var(--radix-popover-content-available-height,80dvh))] w-[min(330px,calc(100vw-24px))] space-y-3 overflow-y-auto rounded-2xl p-3.5">
                <div className={cn("space-y-1.5", !target?.model && "opacity-55")}>
                    <div className="text-[11.5px] font-medium text-muted-foreground">思考层级</div>
                    <div
                        className="grid gap-0.5 rounded-lg bg-foreground/[0.05] p-0.5"
                        style={{ gridTemplateColumns: `repeat(${efforts.length}, minmax(0, 1fr))` }}
                    >
                        {efforts.map((value) => {
                            const selected = activeEffort === value;
                            return (
                                <button
                                    key={value}
                                    type="button"
                                    disabled={!target?.model}
                                    onClick={() => update({ reasoningEffort: value })}
                                    className={cn(
                                        "h-7 cursor-pointer truncate rounded-md px-1 text-[11.5px] transition disabled:cursor-not-allowed",
                                        selected
                                            ? "bg-background font-medium text-foreground shadow-xs dark:bg-foreground/15"
                                            : "text-muted-foreground hover:text-foreground",
                                    )}
                                >
                                    {reasoningEffortLabel(value)}
                                </button>
                            );
                        })}
                    </div>
                    <p className="text-[11px] leading-4 text-muted-foreground/80">「自动」不强制发送思考参数，兼容所有网关。</p>
                </div>

                <div className={cn("space-y-1.5 border-t border-border/60 pt-2.5", !target?.model && "opacity-55")}>
                    <div className="flex items-center justify-between gap-2">
                        <label htmlFor="create-agent-context-window" className="text-[11.5px] font-medium text-muted-foreground">上下文上限</label>
                        <div className="flex items-center gap-1" translate="no">
                            {CONTEXT_PRESETS.map((preset) => {
                                const active = settings?.contextWindow === preset.value;
                                return (
                                    <button
                                        key={preset.label}
                                        type="button"
                                        disabled={!target?.model}
                                        onClick={() => {
                                            setDraft(null);
                                            update({ contextWindow: preset.value });
                                        }}
                                        className={cn(
                                            "cursor-pointer rounded-md px-1.5 py-0.5 text-[11px] tabular-nums transition disabled:cursor-not-allowed",
                                            active
                                                ? "bg-foreground font-medium text-background"
                                                : "bg-foreground/[0.05] text-muted-foreground hover:bg-foreground/[0.1] hover:text-foreground",
                                        )}
                                    >
                                        {preset.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                    <div className="flex h-7 items-center overflow-hidden rounded-lg bg-foreground/[0.05] px-2.5 text-[11.5px] text-foreground">
                        <input
                            id="create-agent-context-window"
                            type="number"
                            min={1}
                            step={1}
                            disabled={!target?.model}
                            value={draft ?? settings?.contextWindow ?? ""}
                            placeholder="未设置（不自动压缩）"
                            className="h-full min-w-0 flex-1 bg-transparent tabular-nums outline-none placeholder:text-muted-foreground/75 disabled:cursor-not-allowed [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                            onChange={(event) => {
                                const input = event.currentTarget;
                                setDraft(input.value);
                                if (!input.value && !input.validity.badInput) update({ contextWindow: undefined });
                                else if (input.valueAsNumber >= 1) update({ contextWindow: input.valueAsNumber });
                            }}
                            onBlur={(event) => commit(event.currentTarget)}
                            onKeyDown={(event) => { if (event.key === "Enter") commit(event.currentTarget); }}
                        />
                        <span className="ml-1.5 shrink-0 text-[10.5px] text-muted-foreground/75" translate="no">Token</span>
                    </div>
                    <p className="text-[11px] leading-4 text-muted-foreground/80">
                        {settings?.contextWindow
                            ? `达到上限 80%（${new Intl.NumberFormat("zh-CN").format(Math.floor(settings.contextWindow * 0.8))} Token）时自动压缩较早对话，保留最近两轮原文。`
                            : "达到上限 80% 时自动压缩较早对话，保留最近两轮原文。"}
                    </p>
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-2.5">
                    <span className="text-[11.5px] font-medium text-muted-foreground">自动压缩</span>
                    <Switch
                        size="sm"
                        aria-label="自动压缩"
                        checked={Boolean(settings?.contextWindow) && settings?.autoCompact !== false}
                        disabled={!target?.model || !settings?.contextWindow}
                        onCheckedChange={(autoCompact) => update({ autoCompact })}
                    />
                </div>

                <div className="space-y-1 border-t border-border/60 pt-2.5">
                    <div className="flex items-center justify-between gap-3">
                        <span className="text-[11.5px] font-medium text-muted-foreground">生成前手动确认</span>
                        <Switch
                            size="sm"
                            aria-label="生成前手动确认"
                            checked={Boolean(config.agentConfirmBeforeGenerate)}
                            onCheckedChange={(checked) => useConfigStore.getState().updateConfig("agentConfirmBeforeGenerate", checked)}
                        />
                    </div>
                    <p className="text-[11px] leading-4 text-muted-foreground/80">关闭时直接生图；开启后每次生图先展示参数确认卡。</p>
                </div>

                <div className="space-y-2 border-t border-border/60 pt-2.5">
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                            <span className="text-[11.5px] font-medium text-muted-foreground">创作记忆</span>
                            <span className="rounded bg-foreground/[0.06] px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                                {`${memories.length}/${MAX_CREATE_AGENT_MEMORIES}`}
                            </span>
                        </div>
                        <Switch
                            size="sm"
                            aria-label="启用创作记忆"
                            checked={memoryEnabled}
                            onCheckedChange={(checked) => void setMemoryEnabled(checked)}
                        />
                    </div>

                    <div className="space-y-1.5">
                        <div className="flex items-center gap-1">
                            {MEMORY_CATEGORIES.map((category) => (
                                <button
                                    key={category}
                                    type="button"
                                    onClick={() => setMemoryCategory(category)}
                                    className={cn(
                                        "cursor-pointer rounded-md px-2 py-0.5 text-[10.5px] transition",
                                        memoryCategory === category
                                            ? "bg-foreground font-medium text-background"
                                            : "bg-foreground/[0.05] text-muted-foreground hover:text-foreground",
                                    )}
                                >
                                    {createMemoryCategoryLabels[category]}
                                </button>
                            ))}
                        </div>
                        <div className="flex h-8 items-center gap-1 rounded-lg bg-foreground/[0.05] pl-2.5 pr-1">
                            <input
                                type="text"
                                value={memoryText}
                                placeholder="添加长期画风、角色或比例偏好…"
                                className="h-full min-w-0 flex-1 bg-transparent text-[11.5px] text-foreground outline-none placeholder:text-muted-foreground/75"
                                onChange={(event) => setMemoryText(event.target.value)}
                                onKeyDown={(event) => {
                                    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                                        event.preventDefault();
                                        void handleAddMemory();
                                    }
                                }}
                            />
                            <button
                                type="button"
                                aria-label="添加创作记忆"
                                disabled={!memoryText.trim()}
                                onClick={() => void handleAddMemory()}
                                className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground transition hover:bg-foreground/[0.08] hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                <Plus className="size-3.5" />
                            </button>
                        </div>
                    </div>

                    {memories.length === 0 ? (
                        <p className="py-1.5 text-[11px] leading-4 text-muted-foreground/75">
                            对话中提到的长期画风或角色设定会自动记住
                        </p>
                    ) : (
                        <>
                            <ul className="thin-scrollbar max-h-40 space-y-1 overflow-y-auto pr-0.5">
                                {memories.map((memory) => (
                                    <li key={memory.id} className="group flex items-start gap-2 rounded-lg bg-foreground/[0.04] px-2.5 py-1.5 text-[11.5px] leading-4">
                                        <span className="mt-0.5 shrink-0 rounded bg-foreground/[0.08] px-1 py-0.5 text-[10px] leading-none text-muted-foreground">
                                            {createMemoryCategoryLabels[memory.category]}
                                        </span>
                                        <span className="min-w-0 flex-1 break-words text-foreground/90">{memory.content}</span>
                                        <button
                                            type="button"
                                            aria-label="删除记忆"
                                            onClick={() => void removeMemory(memory.id)}
                                            className="mt-0.5 grid size-5 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground opacity-65 transition hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
                                        >
                                            <Trash2 className="size-3" />
                                        </button>
                                    </li>
                                ))}
                            </ul>
                            <div className="flex justify-end">
                                <button
                                    type="button"
                                    onClick={() => void clearMemories()}
                                    className="cursor-pointer text-[11px] text-muted-foreground transition hover:text-destructive"
                                >
                                    清空全部
                                </button>
                            </div>
                        </>
                    )}
                </div>
            </PopoverContent>
        </Popover>
    );
}
