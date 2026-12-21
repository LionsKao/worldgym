// 同源 API 入口（/api/*）：透過 Cloudflare Pages Service Binding（變數名 API -> worldgym-api）
// 零網路跳數直連後端 Worker，省掉跨網域 TLS 握手與所有 POST（如 /queryClasses）的 CORS OPTIONS preflight。
// 海外 IP 與爬蟲路徑白名單（worker/src/crawlers.js 的 isRequestAllowed）在查快取與轉發前先嚴格執行，
// 確保海外爬蟲仍只能碰唯讀白名單路徑（/filterOptions、/issueToken、/queryClasses），不會進到快取或其他端點。
// 唯讀公開 GET 端點額外接上 Pages 的 caches.default 邊緣共用快取（不同使用者共用），其餘請求一律原樣透傳。
import { isRequestAllowed } from "../../worker/src/crawlers.js";

const NO_QUERY_CACHE_PATHS = new Set(["/filterOptions", "/ads", "/publicSearchStats", "/publicFavoriteStats", "/publicReminderStats", "/publicVoiceStats"]);
const YEAR_MONTH_CACHE_PATHS = new Set(["/publicTeacherStats", "/publicCourseStats", "/publicBranchStats"]);

function buildEdgeCacheKey(url, workerPath) {
  if (NO_QUERY_CACHE_PATHS.has(workerPath)) {
    return new Request(`${url.origin}/_api_cache/v1${workerPath}`, { method: "GET" });
  }
  if (YEAR_MONTH_CACHE_PATHS.has(workerPath)) {
    const params = new URLSearchParams();
    const year = url.searchParams.get("year");
    const month = url.searchParams.get("month");
    if (year) params.set("year", year);
    if (month) params.set("month", month);
    const qs = params.toString();
    return new Request(`${url.origin}/_api_cache/v1${workerPath}${qs ? `?${qs}` : ""}`, { method: "GET" });
  }
  return null;
}

function stripCorsAndVary(headers) {
  const out = new Headers(headers);
  out.delete("Vary");
  out.delete("Access-Control-Allow-Origin");
  out.delete("Access-Control-Allow-Methods");
  out.delete("Access-Control-Allow-Headers");
  out.delete("Access-Control-Max-Age");
  return out;
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const workerPath = url.pathname.replace(/^\/api(?=\/|$)/, "") || "/";
  const upstreamUrl = new URL(`${workerPath}${url.search}`, "https://worldgym-api.internal");

  // _middleware.js 對爬蟲 UA 會全站放行，這裡必須在查快取與轉發前先套用 Worker 的海外爬蟲白名單
  // （防止海外爬蟲或偽造爬蟲 UA 碰到 /api/ads、/api/public*Stats、/api/track*、/api/verifyAdminToken 等）。
  if (!isRequestAllowed({ url: upstreamUrl.href, method: request.method, headers: request.headers, cf: request.cf })) {
    return new Response("Forbidden", { status: 403 });
  }

  if (!env.API) {
    console.error("Pages Service Binding 'API' 未設定，無法轉發 /api/* 至 worldgym-api");
    return new Response(JSON.stringify({ error: "api_binding_missing" }), {
      status: 503,
      headers: { "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" },
    });
  }

  const cacheKey = request.method === "GET" ? buildEdgeCacheKey(url, workerPath) : null;

  if (cacheKey) {
    try {
      const hit = await caches.default.match(cacheKey);
      if (hit) {
        const headers = new Headers(hit.headers);
        headers.set("X-API-Cache", "HIT");
        return new Response(hit.body, { status: hit.status, headers });
      }
    } catch (e) {
      console.error("API 邊緣快取讀取失敗", workerPath, e);
    }
  }

  const upstreamReq = new Request(upstreamUrl, request);
  const res = await env.API.fetch(upstreamReq, request.cf ? { cf: request.cf } : undefined);

  if (cacheKey && res.status === 200 && (res.headers.get("Cache-Control") || "").includes("public")) {
    // 拿掉 Vary: Origin 與 CORS 標頭再存進邊緣快取（同源請求不需要 CORS，且 Vary: Origin 會干擾 caches.default 命中）。
    const cleanHeaders = stripCorsAndVary(res.headers);
    const cacheable = new Response(res.body, { status: res.status, headers: cleanHeaders });
    context.waitUntil(
      caches.default.put(cacheKey, cacheable.clone()).catch((e) => console.error("API 邊緣快取寫入失敗", workerPath, e))
    );
    const outHeaders = new Headers(cleanHeaders);
    outHeaders.set("X-API-Cache", "MISS");
    return new Response(cacheable.body, { status: cacheable.status, headers: outHeaders });
  }

  return res;
}
