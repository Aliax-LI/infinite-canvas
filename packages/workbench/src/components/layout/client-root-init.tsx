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
    SUB2API_EMBED_AGENT_KEY_NAME,
    SUB2API_EMBED_IMAGE_KEY_NAME,
    Sub2ApiRequestError,
    findSub2ApiEmbedKeys,
    listSub2ApiGroups,
    parseSub2ApiEmbedSearchParams,
    provisionSub2ApiRoleKey,
    resolveSub2ApiRoleGroupIds,
    suggestSub2ApiRoleGroupIds,
    withSub2ApiProvisionLock,
    type Sub2ApiEmbedDefaults,
    type Sub2ApiGroup,
    type Sub2ApiKeyRecord,
} from "@workbench/services/api/sub2api";
import { channels } from "@workbench/services/channels/runtime";
import { createModelChannel, createModelGroup, findImportedSub2ApiKeys, importSub2ApiChannel } from "@workbench/stores/use-config-store";
import { useThemeStore } from "@workbench/stores/use-theme-store";

type Sub2ApiGroupPickerState = {
    srcHost: string;
    sessionToken: string;
    defaults: Sub2ApiEmbedDefaults;
    groups: Sub2ApiGroup[];
    imageGroupId: number | undefined;
    agentGroupId: number | undefined;
    existingImageKey?: Sub2ApiKeyRecord;
    existingAgentKey?: Sub2ApiKeyRecord;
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

let handledEmbedBootSignature = "";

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

    const fetchGroupModels = useCallback(async (baseUrl: string, apiKey: string) => {
        try {
            const tempChannel = createModelChannel({ baseUrl });
            const tempGroup = createModelGroup({ apiKey, hasApiKey: true });
            return await channels.listModels(tempChannel, tempGroup, "openai");
        } catch {
            return [];
        }
    }, []);

    const provisionAndImportSub2Api = useCallback(async (params: {
        srcHost: string;
        sessionToken: string;
        defaults: Sub2ApiEmbedDefaults;
        groups?: Sub2ApiGroup[];
        imageGroupId: number;
        agentGroupId: number;
        existingImageKey?: Sub2ApiKeyRecord;
        existingAgentKey?: Sub2ApiKeyRecord;
    }) => {
        const baseUrl = params.srcHost.trim().replace(/\/+$/, "");
        const localKeys = findImportedSub2ApiKeys(params.srcHost);
        const imageGroupName = params.groups?.find((item) => item.id === params.imageGroupId)?.name?.trim() || params.existingImageKey?.group?.name?.trim();
        const agentGroupName = params.groups?.find((item) => item.id === params.agentGroupId)?.name?.trim() || params.existingAgentKey?.group?.name?.trim();
        const [imageApiKey, agentApiKey] = await Promise.all([
            provisionSub2ApiRoleKey(params.srcHost, params.sessionToken, {
                keyName: SUB2API_EMBED_IMAGE_KEY_NAME,
                groupId: params.imageGroupId,
                existing: params.existingImageKey,
                localApiKey: localKeys.imageApiKey,
            }),
            provisionSub2ApiRoleKey(params.srcHost, params.sessionToken, {
                keyName: SUB2API_EMBED_AGENT_KEY_NAME,
                groupId: params.agentGroupId,
                existing: params.existingAgentKey,
                localApiKey: localKeys.agentApiKey,
            }),
        ]);
        const [imageModels, agentModels] = await Promise.all([
            fetchGroupModels(baseUrl, imageApiKey),
            fetchGroupModels(baseUrl, agentApiKey),
        ]);
        const result = await importSub2ApiChannel({
            baseUrl,
            imageGroup: { name: imageGroupName, apiKey: imageApiKey, modelNames: imageModels },
            agentGroup: { name: agentGroupName, apiKey: agentApiKey, modelNames: agentModels },
            defaults: params.defaults,
        });
        if (result.status === "created") toast.success(result.ready ? `已自动接入「${result.channelName}」（生图 + AI 助手）` : `已导入渠道「${result.channelName}」`, workbenchMessageOptions.success);
        else if (result.status === "updated") toast.success(result.ready ? `已更新「${result.channelName}」（生图 + AI 助手）` : `已更新渠道「${result.channelName}」`, workbenchMessageOptions.success);
        else if (result.status === "missing-base-url") toast.error("链接中缺少服务地址。", workbenchMessageOptions.error);
        else toast.error("链接中的服务地址无效，需要以 http:// 或 https:// 开头。", workbenchMessageOptions.error);
    }, [fetchGroupModels]);

    const runSub2ApiImport = useCallback(async (
        srcHost: string,
        sessionToken: string,
        defaults: Sub2ApiEmbedDefaults,
        urlGroups: { imageGroupId?: number; agentGroupId?: number },
    ) => {
        const loadingId = toast.loading("正在导入 Sub2API 生图与 AI 助手渠道…");
        try {
            await withSub2ApiProvisionLock(srcHost, async () => {
                const localKeys = findImportedSub2ApiKeys(srcHost);
                const [groups, existing] = await Promise.all([
                    listSub2ApiGroups(srcHost, sessionToken).catch(() => [] as Sub2ApiGroup[]),
                    findSub2ApiEmbedKeys(srcHost, sessionToken, localKeys),
                ]);
                const { imageGroupId: resolvedImageGroupId, agentGroupId: resolvedAgentGroupId } = resolveSub2ApiRoleGroupIds({
                    groups,
                    url: urlGroups,
                    existingImageKey: existing.imageKey,
                    existingAgentKey: existing.agentKey,
                });

                if (resolvedImageGroupId != null && resolvedAgentGroupId != null) {
                    await provisionAndImportSub2Api({
                        srcHost,
                        sessionToken,
                        defaults,
                        groups,
                        imageGroupId: resolvedImageGroupId,
                        agentGroupId: resolvedAgentGroupId,
                        existingImageKey: existing.imageKey,
                        existingAgentKey: existing.agentKey,
                    });
                    return;
                }

                if (groups.length >= 1) {
                    const suggested = suggestSub2ApiRoleGroupIds(groups, {
                        imageGroupId: resolvedImageGroupId,
                        agentGroupId: resolvedAgentGroupId,
                    });
                    toast.dismiss(loadingId);
                    setGroupPicker({
                        srcHost,
                        sessionToken,
                        defaults,
                        groups,
                        imageGroupId: suggested.imageGroupId,
                        agentGroupId: suggested.agentGroupId,
                        existingImageKey: existing.imageKey,
                        existingAgentKey: existing.agentKey,
                    });
                    return;
                }

                toast.error("未能获取可用分组，请在 Sub2API 中手动创建密钥后导入。", workbenchMessageOptions.error);
            });
        } catch (error) {
            if (error instanceof Sub2ApiRequestError && error.code === "SUB2API_EMBED_KEY_EXISTS") {
                toast.error("已存在「无限画布」相关密钥但无法读取明文，请在渠道设置中手动填写。", workbenchMessageOptions.error);
                return;
            }
            toast.error(error instanceof Sub2ApiRequestError ? error.message : "Sub2API 渠道导入失败，请重试。", workbenchMessageOptions.error);
        } finally {
            toast.dismiss(loadingId);
        }
    }, [provisionAndImportSub2Api]);

    const confirmGroupPick = async () => {
        if (!groupPicker?.imageGroupId || !groupPicker?.agentGroupId) {
            toast.warning("请分别为生图和 AI 助手选择分组。", workbenchMessageOptions.warning);
            return;
        }
        setGroupSubmitting(true);
        const loadingId = toast.loading("正在导入 Sub2API 生图与 AI 助手渠道…");
        try {
            await withSub2ApiProvisionLock(groupPicker.srcHost, () => provisionAndImportSub2Api({
                srcHost: groupPicker.srcHost,
                sessionToken: groupPicker.sessionToken,
                defaults: groupPicker.defaults,
                groups: groupPicker.groups,
                imageGroupId: groupPicker.imageGroupId!,
                agentGroupId: groupPicker.agentGroupId!,
                existingImageKey: groupPicker.existingImageKey,
                existingAgentKey: groupPicker.existingAgentKey,
            }));
            setGroupPicker(null);
        } catch (error) {
            if (error instanceof Sub2ApiRequestError && error.code === "SUB2API_EMBED_KEY_EXISTS") {
                toast.error("已存在「无限画布」相关密钥但无法读取明文，请在渠道设置中手动填写。", workbenchMessageOptions.error);
            } else {
                toast.error(error instanceof Sub2ApiRequestError ? error.message : "Sub2API 渠道导入失败，请重试。", workbenchMessageOptions.error);
            }
        } finally {
            toast.dismiss(loadingId);
            setGroupSubmitting(false);
        }
    };

    useEffect(() => {
        const bootSearch = initialSearchRef.current ?? window.location.search;
        if (handledEmbedParams.current || (bootSearch && handledEmbedBootSignature === bootSearch)) return;
        const searchParams = new URLSearchParams(bootSearch);
        const srcHost = searchParams.get("src_host") || searchParams.get("srcHost");
        const sessionToken = searchParams.get("token");

        if (srcHost && sessionToken) {
            handledEmbedParams.current = true;
            handledEmbedBootSignature = bootSearch;
            const embed = parseSub2ApiEmbedSearchParams(searchParams);
            applyEmbedPreferences(searchParams);
            stripSearchParams(embed.stripKeys);
            void runSub2ApiImport(srcHost, sessionToken, embed.defaults, {
                imageGroupId: embed.imageGroupId,
                agentGroupId: embed.agentGroupId,
            });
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
                            请分别为「生图」和「AI 助手」选择分组，系统将自动创建或绑定对应密钥并拉取可用模型。
                        </p>
                        <div className="mt-4 space-y-3.5">
                            <div className="space-y-1.5">
                                <label className="text-xs font-medium text-foreground">生图分组</label>
                                <Select
                                    value={groupPicker?.imageGroupId != null ? String(groupPicker.imageGroupId) : ""}
                                    onValueChange={(value) => setGroupPicker((current) => (current ? { ...current, imageGroupId: Number(value) } : current))}
                                >
                                    <SelectTrigger className="w-full" aria-label="生图分组">
                                        <SelectValue placeholder="请选择生图分组" />
                                    </SelectTrigger>
                                    <SelectContent className="z-[1100]">
                                        {groupPicker?.groups.map((group) => (
                                            <SelectItem key={group.id} value={String(group.id)}>
                                                {group.name?.trim() || `分组 #${group.id}`}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                                <p className="text-[11px] text-muted-foreground">用于创建/绑定「{SUB2API_EMBED_IMAGE_KEY_NAME}」密钥（推荐 GPT 生图，默认 gpt-image-2）。</p>
                            </div>
                            <div className="space-y-1.5">
                                <label className="text-xs font-medium text-foreground">AI 助手分组</label>
                                <Select
                                    value={groupPicker?.agentGroupId != null ? String(groupPicker.agentGroupId) : ""}
                                    onValueChange={(value) => setGroupPicker((current) => (current ? { ...current, agentGroupId: Number(value) } : current))}
                                >
                                    <SelectTrigger className="w-full" aria-label="AI 助手分组">
                                        <SelectValue placeholder="请选择 AI 助手分组" />
                                    </SelectTrigger>
                                    <SelectContent className="z-[1100]">
                                        {groupPicker?.groups.map((group) => (
                                            <SelectItem key={group.id} value={String(group.id)}>
                                                {group.name?.trim() || `分组 #${group.id}`}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                                <p className="text-[11px] text-muted-foreground">用于创建/绑定「{SUB2API_EMBED_AGENT_KEY_NAME}」密钥（推荐 GPT Plus(特惠分组)，默认 gpt-6.1-sol）。</p>
                            </div>
                        </div>
                        <div className="mt-5 flex justify-end gap-2">
                            <Button type="button" variant="outline" size="sm" disabled={groupSubmitting} onClick={() => setGroupPicker(null)}>取消</Button>
                            <Button type="button" size="sm" disabled={groupSubmitting} onClick={() => void confirmGroupPick()}>
                                确认并导入
                            </Button>
                        </div>
                    </Dialog.Content>
                </Dialog.Portal>
            </Dialog.Root>
        </>
    );
}
