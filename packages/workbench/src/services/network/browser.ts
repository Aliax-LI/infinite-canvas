import { normalizeLocalProxyUrl, useConfigStore } from "@workbench/stores/use-config-store";
import type { NetworkAdapter } from "./runtime";

function toSameOriginProxyUrl(url: string) {
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return url;
        if (typeof window !== "undefined" && parsed.origin === window.location.origin) return url;
        const origin = typeof window !== "undefined" ? window.location.origin : "";
        const base = (import.meta.env.BASE_URL || "/").replace(/\/?$/, "/");
        const scheme = parsed.protocol.slice(0, -1);
        return `${origin}${base}__proxy/${scheme}/${parsed.host}${parsed.pathname}${parsed.search}`;
    } catch {
        return url;
    }
}

export function createBrowserNetwork(): NetworkAdapter {
    return {
        kind: "browser",
        url(url, mode) {
            if (!/^https?:\/\//i.test(url)) return url;
            const { proxyEnabled, proxyUrl } = useConfigStore.getState().config;
            if (proxyEnabled) {
                const base = normalizeLocalProxyUrl(proxyUrl);
                if (base && !url.startsWith(`${base}/`)) {
                    return mode === "sync" ? `${base}/_sync/${encodeURIComponent(url)}` : `${base}/${url}`;
                }
            }
            return url;
        },
        fallbackUrl(url) {
            if (!/^https?:\/\//i.test(url)) return url;
            const { proxyEnabled, proxyUrl } = useConfigStore.getState().config;
            if (proxyEnabled && normalizeLocalProxyUrl(proxyUrl)) return url;
            return toSameOriginProxyUrl(url);
        },
    };
}
