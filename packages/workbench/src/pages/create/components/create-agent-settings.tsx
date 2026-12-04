import { useState } from "react";
import { Settings2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@infinite-canvas/plugin-sdk/ui/popover";
import { Switch } from "@infinite-canvas/plugin-sdk/ui/switch";
import { cn } from "@infinite-canvas/plugin-sdk/ui/utils";
import type { AgentModelSettings, ReasoningEffort } from "@infinite-canvas/shared/model-execution";
import { reasoningEffortLabel } from "@workbench/components/text-settings-panel";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { findGroupModel, updateChannels, useConfigStore } from "@workbench/stores/use-config-store";

const CONTEXT_PRESETS = [
    { label: "200K", value: 200000 },
    { label: "1M", value: 1000000 },
] as const;

/** Agent 模式的上下文上限与自动压缩设置，保存在所选文本模型上。 */
export function CreateAgentSettings() {
    const config = useConfigStore((state) => state.config);
    const target = findGroupModel(config, config.textModel);
    const settings = target?.model?.agentSettings;
    const [draft, setDraft] = useState<string | null>(null);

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

    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-8 shrink-0 rounded-full text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
                    aria-label="AI 助手设置"
                    title="思考层级、上下文上限与自动压缩"
                    disabled={!target?.model}
                >
                    <Settings2 className="size-3.5" />
                </Button>
            </PopoverTrigger>
            <PopoverContent side="top" align="start" sideOffset={8} className="w-[290px] space-y-3 rounded-2xl p-3.5">
                <div className="space-y-1.5">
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
                                    onClick={() => update({ reasoningEffort: value })}
                                    className={cn(
                                        "h-7 cursor-pointer truncate rounded-md px-1 text-[11.5px] transition",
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

                <div className="space-y-1.5 border-t border-border/60 pt-2.5">
                    <div className="flex items-center justify-between gap-2">
                        <label htmlFor="create-agent-context-window" className="text-[11.5px] font-medium text-muted-foreground">上下文上限</label>
                        <div className="flex items-center gap-1" translate="no">
                            {CONTEXT_PRESETS.map((preset) => {
                                const active = settings?.contextWindow === preset.value;
                                return (
                                    <button
                                        key={preset.label}
                                        type="button"
                                        onClick={() => {
                                            setDraft(null);
                                            update({ contextWindow: preset.value });
                                        }}
                                        className={cn(
                                            "cursor-pointer rounded-md px-1.5 py-0.5 text-[11px] tabular-nums transition",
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
                            value={draft ?? settings?.contextWindow ?? ""}
                            placeholder="未设置（不自动压缩）"
                            className="h-full min-w-0 flex-1 bg-transparent tabular-nums outline-none placeholder:text-muted-foreground/75 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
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
                    <p className="text-[11px] leading-4 text-muted-foreground/80">达到上限 80% 时自动压缩较早对话，保留最近两轮原文。</p>
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-2.5">
                    <span className="text-[11.5px] font-medium text-muted-foreground">自动压缩</span>
                    <Switch
                        size="sm"
                        aria-label="自动压缩"
                        checked={Boolean(settings?.contextWindow) && settings?.autoCompact !== false}
                        disabled={!settings?.contextWindow}
                        onCheckedChange={(autoCompact) => update({ autoCompact })}
                    />
                </div>
            </PopoverContent>
        </Popover>
    );
}
