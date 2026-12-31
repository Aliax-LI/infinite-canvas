export type NetworkAdapter = {
    /**
     * 决定当前入口是否展示浏览器专用代理设置。
     */
    kind: "browser" | "server";
    /**
     * 将外部地址映射到当前入口的请求路径，本地素材地址保持不变。
     */
    url: (url: string, mode?: "sync") => string;
    /**
     * 浏览器直连遇到跨域或网络拦截时的同源兜底代理地址。
     */
    fallbackUrl?: (url: string) => string;
};

export let network: NetworkAdapter;

export function initializeNetwork(adapter: NetworkAdapter) {
    if (network) throw new Error("NETWORK_ALREADY_INITIALIZED");
    network = adapter;
}

export const PROXY_FALLBACK_MAX_ELAPSED_MS = 15_000;

/** 优先按当前入口默认路径发起请求；浏览器直连被跨域/网络拦截时自动回退一次同源代理。 */
export async function networkFetch(url: string, init?: RequestInit, mode?: "sync"): Promise<Response> {
    const primary = network.url(url, mode);
    const startedAt = Date.now();
    try {
        return await fetch(primary, init);
    } catch (error) {
        if (init?.signal?.aborted || mode === "sync") throw error;
        const method = (init?.method || "GET").toUpperCase();
        const isReadMethod = method === "GET" || method === "HEAD";
        // 非幂等请求直连已耗时超过阈值说明已到达网关，失败多为上游首包超时断连，避免经同源代理再重发一次。
        if (!isReadMethod && Date.now() - startedAt >= PROXY_FALLBACK_MAX_ELAPSED_MS) throw error;
        const fallback = network.fallbackUrl?.(url);
        if (!fallback || fallback === primary) throw error;
        const response = await fetch(fallback, init);
        // 同源代理自身连不上上游（502/504）时保留原始网络错误，交由上层走无 CORS 外链回退。
        if (response.status === 502 || response.status === 504) {
            await response.body?.cancel();
            throw error;
        }
        return response;
    }
}
