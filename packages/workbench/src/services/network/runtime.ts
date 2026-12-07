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

/** 优先按当前入口默认路径发起请求；浏览器直连被跨域/网络拦截时自动回退一次同源代理。 */
export async function networkFetch(url: string, init?: RequestInit, mode?: "sync"): Promise<Response> {
    const primary = network.url(url, mode);
    try {
        return await fetch(primary, init);
    } catch (error) {
        if (init?.signal?.aborted || mode === "sync") throw error;
        const fallback = network.fallbackUrl?.(url);
        if (!fallback || fallback === primary) throw error;
        return await fetch(fallback, init);
    }
}
