import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Dialog } from "radix-ui";
import { X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";

import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { usePromptSourceScheduler } from "@workbench/hooks/use-prompt-source-scheduler";
import { ensurePluginsLoaded } from "@workbench/lib/plugins/manager";
import {
    Sub2ApiRequestError,
    createSub2ApiKey,
    findSub2ApiEmbedKey,
    listSub2ApiGroups,
    parseSub2ApiEmbedSearchParams,
    provisionSub2ApiGatewayKey,
    sub2ApiKeyHasGroup,
    suggestSub2ApiGroupId,
    updateSub2ApiKeyGroup,
    type Sub2ApiEmbedDefaults,
    type Sub2ApiGroup,
} from "@workbench/services/api/sub2api";
import { channels } from "@workbench/services/channels/runtime";
import { createModelChannel, createModelGroup, findImportedChannelApiKey, importSub2ApiChannel } from "@workbench/stores/use-config-store";
import { useThemeStore } from "@workbench/stores/use-theme-store";

type Sub2ApiGroupPickerState = {
    srcHost: string;
    sessionToken: string;
    defaults: Sub2ApiEmbedDefaults;
    groups: Sub2ApiGroup[];
    groupId: number | undefined;
    /** 已有「无限画布」Key 但未绑分组时，确认后 PUT 更新 */
    existingKeyId?: number;
};

function applyEmbedPreferences(searchParams: URLSearchParams) {
    const theme = searchParams.get("theme");
    if (theme === "light" || theme === "dark") useThemeStore.getState().setTheme(theme);
}

function stripSearchParams(keys: string[]) {
    const current = new URLSearchParams(window.location.search);
    for (const key of keys) current.delete(key);
    window.history.replaceState(null, "", `${window.location.pathname}${current.size ? `?${current}` : ""}${window.location.hash}`);
}

export function ClientRootInit({ children }: { children: ReactNode }) {
    const initialSearchRef = useRef<string | null>(null);
    if (initialSearchRef.current === null && typeof window !== "undefined") {
        initialSearchRef.current = window.location.search;
    }
    const handledEmbedParams = useRef(false);
    const [groupPicker, setGroupPicker] = useState<Sub2ApiGroupPickerState | null>(null);
    const [groupSubmitting, setGroupSubmitting] = useState(false);

    usePromptSourceScheduler();
    useEffect(() => { void ensurePluginsLoaded().catch((error) => console.error("[plugins] startup failed", error)); }, []);

    const finishSub2ApiImport = useCallback(async (srcHost: string, gatewayKey: string, defaults: Sub2ApiEmbedDefaults) => {
        const baseUrl = srcHost.trim().replace(/\/+$/, "");
        let modelNames: string[] = [];
        try {
            const tempChannel = createModelChannel({ baseUrl });
            const tempGroup = createModelGroup({ apiKey: gatewayKey, hasApiKey: true });
            modelNames = [...new Set(await channels.listModels(tempChannel, tempGroup, "openai"))];
        } catch {
            modelNames = [];
        }
        const result = await importSub2ApiChannel({ baseUrl, apiKey: gatewayKey, modelNames, defaults });
        if (result.status === "created") toast.success(result.ready ? `已自动接入「${result.channelName}」，直接输入画面即可生图` : `已导入渠道「${result.channelName}」`, workbenchMessageOptions.success);
        else if (result.status === "updated") toast.success(result.ready ? `已更新「${result.channelName}」，直接输入画面即可生图` : `已更新渠道「${result.channelName}」`, workbenchMessageOptions.success);
        else if (result.status === "missing-base-url") toast.error("链接中缺少服务地址。", workbenchMessageOptions.error);
        else toast.error("链接中的服务地址无效，需要以 http:// 或 https:// 开头。", workbenchMessageOptions.error);
    }, []);

    const openGroupPicker = useCallback(
        (payload: Omit<Sub2ApiGroupPickerState, "groups" | "groupId"> & { groups: Sub2ApiGroup[]; urlGroupId?: number }) => {
            setGroupPicker({
                ...payload,
                groupId: suggestSub2ApiGroupId(payload.groups, payload.urlGroupId),
            });
        },
        [],
    );

    const runSub2ApiImport = useCallback(async (srcHost: string, sessionToken: string, defaults: Sub2ApiEmbedDefaults, urlGroupId?: number) => {
        const localApiKey = findImportedChannelApiKey(srcHost);
        const loadingId = toast.loading("正在导入 Sub2API 渠道配置…");
        try {
            let groups: Sub2ApiGroup[] = [];
            try {
                groups = await listSub2ApiGroups(srcHost, sessionToken);
            } catch {
                groups = [];
            }

            const existing = await findSub2ApiEmbedKey(srcHost, sessionToken);
            if (existing) {
                if (!sub2ApiKeyHasGroup(existing) && groups.length >= 1) {
                    toast.dismiss(loadingId);
                    openGroupPicker({ srcHost, sessionToken, defaults, groups, urlGroupId, existingKeyId: existing.id });
                    return;
                }
                const gatewayKey = await provisionSub2ApiGatewayKey(srcHost, sessionToken, { localApiKey });
                await finishSub2ApiImport(srcHost, gatewayKey, defaults);
                return;
            }

            if (groups.length >= 1) {
                toast.dismiss(loadingId);
                openGroupPicker({ srcHost, sessionToken, defaults, groups, urlGroupId });
                return;
            }

            if (urlGroupId == null) {
                toast.error("未能获取可用分组，请在 Sub2API 中手动创建密钥后导入。", workbenchMessageOptions.error);
                return;
            }

            const gatewayKey = await createSub2ApiKey(srcHost, sessionToken, { groupId: urlGroupId });
            await finishSub2ApiImport(srcHost, gatewayKey, defaults);
        } catch (error) {
            if (error instanceof Sub2ApiRequestError && error.code === "SUB2API_EMBED_KEY_EXISTS") {
                toast.error("已存在「无限画布」密钥但无法读取明文，请在渠道设置中手动填写。", workbenchMessageOptions.error);
                return;
            }
            toast.error(error instanceof Sub2ApiRequestError ? error.message : "Sub2API 渠道导入失败，请重试。", workbenchMessageOptions.error);
        } finally {
            toast.dismiss(loadingId);
        }
    }, [finishSub2ApiImport, openGroupPicker]);

    const confirmGroupPick = async () => {
        if (!groupPicker?.groupId) {
            toast.warning("请先选择一个分组。", workbenchMessageOptions.warning);
            return;
        }
        setGroupSubmitting(true);
        const loadingId = toast.loading("正在导入 Sub2API 渠道配置…");
        try {
            let gatewayKey: string;
            if (groupPicker.existingKeyId) {
                await updateSub2ApiKeyGroup(groupPicker.srcHost, groupPicker.sessionToken, groupPicker.existingKeyId, groupPicker.groupId);
                const localApiKey = findImportedChannelApiKey(groupPicker.srcHost);
                gatewayKey = await provisionSub2ApiGatewayKey(groupPicker.srcHost, groupPicker.sessionToken, { localApiKey });
            } else {
                gatewayKey = await createSub2ApiKey(groupPicker.srcHost, groupPicker.sessionToken, { groupId: groupPicker.groupId });
            }
            await finishSub2ApiImport(groupPicker.srcHost, gatewayKey, groupPicker.defaults);
            setGroupPicker(null);
        } catch (error) {
            toast.error(error instanceof Sub2ApiRequestError ? error.message : "Sub2API 渠道导入失败，请重试。", workbenchMessageOptions.error);
        } finally {
            toast.dismiss(loadingId);
            setGroupSubmitting(false);
        }
    };

    useEffect(() => {
        if (handledEmbedParams.current) return;
        const searchParams = new URLSearchParams(initialSearchRef.current ?? window.location.search);
        const srcHost = searchParams.get("src_host") || searchParams.get("srcHost");
        const sessionToken = searchParams.get("token");

        if (srcHost && sessionToken) {
            handledEmbedParams.current = true;
            const embed = parseSub2ApiEmbedSearchParams(searchParams);
            applyEmbedPreferences(searchParams);
            stripSearchParams(embed.stripKeys);
            void runSub2ApiImport(srcHost, sessionToken, embed.defaults, embed.groupId);
            return;
        }

        const theme = searchParams.get("theme");
        if (theme === "light" || theme === "dark") {
            handledEmbedParams.current = true;
            useThemeStore.getState().setTheme(theme);
            stripSearchParams(["theme"]);
        }
    }, [runSub2ApiImport]);

    return (
        <>
            {children}
            <Dialog.Root open={Boolean(groupPicker)} onOpenChange={(open) => { if (!open && !groupSubmitting) setGroupPicker(null); }}>
                <Dialog.Portal>
                    <Dialog.Overlay className="fixed inset-0 z-[1000] bg-black/45" />
                    <Dialog.Content aria-describedby={undefined} className="workbench-dialog fixed top-1/2 left-1/2 z-[1000] w-[calc(100%-16px)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl bg-(--workbench-elevated-panel) p-5 text-(--workbench-elevated-text) shadow-xl outline-none">
                        <Dialog.Close disabled={groupSubmitting} aria-label="关闭" className="absolute right-3 top-3 grid size-8 cursor-pointer place-items-center rounded text-current/50 transition hover:bg-muted hover:text-current disabled:opacity-40">
                            <X aria-hidden className="size-4" />
                        </Dialog.Close>
                        <Dialog.Title className="pr-8 text-base font-semibold">选择 Sub2API 分组</Dialog.Title>
                        <p className="mt-2 text-sm text-muted-foreground">
                            {groupPicker?.existingKeyId
                                ? "检测到已有的「无限画布」密钥尚未绑定分组，请选择要绑定的分组。"
                                : "请选择用于创建「无限画布」密钥的分组，创建后将自动拉取可用模型。"}
                        </p>
                        <div className="mt-4">
                            <Select
                                value={groupPicker?.groupId != null ? String(groupPicker.groupId) : ""}
                                onValueChange={(value) => setGroupPicker((current) => (current ? { ...current, groupId: Number(value) } : current))}
                            >
                                <SelectTrigger className="w-full">
                                    <SelectValue placeholder="请选择分组" />
                                </SelectTrigger>
                                <SelectContent className="z-[1100]">
                                    {groupPicker?.groups.map((group) => (
                                        <SelectItem key={group.id} value={String(group.id)}>
                                            {group.name?.trim() || `分组 #${group.id}`}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="mt-5 flex justify-end gap-2">
                            <Button type="button" variant="outline" size="sm" disabled={groupSubmitting} onClick={() => setGroupPicker(null)}>取消</Button>
                            <Button type="button" size="sm" disabled={groupSubmitting} onClick={() => void confirmGroupPick()}>
                                {groupPicker?.existingKeyId ? "确认绑定并导入" : "确认创建并导入"}
                            </Button>
                        </div>
                    </Dialog.Content>
                </Dialog.Portal>
            </Dialog.Root>
        </>
    );
}
