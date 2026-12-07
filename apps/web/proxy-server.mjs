import { createServer } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const HOP_HEADERS = new Set([
    "host",
    "origin",
    "referer",
    "connection",
    "keep-alive",
    "transfer-encoding",
    "upgrade",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "content-length",
    "accept-encoding",
]);

const STRIP_RESPONSE_HEADERS = new Set([
    "cross-origin-resource-policy",
    "cross-origin-embedder-policy",
    "cross-origin-opener-policy",
    "content-security-policy",
    "x-frame-options",
    "content-encoding",
    "set-cookie",
]);

const DEFAULT_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const port = Number(process.env.PORT || 3001);

createServer(async (req, res) => {
    const rawPath = (req.url || "").replace(/^\/+__proxy\/+|^\/+/, "");
    const match = rawPath.match(/^(https?)\/([^/?#]+)(.*)$/i);
    if (!match) {
        res.statusCode = 400;
        res.end("Invalid proxy target");
        return;
    }
    const targetUrl = `${match[1].toLowerCase()}://${match[2]}${match[3] || "/"}`;
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
        const lower = key.toLowerCase();
        if (!value || HOP_HEADERS.has(lower) || lower.startsWith("sec-fetch-") || lower.startsWith("cf-") || lower.startsWith("x-forwarded-")) continue;
        headers.set(key, Array.isArray(value) ? value.join(", ") : value);
    }
    const ua = headers.get("user-agent") || "";
    if (!ua || /^(curl|node|undici)/i.test(ua)) headers.set("user-agent", DEFAULT_UA);

    const method = (req.method || "GET").toUpperCase();
    const hasBody = method !== "GET" && method !== "HEAD";
    try {
        const chunks = [];
        if (hasBody) {
            for await (const chunk of req) chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
        }
        const upstream = await fetch(targetUrl, {
            method,
            headers,
            body: hasBody ? Buffer.concat(chunks) : undefined,
            redirect: "follow",
        });
        res.statusCode = upstream.status;
        upstream.headers.forEach((value, key) => {
            const lower = key.toLowerCase();
            if (HOP_HEADERS.has(lower) || STRIP_RESPONSE_HEADERS.has(lower)) return;
            res.setHeader(key, value);
        });
        if (!upstream.body) {
            res.end();
            return;
        }
        await pipeline(Readable.fromWeb(upstream.body), res);
    } catch (error) {
        if (!res.headersSent) {
            res.statusCode = 502;
            res.setHeader("Content-Type", "text/plain; charset=utf-8");
            res.end(error instanceof Error ? error.message : "Proxy request failed");
        } else if (!res.writableEnded) {
            res.destroy();
        }
    }
}).listen(port, "0.0.0.0");
