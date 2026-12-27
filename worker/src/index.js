import { createHash, timingSafeEqual } from "node:crypto";
import { queryClasses, queryClassesCacheKey } from "./queryClasses.js";
import { runScrape, runScheduledScrape, cleanupStaleBranches } from "./scrape.js";
import { REMIND_MINUTES_OPTIONS, registerReminder, isAllowedPushEndpoint, cancelReminder, listReminders, dispatchDueReminders } from "./reminders.js";
import { monthlyNameRankingWithYears, monthlySearchTrend, favoriteStatsCombined, adStatsCombined, reminderStatsCombined, rollupAnalyticsEvents } from "./analytics.js";
import { scanForNewBranches } from "./branchScan.js";
import { ACTIVE_BRANCHES } from "./branches-seed.js";
import { isRequestAllowed } from "./crawlers.js";
import { nowTaiwanIso, taiwanMonthKey, taiwanIso, postTeamsCard, sendTeamsAlert, todayIsoTaipei, addDaysIso, ipLimitKey } from "./util.js";
import { Buffer } from "node:buffer"; // 語音搜尋：讀取音檔與轉 base64（wrangler.toml 已開 nodejs_compat）

// 網站是跨網域被呼叫，所以要自己開白名單。
// 之後如果掛了自訂網域，把新網域加進這個陣列即可。
const ALLOWED_ORIGINS = [
  "https://worldgym.pages.dev",
  "http://localhost:1069", // 本機開發（hosting/ 的 wrangler dev，埠號 1069）
  "http://127.0.0.1:1069",
  "https://worldgym-api.lions2100.workers.dev",
];

// 回傳台灣「現在」的年/月，用來當作統計報表沒帶 year/month 參數時的預設值，
// 避免用 UTC 現在時間判斷「這個月」在台灣午夜前後 8 小時內會跟資料庫實際存的月份對不起來。
function currentTaiwanYearMonth() {
  const [year, month] = taiwanMonthKey().split("-");
  return { year, month };
}

function corsHeaders(origin) {
  const headers = { "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, X-Query-Token, X-Admin-Token" };
  if (ALLOWED_ORIGINS.includes(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

// jsonText 收「已經是 JSON 的字串」（例如資料庫裡本來就存成 JSON 的欄位），不用先 parse 再 stringify 一輪。
function jsonText(text, status, origin) {
  return new Response(text, {
    status,
    headers: { "Content-Type": "application/json", "X-Content-Type-Options": "nosniff", ...corsHeaders(origin) },
  });
}
function json(data, status, origin) {
  return jsonText(JSON.stringify(data), status, origin);
}

// 給公開、不含個資的統計端點用：讓瀏覽器在 maxAge 秒內重複請求直接吃本機快取，不用再打到 Worker/D1。
// 注意這只是瀏覽器端快取：API 走 workers.dev 網域，Cloudflare 邊緣不會替 Worker 回應做共用快取，
// 所以不同使用者之間不會互相省到查詢。回應的 CORS 標頭會隨 Origin 變，必須加 Vary: Origin，
// 不然瀏覽器可能把某個來源的快取回應拿給另一個來源用。
function publicCacheable(res, maxAge) {
  res.headers.set("Cache-Control", `public, max-age=${maxAge}`);
  res.headers.set("Vary", "Origin");
  return res;
}
function jsonCached(data, status, origin, maxAge) {
  return publicCacheable(json(data, status, origin), maxAge);
}
const PUBLIC_STATS_CACHE_SECONDS = 300;

// 上面的 Cache-Control 只讓「同一個瀏覽器」省查詢；API 走 workers.dev，邊緣不會替 Worker 回應做共用快取，
// 所以不同使用者每次打開通知頁，排行與趨勢（3 個排行 + 1 個趨勢，各自合併整個月的事件明細，合計約 13～17 萬列讀取）
// 都是重新算一遍。這裡在 isolate 記憶體再快取一層（做法同 knownNamesCache）：同一個 isolate 內，
// 相同的端點與年月在 TTL 內直接回上次算好的資料。代價是排行最多再晚 5 分鐘更新（加上瀏覽器那 5 分鐘）。
// 只快取成功的結果（算失敗就丟出去、不留）；key 含使用者可控的年月，所以限制筆數、滿了先丟最舊的，避免被亂填撐大記憶體。
const STATS_ISOLATE_TTL_MS = PUBLIC_STATS_CACHE_SECONDS * 1000;
// 上限要大於「可能出現的 key 數」：年月在 rankingHandler 驗證過（今年往前 10 年 × 12 個月 × 3 個排行端點 = 360，再加 1 個趨勢），
// 這樣亂填年月也洗不掉真正在用的那幾筆；每筆只有十幾列的排行，512 筆遠不到 1MB。
const STATS_ISOLATE_MAX_ENTRIES = 512;
const STATS_YEARS_BACK = 10;
const statsIsolateCache = new Map(); // key -> { at, value }（Map 依插入順序，第一個就是最舊的）
async function cachedStats(key, compute) {
  const hit = statsIsolateCache.get(key);
  if (hit && Date.now() - hit.at < STATS_ISOLATE_TTL_MS) return hit.value;
  const value = await compute();
  statsIsolateCache.delete(key); // 重新放到最後面，順序才代表「多久前算的」
  if (statsIsolateCache.size >= STATS_ISOLATE_MAX_ENTRIES) statsIsolateCache.delete(statsIsolateCache.keys().next().value);
  statsIsolateCache.set(key, { at: Date.now(), value });
  return value;
}

// --- 防濫用限流（Workers 原生 Rate Limiting API）＋ 全站每日額度（KV）---
// 只是拉高濫用成本，不是真的能擋住所有非瀏覽器直接呼叫（見 README 相關討論），
// 所以刻意選簡單、低成本的做法，不追求密碼學等級的嚴謹。

// KV 計數器（全站每日額度，與沒有對應 ratelimits binding 時的備援）：
// 這個 key 目前的計數還沒到 limit 就 +1 並回傳 true，否則回傳 false。KV 帶 expirationTtl 自動過期，不用額外清理；
// put 用 waitUntil 不擋回應。**不是原子操作**（讀跟寫之間別的請求可以插進來，同一個 key 短時間大量寫入也可能被 KV 限速），
// 爆量時會少算，所以只能當「大致」的上限；要硬上限得改用 D1 的 UPDATE ... RETURNING 之類的原子計數。
async function takeKvQuota(env, ctx, key, limit, ttlSeconds) {
  const current = parseInt((await env.QUERY_RATE_LIMIT.get(key)) || "0", 10);
  if (current >= limit) return false;
  ctx.waitUntil(env.QUERY_RATE_LIMIT.put(key, String(current + 1), { expirationTtl: ttlSeconds }).catch((e) => console.error("KV quota put 失敗", key, e)));
  return true;
}
// 全站每日額度（留言、語音轉錄各一個）：台灣日期當 key，TTL 兩天讓它自己過期。name 是 key 前綴（message、voice）。
function takeDailyBudget(env, ctx, name, limit) {
  return takeKvQuota(env, ctx, `${name}-daily:${todayIsoTaipei()}`, limit, 172800);
}
// 每 IP 每 60 秒窗口的請求次數上限：優先走 wrangler.toml 定義的 Cloudflare Workers 原生 [[ratelimits]] binding
// （邊緣本機 <1ms 評估、背景同步，消除 KV 分鐘 bucket 每分鐘首筆 ~450ms 的跨區冷讀取，同時保有跨 isolate 限流效力）；
// 若未來 ROUTES 新增了還沒建對應 binding 的 limit 值（或測試環境未注入 binding），退回 KV 限流避免 fail-open 或 500。
// ipKey 是 util.js 的 ipLimitKey() 的結果（IPv6 以 /64 為單位），不是原始位址。
const RATE_LIMIT_BINDINGS = {
  5: "RL_5",
  10: "RL_10",
  20: "RL_20",
  30: "RL_30",
  60: "RL_60",
};
async function checkRateLimit(env, routeName, ipKey, limit, ctx) {
  const limiter = Object.hasOwn(RATE_LIMIT_BINDINGS, limit) ? env[RATE_LIMIT_BINDINGS[limit]] : null;
  if (limiter?.limit) {
    const { success } = await limiter.limit({ key: `${routeName}:${ipKey}` });
    return success;
  }
  const windowBucket = Math.floor(Date.now() / 60000);
  return takeKvQuota(env, ctx, `rl:${routeName}:${ipKey}:${windowBucket}`, limit, 90);
}

// /issueToken、/queryClasses 存取紀錄，事後才有辦法查是不是被爬蟲/腳本大量打（見 query_access_log）。
// 用 waitUntil 背景寫入，不擋回應。
function logQueryAccess(env, ctx, endpoint, ip, userAgent, rateLimited) {
  ctx.waitUntil(
    env.DB.prepare(
      "INSERT INTO query_access_log (endpoint, ip, userAgent, rateLimited, createdAt) VALUES (?, ?, ?, ?, ?)"
    ).bind(endpoint, ip, userAgent, rateLimited ? 1 : 0, nowTaiwanIso()).run().catch((e) => console.error("query_access_log 寫入失敗", e))
  );
}

// 判斷一個 IP 是不是「規律爬蟲」：算同一 IP 相鄰兩次請求間隔（秒）的變異係數
// (CV = 標準差 / 平均值)。真人點擊間隔忽長忽短，CV 通常偏大；腳本固定 sleep()
// 打法，間隔幾乎一樣，CV 會很接近 0。樣本太少時 CV 沒有意義，門檻由呼叫端控制
// （只對次數夠多的 IP 算）。回傳 null 表示樣本不足或間隔全為 0，算不出有意義的值。
function intervalCV(timestampsMs) {
  if (timestampsMs.length < 3) return null;
  const intervals = [];
  for (let i = 1; i < timestampsMs.length; i++) {
    intervals.push(timestampsMs[i] - timestampsMs[i - 1]);
  }
  const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length;
  if (mean <= 0) return null;
  const variance = intervals.reduce((a, b) => a + (b - mean) ** 2, 0) / intervals.length;
  return Math.sqrt(variance) / mean;
}

// 每月排程（見 scheduled()）清一次舊紀錄，避免這張純維運用途的表無限成長——
// /queryAccessStats 本身預設只查最近 7 天，90 天前的資料早就沒人在看，刪掉也不影響任何功能。
const QUERY_ACCESS_LOG_RETENTION_DAYS = 90;
async function cleanupOldQueryAccessLog(db) {
  const cutoff = taiwanIso(-QUERY_ACCESS_LOG_RETENTION_DAYS * 86400000);
  const res = await db.prepare("DELETE FROM query_access_log WHERE createdAt < ?").bind(cutoff).run();
  return { deleted: res.meta.changes || 0 };
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function base64urlToBytes(str) {
  const b64 = str.replace(/-/g, "+").replace(/_/g, "/").padEnd(str.length + (4 - str.length % 4) % 4, "=");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}
// 簽名 token（查詢 token 與後台 session token 共用）：格式是 base64url(payload).base64url(HMAC-SHA256)。
// 兩種 token 只差金鑰（見 hmacKey / adminSessionKey），所以簽名與驗證各只寫一份。
async function signToken(key, ttlMs, extraPayload = null) {
  const payloadBytes = new TextEncoder().encode(JSON.stringify({ exp: Date.now() + ttlMs, ...extraPayload }));
  const sig = await crypto.subtle.sign("HMAC", key, payloadBytes);
  return `${base64url(payloadBytes)}.${base64url(sig)}`;
}
// getKey 是函式而不是金鑰本身：先檢查 token 格式、解開 payload，格式不對就直接回 token_invalid，
// 不必（也不該）為了明顯無效的 token 去匯入金鑰。
async function verifyToken(getKey, token) {
  if (!token || typeof token !== "string") return { ok: false, reason: "token_invalid" };
  const parts = token.split(".");
  if (parts.length !== 2) return { ok: false, reason: "token_invalid" };
  const [payloadPart, sigPart] = parts;
  let payloadBytes, payload, sigBytes;
  try {
    payloadBytes = base64urlToBytes(payloadPart);
    payload = JSON.parse(new TextDecoder().decode(payloadBytes));
    // 簽章部分含非法字元時 atob 會丟錯，要當成無效 token（401/403），不能讓它變成 500。
    sigBytes = base64urlToBytes(sigPart);
  } catch {
    return { ok: false, reason: "token_invalid" };
  }
  const key = await getKey();
  // 要驗證的是「當初被簽名的那份原始 payload bytes」，不是 base64url 編碼後的字串本身。
  const valid = await crypto.subtle.verify("HMAC", key, sigBytes, payloadBytes);
  if (!valid) return { ok: false, reason: "token_invalid" };
  if (typeof payload.exp !== "number" || Date.now() > payload.exp) return { ok: false, reason: "token_expired" };
  return { ok: true, exp: payload.exp, payload };
}

// 快取已匯入的 CryptoKey（純記憶體物件、不含請求 I/O），同一支 isolate 不用每次簽名／驗證都重跑 importKey；
// 比對 secret 字串，若環境變數更換會自動重新匯入。
let cachedHmacKey = null; // { secret, key }
async function hmacKey(env) {
  const secret = env.QUERY_TOKEN_SECRET;
  if (cachedHmacKey && cachedHmacKey.secret === secret) return cachedHmacKey.key;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]
  );
  cachedHmacKey = { secret, key };
  return key;
}
// token 只放 exp（不綁 IP，手機網路常換 IP，綁了會誤傷正常使用者），效期 15 分鐘。
// 前端過期後會自動拿新 token 重試一次，見 script.js 的 runScheduleQuery。
async function issueQueryToken(env, ttlMs = 15 * 60 * 1000) {
  return signToken(await hmacKey(env), ttlMs);
}
function verifyQueryToken(env, token) {
  return verifyToken(() => hmacKey(env), token);
}

// --- 後台驗證：X-Admin-Token header 帶 MANUAL_SCRAPE_TOKEN ---
// 先各自雜湊成固定長度再用 timingSafeEqual 比較，不能直接 !== 字串比較——
// JS 字串比較是「比到第一個不同字元就提前返回」，理論上可被時間側channel慢慢猜出 token。
// 雜湊成固定長度也順便避開 timingSafeEqual 要求兩個 buffer 長度相同的限制。
const ADMIN_TOKEN_HEADER = "X-Admin-Token";
function constantTimeEqual(a, b) {
  // 任何一邊沒值（沒帶 header，或伺服器端的 secret 沒設／是空字串）一律不相等。
  // 以前兩邊都用 String(x ?? "") 轉成 "" 再比，「沒帶 header ＋ secret 沒設」會變成相等而放行，後台登入就 fail-open。
  if (typeof a !== "string" || typeof b !== "string" || a === "" || b === "") return false;
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}
// 登入成功後換一張有效期限的簽章 session token，之後的請求都送這張，不用每次都把真正的密碼
// 傳一次（降低密碼在網路上被送出的次數）。
// 簽章金鑰優先用獨立的高熵 secret ADMIN_SESSION_SECRET（至少 32 字元的隨機字串）：這樣 session token 就算外洩
// （token 的 payload 與簽章都看得到，攻擊者可以離線拿候選密碼算簽章比對），也猜不出登入密碼，因為金鑰跟密碼完全無關。
// 沒設（或太短）就退回舊做法——從 MANUAL_SCRAPE_TOKEN 做無鹽 SHA-256 衍生，只有密碼本身夠長夠隨機才安全，
// 保留這個後備是為了「先部署程式、再設 secret」時現有登入不會失效。兩種金鑰簽出來的 token 互相不通用，
// 所以設定／移除 ADMIN_SESSION_SECRET 會讓目前所有後台登入失效、需要重新輸入密碼（只此一次）。
// 後台端點只認 session token（isAdminRequest），原始密碼只有 /verifyAdminToken 收（isAdminLoginRequest）。
const ADMIN_SESSION_TTL_MS = 7 * 24 * 3600 * 1000; // 7 天，過期要重新輸入密碼
const ADMIN_SESSION_SECRET_MIN_LENGTH = 32;
let warnedWeakSessionSecret = false;
let cachedAdminSessionKey = null; // { seed, key }
async function adminSessionKey(env) {
  let seed;
  const secret = env.ADMIN_SESSION_SECRET;
  if (secret && secret.length >= ADMIN_SESSION_SECRET_MIN_LENGTH) {
    seed = `admin-session-v2:${secret}`;
  } else {
    // 兩個 secret 都沒設就丟錯（fetch() 會回 500，等於後台整個關著）：以前這裡會拿字串 "undefined" 當種子，
    // 任何人都能離線算出同一把金鑰、自己簽 session token。
    if (!env.MANUAL_SCRAPE_TOKEN) throw new Error("ADMIN_SESSION_SECRET 與 MANUAL_SCRAPE_TOKEN 都沒設，無法簽發或驗證後台 session");
    seed = `admin-session:${env.MANUAL_SCRAPE_TOKEN}`;
    if (secret && !warnedWeakSessionSecret) {
      warnedWeakSessionSecret = true; // 每個 isolate 只提醒一次，免得每個請求都洗 log
      console.error(`ADMIN_SESSION_SECRET 少於 ${ADMIN_SESSION_SECRET_MIN_LENGTH} 字元，已忽略、退回用 MANUAL_SCRAPE_TOKEN 衍生金鑰`);
    }
  }
  if (cachedAdminSessionKey && cachedAdminSessionKey.seed === seed) return cachedAdminSessionKey.key;
  const material = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seed));
  const key = await crypto.subtle.importKey("raw", material, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  cachedAdminSessionKey = { seed, key };
  return key;
}
// payload 記錄最初密碼登入時間 authAt：滑動換發只延長 exp、沿用原本的 authAt，
// 避免已外洩的 session 在登出後 KV 全球同步視窗（約 60 秒）內換票而永久逃過撤銷。
async function issueAdminSession(env, authAt = Date.now()) {
  return signToken(await adminSessionKey(env), ADMIN_SESSION_TTL_MS, { authAt });
}
// 登出時 /adminLogout 在 KV 記下當下時間，「這個時間點以前登入的 session 全部作廢」（不是只作廢送來登出的那一張：
// 每次開後台都會換發新 token、舊的不會失效，只作廢一張擋不住「早先被複製走的那張」，而登出的目的就是讓它們都不能用）。
// 代價是在任何一台裝置登出，所有裝置都要重新輸入密碼。KV 全球傳播最久約一分鐘；這個 key 的 TTL 比 session 效期多一點，
// 過了之後舊 token 本來就全過期，key 自己消失。只有簽章與效期都通過才會多讀這一次 KV，亂送的 token 不會碰到 KV。
const ADMIN_REVOKED_BEFORE_KEY = "admin-session-revoked-before";
// 後台開啟時會同時打 5 支 admin 端點，每個都讀同一把 KV key；KV 全球同步本身最久約 60 秒，
// 在 isolate 內快取 15 秒（登出時同步更新本 isolate 值），不影響安全邊界又能省下連續的串行 KV 讀取。
const ADMIN_REVOKED_CACHE_TTL_MS = 15 * 1000;
let adminRevokedCache = null; // { at, value }
async function getAdminRevokedBefore(env) {
  if (adminRevokedCache && Date.now() - adminRevokedCache.at < ADMIN_REVOKED_CACHE_TTL_MS) {
    return adminRevokedCache.value;
  }
  const startedAt = Date.now();
  const value = parseInt((await env.QUERY_RATE_LIMIT.get(ADMIN_REVOKED_BEFORE_KEY)) || "0", 10);
  // 登出撤銷時間單調遞增：若 KV 讀取期間同 isolate 剛完成登出，不允許舊值把快取倒退覆寫。
  if (!adminRevokedCache || adminRevokedCache.at <= startedAt) {
    adminRevokedCache = { at: Date.now(), value: Math.max(value, adminRevokedCache?.value || 0) };
  }
  return adminRevokedCache.value;
}
async function verifyAdminSession(env, token) {
  const result = await verifyToken(() => adminSessionKey(env), token);
  if (!result.ok) return { ok: false };
  const revokedBefore = await getAdminRevokedBefore(env);
  // 舊版 token 沒有 authAt，退回用 exp − 效期推算（相容既有已登入裝置）。
  const authAt = Number.isFinite(result.payload?.authAt) ? result.payload.authAt : (result.exp - ADMIN_SESSION_TTL_MS);
  if (authAt <= revokedBefore) return { ok: false };
  return { ok: true, authAt };
}
// 一般後台端點只認 session token。原始密碼只能在 /verifyAdminToken 這個唯一入口拿來換 session——
// 那裡有連續失敗鎖定；如果其他端點也接受原始密碼，就等於繞過鎖定，可以對任一端點慢慢猜密碼。
async function isAdminRequest(req, env) {
  return (await verifyAdminSession(env, req.headers.get(ADMIN_TOKEN_HEADER))).ok;
}
// 登入入口專用：session token 或原始密碼都可以（session 用來滑動延長效期，並保留原始 authAt）。
async function verifyAdminLogin(req, env) {
  const header = req.headers.get(ADMIN_TOKEN_HEADER);
  const session = await verifyAdminSession(env, header);
  if (session.ok) return { ok: true, authAt: session.authAt };
  if (constantTimeEqual(header, env.MANUAL_SCRAPE_TOKEN)) return { ok: true, authAt: Date.now() };
  return { ok: false };
}

// --- 登入連續失敗鎖定：只保護 /verifyAdminToken，擋暴力破解密碼 ---
// 跟 rate limit 共用同一個 KV，但這裡算的是「連續失敗次數」而不是「單位時間請求數」：
// 密碼答對就整組歸零，答錯才累加，鎖定期間內不管密碼對不對都直接拒絕（不做真正驗證，
// 避免鎖定期間還能靠 timing 之類側管道再多試探）。TTL 到期自動解鎖，不用額外清理。
const ADMIN_LOCKOUT_THRESHOLD = 5;
const ADMIN_LOCKOUT_TTL_SEC = 15 * 60; // 連續失敗達門檻後鎖定 15 分鐘
// 這裡的 ipKey 是 ipLimitKey() 的結果：IPv4 就是位址本身，IPv6 是前 64 位（見 util.js），不是原始位址。
function adminFailKey(ipKey) {
  return `admin-fail:${ipKey}`;
}
async function getAdminFailCount(env, ipKey) {
  return parseInt((await env.QUERY_RATE_LIMIT.get(adminFailKey(ipKey))) || "0", 10);
}
function recordAdminFailure(env, ctx, ipKey, currentCount) {
  ctx.waitUntil(env.QUERY_RATE_LIMIT.put(adminFailKey(ipKey), String(currentCount + 1), { expirationTtl: ADMIN_LOCKOUT_TTL_SEC }).catch((e) => console.error("adminFail put 失敗", e)));
}
function clearAdminFailures(env, ctx, ipKey) {
  ctx.waitUntil(env.QUERY_RATE_LIMIT.delete(adminFailKey(ipKey)).catch((e) => console.error("adminFail delete 失敗", e)));
}

// --- 端點 ---
// 每個端點是 ROUTES 裡的一列，key 是 "METHOD /path"。限流（優先走原生 [[ratelimits]] binding，見 RATE_LIMIT_BINDINGS）、
// 後台驗證、找不到路由、例外都由 fetch() 統一處理，handler 只管自己的業務邏輯：
//   limit     每個 IP 每 60 秒的請求上限，超過回 429
//   admin     true = 要帶有效的後台 session token，沒帶回 403（先限流、再驗證，限流超過就不會多做驗證）
//   logAccess true = 把這次存取（含被限流擋下的）寫進 query_access_log，只有 /issueToken 與 /queryClasses 需要
// handler 收到 { req, env, ctx, url, origin, ip, ipKey }，回傳 Response。ip 是完整位址（寫存取紀錄用）；
// ipKey 是「擋人」用的 key（IPv6 只取前 64 位），限流、登入失敗鎖定一律用 ipKey，不要拿 ip 當 key。

// 公開端點的 JSON body 上限：最大的合法請求（/trackSearchEvents 最多 60 個名稱、/trackAdEvents 100 筆事件、
// /queryClasses 的篩選條件）都在十幾 KB 以內。不設上限的話，任何人一個請求就能讓 req.json() 把上百 MB 讀進記憶體，
// 撐爆 isolate 連帶影響同一個 isolate 上的其他請求。超過就回 413（HttpError 由 fetch() 統一轉成回應）；
// readBodyCapped 沒有 Content-Length（chunked）時也會邊讀邊算。
const MAX_JSON_BODY_BYTES = 32 * 1024;
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
// 一律回傳物件：內容不是合法 JSON、是空的、或是 null／數字／字串這類不是物件的 JSON，都當成空物件，
// 各 handler 可以直接讀欄位（body.x），由它們自己檢查欄位值；太大才是 413。
// 不看 Content-Type（sendBeacon 送的是 text/plain），所以 fetch 與 beacon 兩種來源都吃得到。
async function readJson(req) {
  const buf = await readBodyCapped(req, MAX_JSON_BODY_BYTES);
  if (!buf) throw new HttpError(413, "payload too large");
  try {
    const body = JSON.parse(buf.toString("utf8"));
    return body !== null && typeof body === "object" ? body : {};
  } catch {
    return {};
  }
}
// /trackSearch 的 resultCount 上限：/queryClasses 兩個時間窗各最多 RESULT_HARD_CAP（600）筆，真實值不可能超過 1200。
// 沒有上限的話，幾千次灌 Number.MAX_SAFE_INTEGER 就能讓 SQLite 的 SUM(resultCount) 整數溢位而丟錯，
// 公開趨勢圖（/publicSearchStats）與每月壓縮（rollupAnalyticsEvents）會一起壞掉。
const MAX_TRACKED_RESULT_COUNT = 1200;
const CLIENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 老師/課程/分店查詢次數排行（首頁公開，不驗證 token）：回傳指定年月查詢次數前 limit 名，順便回傳所有有紀錄的年份，
// 讓前端動態長出年份下拉選項。舊月份的明細會被每月排程搬進 *_search_monthly（見 analytics.js），
// 這裡一律用「彙總 UNION 明細」的合併查詢，讀起來完全無感。名稱本來就是課表上的公開資訊、只回傳聚合次數，不含個資。
function rankingHandler({ rawTable, nameColumn, monthlyTable, itemsKey, limit }) {
  return async ({ env, url, origin }) => {
    const nowTW = currentTaiwanYearMonth();
    const year = url.searchParams.get("year") || nowTW.year;
    const month = (url.searchParams.get("month") || nowTW.month).padStart(2, "0");
    // 年月會進快取 key 與 SQL 條件：先驗證，亂填的值不能各自佔一筆快取、各打一輪 D1（key 數上限見 STATS_ISOLATE_MAX_ENTRIES）。
    const yearNum = Number(year);
    if (!/^\d{4}$/.test(year) || yearNum > Number(nowTW.year) || yearNum <= Number(nowTW.year) - STATS_YEARS_BACK || !/^(0[1-9]|1[0-2])$/.test(month)) {
      return json({ error: "invalid year or month" }, 400, origin);
    }
    const tableArgs = { rawTable, nameColumn, monthlyTable };
    const data = await cachedStats(`${itemsKey}:${year}-${month}`, async () => {
      const { years, rows } = await monthlyNameRankingWithYears(env.DB, { ...tableArgs, monthKey: `${year}-${month}`, limit });
      return { years, [itemsKey]: rows.map((r) => ({ name: r.name, count: r.cnt })) };
    });
    return jsonCached(data, 200, origin, PUBLIC_STATS_CACHE_SECONDS);
  };
}

// 廣告曝光打點的 batch 版本：前端曝光先攢在記憶體，離開頁面時才一次送一批
// （見 script.js 的 flushAdImpressions），避免每次都各自發一個 request + D1 寫入。
// sendBeacon 送出的 body 是 text/plain，readJson 不看 Content-Type，所以同時吃 fetch 跟 beacon 兩種來源。
const MAX_BATCH_EVENTS = 100;
const AD_EVENT_INSERT_SQL = "INSERT INTO ad_events (adId, type, createdAt) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM ads WHERE id = ?)";
async function handleTrackAdEvents({ req, env, ctx, origin }) {
  const body = await readJson(req);
  const events = Array.isArray(body.events) ? body.events : [];
  const valid = events
    .filter((e) => e && (e.type === "impression" || e.type === "click") && typeof e.adId === "string" && e.adId)
    .slice(0, MAX_BATCH_EVENTS);
  if (valid.length === 0) {
    return json({ ok: true }, 200, origin);
  }
  // 每筆事件一句「廣告存在才寫入」的 INSERT ... SELECT，整批用一次 db.batch 送出：
  // 不用先 SELECT 一次查哪些 adId 合法、再來寫入（少一次來回），不存在的 adId 照樣被靜默丟掉（changes 是 0）。
  // 前端為 sendBeacon／fire-and-forget 不看回應，改由 waitUntil 背景落庫，不佔住回應連線。
  const createdAt = nowTaiwanIso();
  ctx.waitUntil(
    env.DB.batch(
      valid.map((e) => env.DB.prepare(AD_EVENT_INSERT_SQL).bind(e.adId, e.type, createdAt, e.adId))
    ).catch((e) => console.error("ad_events 批次寫入失敗", e))
  );
  return json({ ok: true }, 200, origin);
}

// 老師/課程/分店查詢次數打點：使用者一次查詢動作常常同時勾了多個老師/課程/分店，
// 前端（logSearchEvents）已經做完 30 分鐘去重，這裡收整批已經確定要記錄的值，
// 三張表各自組 INSERT 語句、一次 db.batch() 送完，不用選了幾個就各自發一個 request + INSERT。
// 不做身分驗證，但名稱必須是「真的存在的」老師/課程/分店：這些名稱會原封不動出現在首頁公開的查詢排行榜，
// 如果什麼字串都收，任何人都能刷一堆自訂文字（廣告、辱罵、網址）擠進前十名。
// 分店名稱用 branches-seed.js（跟前端分店 pill 顯示的文字一致）；老師/課程用 meta_filter_options（前端選項的來源）。
// 不在清單裡的值靜默丟掉，不報錯（打點本來就是 fire-and-forget，前端不看回應）。
const MAX_ITEMS_PER_KIND = 20;
function sanitizeNameList(list, allowed) {
  if (!Array.isArray(list)) return [];
  const cleaned = list
    .filter((v) => typeof v === "string" && v.trim() && v.length <= 50)
    .map((v) => v.trim())
    .filter((v) => allowed.has(v));
  // 先去重再截斷：一次請求裡同一個名稱只算一次。不然一個請求就能替同一位老師灌 20 次查詢（前端本來就是每個名稱只送一次）。
  return [...new Set(cleaned)].slice(0, MAX_ITEMS_PER_KIND);
}
const KNOWN_BRANCH_NAMES = new Set(ACTIVE_BRANCHES.map((b) => b.name));
// 老師/課程名單一天才更新兩次（爬蟲跑完），在 isolate 裡快取幾分鐘，不用每次打點都讀 D1 與 JSON.parse。
// 查不到那一列（還沒爬過）就回空名單、而且不快取，網站這時也沒有任何老師/課程選項可以選。
const KNOWN_NAMES_TTL_MS = 5 * 60 * 1000;
let knownNamesCache = null; // { at, teachers: Set, courses: Set }
// /filterOptions 在頁面冷啟動時必打且阻塞載入遮罩，與 knownNamesCache 同樣在 isolate 快取 5 分鐘
// （直接存組好的 JSON 字串，省去暖 isolate 的 D1 往返；查無資料時不快取，避免暫時狀態卡住）。
let filterOptionsCache = null; // { at, jsonText }
// 熱門查詢結果的短效 isolate 快取（課表一天只更兩次，限流與存取紀錄仍在 handler 前照常執行；
// 只存 <=250 筆且 <=100KB 的已序列化 JSON，命中時同時省下 D1 往返與 JSON.stringify）。
const QUERY_CLASSES_ISOLATE_TTL_MS = PUBLIC_STATS_CACHE_SECONDS * 1000;
const QUERY_CLASSES_ISOLATE_MAX_ENTRIES = 200;
const QUERY_CLASSES_CACHE_MAX_DISPLAYED = 250;
const QUERY_CLASSES_CACHE_MAX_BYTES = 100 * 1024;
const queryClassesIsolateCache = new Map(); // normalizedKey -> { at, text }
function invalidateFilterOptionsCaches() {
  knownNamesCache = null;
  filterOptionsCache = null;
  queryClassesIsolateCache.clear();
}
async function getKnownTeacherCourseNames(env) {
  if (knownNamesCache && Date.now() - knownNamesCache.at < KNOWN_NAMES_TTL_MS) return knownNamesCache;
  const row = await env.DB.prepare("SELECT classNames, teacherNames FROM meta_filter_options WHERE id = ?")
    .bind("filterOptions")
    .first();
  if (!row) return { teachers: new Set(), courses: new Set() };
  knownNamesCache = {
    at: Date.now(),
    teachers: new Set(JSON.parse(row.teacherNames)),
    courses: new Set(JSON.parse(row.classNames)),
  };
  return knownNamesCache;
}
async function handleTrackSearchEvents({ req, env, ctx, origin }) {
  const body = await readJson(req);
  const rawTeachers = Array.isArray(body.teachers) ? body.teachers : [];
  const rawCourses = Array.isArray(body.courses) ? body.courses : [];
  const rawBranches = Array.isArray(body.branches) ? body.branches : [];
  if (rawTeachers.length === 0 && rawCourses.length === 0 && rawBranches.length === 0) {
    return json({ ok: true }, 200, origin);
  }
  // 驗證白名單與批次寫入交給 waitUntil 背景執行（前端 fire-and-forget 不看回應，413 大小上限已在上面 readJson 同步擋掉）。
  const createdAt = nowTaiwanIso();
  ctx.waitUntil((async () => {
    // 只有真的帶了老師/課程時才需要讀名單（只有分店的請求完全不碰 D1 讀取）。
    const hasTeacherOrCourse = rawTeachers.length > 0 || rawCourses.length > 0;
    const known = hasTeacherOrCourse ? await getKnownTeacherCourseNames(env) : { teachers: new Set(), courses: new Set() };
    const teachers = sanitizeNameList(rawTeachers, known.teachers);
    const courses = sanitizeNameList(rawCourses, known.courses);
    const branches = sanitizeNameList(rawBranches, KNOWN_BRANCH_NAMES);
    if (teachers.length === 0 && courses.length === 0 && branches.length === 0) return;
    const stmts = [
      ...teachers.map((t) =>
        env.DB.prepare("INSERT INTO teacher_search_events (teacherName, createdAt) VALUES (?, ?)").bind(t, createdAt)
      ),
      ...courses.map((c) =>
        env.DB.prepare("INSERT INTO course_search_events (courseName, createdAt) VALUES (?, ?)").bind(c, createdAt)
      ),
      ...branches.map((b) =>
        env.DB.prepare("INSERT INTO branch_search_events (branchName, createdAt) VALUES (?, ?)").bind(b, createdAt)
      ),
    ];
    await env.DB.batch(stmts);
  })().catch((e) => console.error("search_events 批次寫入失敗", e)));
  return json({ ok: true }, 200, origin);
}

// 查有沒有被爬蟲/腳本大量打：依 IP 分組列出 /issueToken、/queryClasses 的存取次數與被流量限制擋下的次數，
// 預設抓最近 7 天，只列前 30 個 IP（照總次數排序）。
async function handleQueryAccessStats({ env, url, origin }) {
  const days = parseInt(url.searchParams.get("days") || "7", 10);
  // 不是正整數就回 400（以前 parseInt 得到 NaN，後面 new Date(NaN) 丟 RangeError，變成 500）。
  // 上限收斂到明細保留天數：更早的紀錄早就被每月排程清掉了，而且天數太大（例如 1e9）會讓日期溢位同樣丟 RangeError。
  if (!Number.isInteger(days) || days < 1) return json({ error: "invalid days" }, 400, origin);
  const since = taiwanIso(-Math.min(days, QUERY_ACCESS_LOG_RETENTION_DAYS) * 86400000);
  const { results } = await env.DB.prepare(`
    SELECT ip, userAgent, COUNT(*) AS cnt, SUM(rateLimited) AS rateLimitedCnt, MAX(createdAt) AS lastSeen
    FROM query_access_log
    WHERE createdAt >= ?
    GROUP BY ip
    ORDER BY cnt DESC
    LIMIT 30
  `).bind(since).all();

  // 樣本數太少（< 10 次）算出來的變異係數沒有意義，容易誤判，只對次數夠多的 IP 額外查時間戳序列。
  // 每個 IP 最多只取最近 MAX_CV_SAMPLES_PER_IP 筆算 CV：真的遭爬蟲狂打數萬筆時，才不會把整批明細撈進記憶體打掛後台。
  const MIN_SAMPLES_FOR_CV = 10;
  const MAX_CV_SAMPLES_PER_IP = 200;
  const candidateIps = results.filter((r) => r.cnt >= MIN_SAMPLES_FOR_CV).map((r) => r.ip);
  const cvByIp = new Map();
  if (candidateIps.length > 0) {
    const placeholders = candidateIps.map(() => "?").join(",");
    const { results: logRows } = await env.DB.prepare(`
      SELECT ip, createdAt FROM (
        SELECT ip, createdAt, ROW_NUMBER() OVER (PARTITION BY ip ORDER BY createdAt DESC) AS rn
        FROM query_access_log
        WHERE createdAt >= ? AND ip IN (${placeholders})
      )
      WHERE rn <= ?
      ORDER BY ip, createdAt
    `).bind(since, ...candidateIps, MAX_CV_SAMPLES_PER_IP).all();
    const timestampsByIp = new Map();
    for (const row of logRows) {
      if (!timestampsByIp.has(row.ip)) timestampsByIp.set(row.ip, []);
      timestampsByIp.get(row.ip).push(new Date(row.createdAt).getTime());
    }
    for (const [ip, timestamps] of timestampsByIp) {
      cvByIp.set(ip, intervalCV(timestamps));
    }
  }

  return json({
    since,
    ips: results.map((r) => ({
      ip: r.ip, userAgent: r.userAgent, count: r.cnt, rateLimitedCount: r.rateLimitedCnt || 0, lastSeen: r.lastSeen,
      intervalCV: cvByIp.has(r.ip) ? cvByIp.get(r.ip) : null,
    })),
  }, 200, origin);
}

// admin.html 登入用：只驗證 token 對不對，不做任何事，讓前端可以在跑真正動作前先確認密碼正確。
async function handleVerifyAdminToken({ req, env, ctx, origin, ipKey }) {
  const failCount = await getAdminFailCount(env, ipKey);
  if (failCount >= ADMIN_LOCKOUT_THRESHOLD) {
    return json({ error: "locked" }, 423, origin);
  }
  const login = await verifyAdminLogin(req, env);
  if (!login.ok) {
    recordAdminFailure(env, ctx, ipKey, failCount);
    return json({ error: "forbidden" }, 403, origin);
  }
  clearAdminFailures(env, ctx, ipKey);
  // 帶密碼或帶還沒過期的 session token 來驗證都會換到一張新的 session token（滑動式延長
  // 有效期）：只要 7 天內有開過後台，就不用重新輸入密碼；超過 7 天沒用才會真的過期。
  // 換發時保留原始 authAt，確保登出後 KV 同步視窗內換發的新票同樣會在同步完成後失效。
  const sessionToken = await issueAdminSession(env, login.authAt);
  return json({ ok: true, sessionToken }, 200, origin);
}

// 後台登出：作廢目前為止簽發的所有 session（原因與代價見 verifyAdminSession 上面的說明）。
// 要等寫入完成才回應（不用 waitUntil），前端收到 200 就代表伺服器已經記下。
async function handleAdminLogout({ env, origin }) {
  const revokedAt = Date.now();
  await env.QUERY_RATE_LIMIT.put(ADMIN_REVOKED_BEFORE_KEY, String(revokedAt), {
    expirationTtl: Math.ceil(ADMIN_SESSION_TTL_MS / 1000) + 3600,
  });
  adminRevokedCache = { at: Date.now(), value: Math.max(revokedAt, adminRevokedCache?.value || 0) };
  return json({ ok: true }, 200, origin);
}

// 手動測試整站爬蟲：回傳串流（NDJSON，每行一個 JSON 物件），讓 admin 頁面的終端機能即時顯示進度，
// 不用等整輪一百多家分店都跑完才拿到結果。最後一行一定是 type:"result" 或 type:"error"。
function handleScrapeManual({ env, ctx, origin }) {
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const writeLine = (obj) => writer.write(encoder.encode(JSON.stringify(obj) + "\n")).catch(() => {});

  const task = (async () => {
    try {
      const summary = await runScrape(env.DB, { onProgress: (text) => writeLine({ type: "log", text }) });
      await writeLine({ type: "result", ...summary });
    } catch (e) {
      await writeLine({ type: "error", message: e.message });
    } finally {
      invalidateFilterOptionsCaches();
      await writer.close().catch(() => {});
    }
  })();
  ctx.waitUntil(task);

  return new Response(readable, {
    status: 200,
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "X-Content-Type-Options": "nosniff", ...corsHeaders(origin) },
  });
}

// 「寫信給作者」表單：把留言轉發到 Teams 頻道 webhook，不落地存資料。
// 防濫用：每 IP 每分鐘 5 次（ROUTES 的 limit）擋不住「很多個 IP 各自小量」，所以另有全站每日上限 MESSAGE_DAILY_LIMIT，
// 把最壞情況（頻道被洗版、webhook 被 Teams 限流）變成有上限的數字。正常使用一天遠低於這個數字。
// 沒檢查 Origin：別的網站的瀏覽器要打這個端點，會先被 CORS preflight 擋掉（只放行 ALLOWED_ORIGINS），
// 而非瀏覽器的腳本可以隨便偽造 Origin，檢查擋不住。
// 計數用 takeKvQuota（非原子、爆量時可能少算），是「大致的」上限、不是硬性保證。
// 缺點：有人刻意灌滿額度，正常人當天就留不了言（回 429 message_daily_limit，前端會顯示「今天的留言額度已滿」）。
const MESSAGE_DAILY_LIMIT = 50;
async function handleSendMessageToAuthor({ req, env, ctx, origin }) {
  const body = await readJson(req);
  const content = String(body.content || "").trim();
  if (!content || content.length > 500) {
    return json({ error: "invalid content" }, 400, origin);
  }
  // 沒設 TEAMS_WEBHOOK_URL 就明確回錯誤、並留下 log（以前 fetch(undefined) 丟 TypeError，只會看到含糊的 500 internal error）。
  if (!env.TEAMS_WEBHOOK_URL) {
    console.error("TEAMS_WEBHOOK_URL 未設定，無法轉發留言");
    return json({ error: "teams webhook not configured" }, 503, origin);
  }
  // 放在內容檢查與 webhook 設定檢查之後：內容不合法或根本送不出去的請求不會吃掉每日額度。
  if (!(await takeDailyBudget(env, ctx, "message", MESSAGE_DAILY_LIMIT))) {
    return json({ error: "message_daily_limit" }, 429, origin);
  }
  let teamsRes;
  try {
    teamsRes = await postTeamsCard(env, [
      { type: "TextBlock", text: "課表查詢網站有新留言：", weight: "bolder", wrap: true },
      { type: "TextBlock", text: content, wrap: true },
    ]);
  } catch (e) {
    // 連不上或逾時（postTeamsCard 有 10 秒上限）：回 502，不要變成含糊的 500。
    console.error("Teams webhook request failed", e);
    return json({ error: "teams webhook failed" }, 502, origin);
  }
  if (!teamsRes.ok) {
    console.error("Teams webhook responded with error", teamsRes.status, await teamsRes.text());
    return json({ error: "teams webhook failed" }, 502, origin);
  }
  return json({ ok: true }, 200, origin);
}

// 登記提醒的欄位上限：公開端點不能收任意大小的字串（會原樣存進 D1，要等到 remindAt 才刪，最久一週）。
// 正常值都很短：課程／老師／分店名稱不到 30 字、push endpoint 約 200～500 字、金鑰 base64url 只有 22／87 字。
const REMINDER_MAX_TEXT_LENGTH = 100;
const REMINDER_MAX_ENDPOINT_LENGTH = 1024;
const REMINDER_MAX_KEY_LENGTH = 128;
const KNOWN_BRANCH_SLUGS = new Set(ACTIVE_BRANCHES.map((b) => b.slug));
function isBoundedText(v, required = false, max = REMINDER_MAX_TEXT_LENGTH) {
  return typeof v === "string" && v.length <= max && (!required || v.length > 0);
}

// 點推播通知會打開的網址（sw.js 的 notificationclick）：只接受本站自己的網址，不收 javascript:、別人的網站。
// 允許：空字串（推播時退回首頁 "/"）、本站的相對路徑（"/" 開頭，但 "//host"、"/\host" 瀏覽器會當成別的網站，不算）、
// 或 origin 在 ALLOWED_ORIGINS 裡的完整網址（前端實際送的是 location.href）。
function isValidClickUrl(clickUrl) {
  if (typeof clickUrl !== "string" || clickUrl.length > 500) return false;
  if (clickUrl === "" || /^\/(?![/\\])/.test(clickUrl)) return true;
  try {
    return ALLOWED_ORIGINS.includes(new URL(clickUrl).origin);
  } catch {
    return false;
  }
}

// 課表通知(單次,上課前 30/60/90 分鐘由使用者選):登記一顆課的 Web Push 通知。
// remindMinutes 選填，沒帶（舊前端）當 30；有帶就必須在白名單內，公開端點不收任意數字。
// classDate 選填（YYYY-MM-DD）：代課列（8–14 天後）傳實際上課日期，避免 computeNextOccurrence 算成下週同星期（提早 7 天）。
const REMINDER_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
async function handleRegisterReminder({ req, env, ctx, origin }) {
  const body = await readJson(req);
  const { branchSlug, branchName, className, teacherName, roomName, dayOfWeek, startTime, pushSubscription, clickUrl, remindMinutes, classDate } = body;
  if (
    typeof branchSlug !== "string" || !KNOWN_BRANCH_SLUGS.has(branchSlug) ||
    !isBoundedText(branchName, true) || !isBoundedText(className, true) || !isBoundedText(teacherName, true) || !isBoundedText(roomName) ||
    !Number.isInteger(dayOfWeek) || dayOfWeek < 1 || dayOfWeek > 7 ||
    typeof startTime !== "string" || !/^([01]\d|2[0-3])[0-5]\d$/.test(startTime) ||
    !pushSubscription || typeof pushSubscription.endpoint !== "string" || !pushSubscription.endpoint ||
    pushSubscription.endpoint.length > REMINDER_MAX_ENDPOINT_LENGTH ||
    !isAllowedPushEndpoint(pushSubscription.endpoint) ||
    !isBoundedText(pushSubscription.keys?.p256dh, true, REMINDER_MAX_KEY_LENGTH) || !isBoundedText(pushSubscription.keys?.auth, true, REMINDER_MAX_KEY_LENGTH) ||
    (clickUrl !== undefined && !isValidClickUrl(clickUrl)) ||
    (remindMinutes !== undefined && !REMIND_MINUTES_OPTIONS.includes(remindMinutes)) ||
    (classDate !== undefined && (typeof classDate !== "string" || !REMINDER_DATE_PATTERN.test(classDate)))
  ) {
    return json({ error: "invalid reminder" }, 400, origin);
  }
  // 只存瀏覽器推播需要的三個欄位，不把呼叫端多塞的東西原樣寫進資料庫。
  const cleanSubscription = {
    endpoint: pushSubscription.endpoint,
    expirationTime: typeof pushSubscription.expirationTime === "number" ? pushSubscription.expirationTime : null,
    keys: { p256dh: pushSubscription.keys.p256dh, auth: pushSubscription.keys.auth },
  };
  let result;
  try {
    result = await registerReminder(env.DB, {
      branchSlug, branchName, className, teacherName, roomName, dayOfWeek, startTime, pushSubscription: cleanSubscription, clickUrl, remindMinutes, classDate,
    }, ctx);
  } catch (e) {
    if (e && (e.code === "invalid_class_date" || e.code === "remind_time_passed" || e.code === "reminder_limit_reached")) {
      return json({ error: e.code }, 400, origin);
    }
    throw e;
  }
  return json(result, 200, origin);
}

// 語音搜尋的雲端轉文字：只給 iOS／iPadOS 用（Safari 的 SpeechRecognition 第二次之後收不到音，是 WebKit 平台 bug，
// 前端改成用 MediaRecorder 錄最長 6 秒、上傳到這裡，見 script.js 的 startRecorderVoiceSearch）。其他裝置照舊用瀏覽器內建辨識，不經過這裡。
// 音檔只在這次請求的記憶體裡，送進 Workers AI 轉成文字就丟掉，不寫 D1／KV、也不進 log。
// 防濫用（成本是照「音訊秒數」算的，但 Worker 只量得到位元組，所以靠三道一起擋）：
//   ①要帶 /issueToken 發的短效 token（跟 /queryClasses 同一套）＋每 IP 每分鐘 10 次；
//   ②音檔大小上限 VOICE_MAX_BYTES：限制單次請求最多能塞多少秒（位元率越低同樣位元組能塞越久，所以上限抓得貼近正常錄音）；
//   ③全站每天的轉錄次數上限 VOICE_DAILY_LIMIT：前兩道擋不住「很多個 IP 各自小量」，這道把最壞情況的花費變成有上限的數字。
const VOICE_MODEL = "@cf/openai/whisper-large-v3-turbo";
// 錄音上限原本 8 秒時，audio/mp4 實測約 100～170KB（後台平均 148KB），已逼近上限，所以前端縮短（現為 6 秒）；
// 256KB 留一點餘裕又不讓單次請求能塞幾分鐘的音訊。
// 若 iOS 實機錄出來的檔案經常超過這個值，先確認原因（位元率、立體聲）再調，不要直接放寬回 1MB。
const VOICE_MAX_BYTES = 256 * 1024;
const VOICE_MIN_BYTES = 200; // 小於這個一定不是一段真的錄音
const VOICE_MAX_TEXT_LENGTH = 200;
// 正常使用一天遠低於這個數字（週活躍約 450 人、人均每週約 6 次查詢，全改語音也只有幾百次）；
// 最壞情況 2000 次 × 256KB 的極低位元率音訊（約 5～6 分鐘）≈ 數十萬 Neurons，把花費壓在一個有限的量級，不是無限。
// 超過回 429，前端會顯示「操作太頻繁」，使用者仍可手動查詢。計數用 takeKvQuota（非原子、爆量時可能少算），
// 所以這是「大致的」上限、不是硬性保證；要硬上限得改用原子計數（D1）或 AI Gateway，目前流量不值得。
const VOICE_DAILY_LIMIT = 2000;
const VOICE_STATS_DAYS = 30; // 首頁「語音」報表顯示近幾天（GET /publicVoiceStats）
// 提示語氣：Whisper 預設中文常輸出簡體，這句用繁體寫，把輸出往繁體拉。
// **刻意不放任何具體的分店／星期／課程**：Whisper 遇到太短、太吵或聽不清的音訊時，常會把提示語原句吐回來，
// 而語音搜尋比對到完整條件就會「不經確認直接送出查詢」——提示語若是一個有效查詢，使用者就會莫名其妙看到一組沒講過的結果。
// 保險再多一層：就算還是被複誦，stripPromptEcho() 會把這句從結果裡拿掉。搭配 vad_filter 讓純靜音回空字串。
const VOICE_PROMPT_PHRASE = "以下是繁體中文的語音搜尋，內容是健身房的課程、老師和分店";
const VOICE_INITIAL_PROMPT = `${VOICE_PROMPT_PHRASE}。`;
const VOICE_PROMPT_ECHO = new RegExp(`${VOICE_PROMPT_PHRASE}[。．.，,、\\s]*`, "g");
function stripPromptEcho(text) {
  return text.replace(VOICE_PROMPT_ECHO, "").trim();
}
// 讀 request body 但最多讀 maxBytes：超過就中止並回傳 null，否則回傳 Buffer。不能直接 req.arrayBuffer()——沒有（或謊報）
// Content-Length 的 chunked 請求會被整個讀進記憶體後才知道太大。
async function readBodyCapped(req, maxBytes) {
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}
// 每日計數（給後台「語音」面板，見 migrations/022_voice_daily.sql）：只記次數、音檔位元組與 Whisper 耗時，
// 不記 IP、轉錄文字、音檔、clientId。放 waitUntil 背景寫入，而且寫入失敗（例如還沒跑 migration、D1 暫時出錯）
// 只記 log、絕不影響使用者的轉錄結果。遞增用 ON CONFLICT DO UPDATE，是原子的。
// token 錯誤、格式不對（415）、每 IP 限流在進到 handler 之前就被擋掉，不計入。
function recordVoiceOutcome(env, ctx, outcome, bytes = 0, ms = 0) {
  try {
    ctx.waitUntil(
      env.DB.prepare(
        `INSERT INTO voice_daily (day, outcome, cnt, bytes_sum, ms_sum) VALUES (?, ?, 1, ?, ?)
         ON CONFLICT(day, outcome) DO UPDATE SET cnt = cnt + 1, bytes_sum = bytes_sum + excluded.bytes_sum, ms_sum = ms_sum + excluded.ms_sum`
      ).bind(todayIsoTaipei(), outcome, bytes, ms).run().catch((e) => console.error("voice_daily 寫入失敗", e))
    );
  } catch (e) {
    console.error("voice_daily 寫入失敗", e); // 同步丟出的錯誤（例如沒有 DB 綁定）也不能讓轉錄回 500
  }
}
// token 驗證由 ROUTES 的 queryToken: true 在 fetch() 統一處理，這裡只管語音轉錄本身。
async function handleTranscribeVoice({ req, env, ctx, origin }) {
  if (!env.AI) {
    console.error("AI binding 未設定，無法轉錄語音");
    return json({ error: "ai not configured" }, 503, origin);
  }
  if (!/^(audio|video)\//i.test(req.headers.get("Content-Type") || "")) {
    return json({ error: "invalid content type" }, 415, origin);
  }
  // 有 Content-Length 且明顯過大就直接擋，不用讀 body；沒有（chunked）或不可信時不拒絕，
  // 改成邊讀邊算、超過上限就中止（readBodyCapped）。只量到位元組、量不到秒數，所以另有每日上限（takeDailyBudget）。
  const declaredLength = parseInt(req.headers.get("Content-Length") || "", 10);
  if (Number.isFinite(declaredLength) && declaredLength > VOICE_MAX_BYTES) {
    recordVoiceOutcome(env, ctx, "too_large", declaredLength);
    return json({ error: "too large" }, 413, origin);
  }
  const audio = await readBodyCapped(req, VOICE_MAX_BYTES);
  if (!audio) {
    recordVoiceOutcome(env, ctx, "too_large"); // 沒有 Content-Length 的過大請求量不到實際大小，位元組記 0
    return json({ error: "too large" }, 413, origin);
  }
  if (audio.length < VOICE_MIN_BYTES) {
    recordVoiceOutcome(env, ctx, "too_small", audio.length);
    return json({ error: "too small" }, 400, origin);
  }
  // 放在大小／格式檢查之後：格式不對或太小的請求不會吃掉每日額度。
  if (!(await takeDailyBudget(env, ctx, "voice", VOICE_DAILY_LIMIT))) {
    recordVoiceOutcome(env, ctx, "daily_limit", audio.length);
    return json({ error: "voice_daily_limit" }, 429, origin);
  }
  let result;
  const startedAt = Date.now();
  try {
    result = await env.AI.run(VOICE_MODEL, {
      audio: audio.toString("base64"),
      task: "transcribe",
      language: "zh",
      vad_filter: true,
      initial_prompt: VOICE_INITIAL_PROMPT,
    });
  } catch (e) {
    console.error("語音轉錄失敗", e);
    recordVoiceOutcome(env, ctx, "ai_error", audio.length, Date.now() - startedAt);
    return json({ error: "transcribe_failed" }, 502, origin);
  }
  const text = stripPromptEcho(String(result?.text ?? "")).slice(0, VOICE_MAX_TEXT_LENGTH);
  recordVoiceOutcome(env, ctx, text ? "ok" : "empty", audio.length, Date.now() - startedAt);
  return json({ text }, 200, origin);
}

const ROUTES = {
  // 發短效 token 給前端：頁面載入時預熱拿一次，之後查詢帶著這個 token 打 /queryClasses。
  // 這個端點本身也有流量限制（獨立 key 前綴），避免有人瘋狂打這個端點換無限張票。
  "GET /issueToken": {
    limit: 10, logAccess: true,
    handler: async ({ env, origin }) => json({ token: await issueQueryToken(env) }, 200, origin),
  },

  // queryToken: true ＝ 要帶 /issueToken 發的短效 token（X-Query-Token），fetch() 在限流之後、handler 之前統一驗證，沒帶對回 401。
  "POST /queryClasses": {
    limit: 20, logAccess: true, queryToken: true,
    handler: async ({ req, env, origin }) => {
      const body = await readJson(req);
      const cacheKey = queryClassesCacheKey(body);
      if (cacheKey) {
        const hit = queryClassesIsolateCache.get(cacheKey);
        if (hit && Date.now() - hit.at < QUERY_CLASSES_ISOLATE_TTL_MS) {
          return jsonText(hit.text, 200, origin);
        }
        if (hit) queryClassesIsolateCache.delete(cacheKey);
      }
      const result = await queryClasses(env.DB, body);
      const text = JSON.stringify(result);
      if (cacheKey && result.displayedCount <= QUERY_CLASSES_CACHE_MAX_DISPLAYED && text.length <= QUERY_CLASSES_CACHE_MAX_BYTES) {
        queryClassesIsolateCache.delete(cacheKey);
        if (queryClassesIsolateCache.size >= QUERY_CLASSES_ISOLATE_MAX_ENTRIES) {
          queryClassesIsolateCache.delete(queryClassesIsolateCache.keys().next().value);
        }
        queryClassesIsolateCache.set(cacheKey, { at: Date.now(), text });
      }
      return jsonText(text, 200, origin);
    },
  },

  // 首頁廣告：只回傳目前在上下架時間內、且 enabled=1 的廣告，順序照 sortOrder。
  // id 要回傳出去，前端才能標記「目前顯示的是哪一則廣告」，用來打曝光/點擊事件。
  // 廣告極少變動，搭配 5 分鐘 isolate 快取與瀏覽器快取（Vary: Origin），省掉每次開頁重複查 D1。
  "GET /ads": {
    limit: 60,
    handler: async ({ env, origin }) => {
      const data = await cachedStats("ads", async () => {
        const now = nowTaiwanIso();
        const { results } = await env.DB.prepare(
          "SELECT id, text, url FROM ads WHERE enabled = 1 AND startAt <= ? AND endAt >= ? ORDER BY sortOrder"
        ).bind(now, now).all();
        return { ads: results };
      });
      return jsonCached(data, 200, origin, PUBLIC_STATS_CACHE_SECONDS);
    },
  },

  // 廣告曝光/點擊打點：訪客觸發的公開動作，不做身分驗證，只驗證 adId 真的存在、type 合法，
  // 避免寫入垃圾資料污染統計。
  "POST /trackAdEvent": {
    limit: 60,
    handler: async ({ req, env, origin }) => {
      const body = await readJson(req);
      const { adId, type } = body;
      if (type !== "impression" && type !== "click") {
        return json({ error: "invalid type" }, 400, origin);
      }
      // ads.id 是字串；沒帶或型別不對的 adId 直接丟進 D1 的 bind 會讓它丟例外、變成 500，這裡先擋掉回 400
      // （跟批次端點 /trackAdEvents 的檢查一致）。
      if (typeof adId !== "string" || !adId) {
        return json({ error: "invalid adId" }, 400, origin);
      }
      const res = await env.DB.prepare(AD_EVENT_INSERT_SQL)
        .bind(adId, type, nowTaiwanIso(), adId)
        .run();
      if ((res.meta?.changes || 0) === 0) {
        return json({ error: "unknown adId" }, 400, origin);
      }
      return json({ ok: true }, 200, origin);
    },
  },

  "POST /transcribeVoice": { limit: 10, queryToken: true, handler: handleTranscribeVoice },

  "POST /trackAdEvents": { limit: 20, handler: handleTrackAdEvents },
  "POST /trackSearchEvents": { limit: 20, handler: handleTrackSearchEvents },

  // 整體查詢量打點：每次使用者真的送出查詢就打一次，不做去重、不驗證內容，
  // 純粹用來看「每月查詢次數」跟「每月查詢結果數」的使用量趨勢。
  "POST /trackSearch": {
    limit: 60,
    handler: async ({ req, env, ctx, origin }) => {
      const body = await readJson(req);
      // 超出範圍（真實查詢不可能出現）當成無效值記 0，跟型別不對的處理一致。
      const resultCount = Number.isInteger(body.resultCount) && body.resultCount >= 0 && body.resultCount <= MAX_TRACKED_RESULT_COUNT ? body.resultCount : 0;
      ctx.waitUntil(
        env.DB.prepare("INSERT INTO search_events (createdAt, resultCount) VALUES (?, ?)")
          .bind(nowTaiwanIso(), resultCount)
          .run()
          .catch((e) => console.error("search_events 寫入失敗", e))
      );
      return json({ ok: true }, 200, origin);
    },
  },

  // 「我的最愛」使用打點：type='add' 是成功建立一個最愛、type='apply' 是點最愛套用篩選，
  // clientId 是前端自己產生存在 localStorage 的匿名 id（crypto.randomUUID()），不做身分驗證，只驗證是 UUID 格式：
  // 「累積建立人數」是數 clientId 的不重複值，格式不限的話隨便塞字串就能灌水。
  "POST /trackFavorite": {
    limit: 60,
    handler: async ({ req, env, ctx, origin }) => {
      const body = await readJson(req);
      const { clientId: rawClientId, type } = body;
      if (typeof rawClientId !== "string" || !CLIENT_ID_PATTERN.test(rawClientId.trim())) {
        return json({ error: "invalid clientId" }, 400, origin);
      }
      // crypto.randomUUID() 是小寫；統一轉小寫，同一個 UUID 大小寫不同才不會被當成兩個人
      // （COUNT(DISTINCT clientId) 與 favorite_client_seen 的主鍵都分大小寫）。
      const clientId = rawClientId.trim().toLowerCase();
      if (type !== "add" && type !== "apply") {
        return json({ error: "invalid type" }, 400, origin);
      }
      const createdAt = nowTaiwanIso();
      const eventStmt = env.DB.prepare("INSERT INTO favorite_events (clientId, type, createdAt) VALUES (?, ?, ?)")
        .bind(clientId, type, createdAt);
      // 全時間去重人數即時維護在 favorite_client_seen，不依賴 favorite_events 明細是否還在
      // （見 analytics.js 的說明）；type='add' 時兩句合併為單次 db.batch() 交給 waitUntil 背景落庫。
      const writePromise = type === "add"
        ? env.DB.batch([
          eventStmt,
          env.DB.prepare("INSERT OR IGNORE INTO favorite_client_seen (clientId, firstSeenAt) VALUES (?, ?)").bind(clientId, createdAt),
        ])
        : eventStmt.run();
      ctx.waitUntil(writePromise.catch((e) => console.error("favorite_events 寫入失敗", e)));
      return json({ ok: true }, 200, origin);
    },
  },

  // admin.html 廣告統計面板：一次回傳全部廣告（含已下架）+ 累計曝光/點擊數字 + 按月分組的曝光/點擊，
  // 讓前端畫折線圖時可以直接切月份視窗，不用每次切月都重打 API。
  "GET /adStats": {
    limit: 30, admin: true,
    handler: async ({ env, origin }) => json({ ads: await adStatsCombined(env.DB) }, 200, origin),
  },

  // index.html 查詢量趨勢折線圖：依月分組回傳全部歷史的查詢次數，前端只取最近 12 個月畫圖。
  // 不驗證 token（僅回傳每月聚合次數，不含個資）。
  "GET /publicSearchStats": {
    limit: 30,
    handler: async ({ env, origin }) => jsonCached(await cachedStats("searchTrend", () => monthlySearchTrend(env.DB)), 200, origin, PUBLIC_STATS_CACHE_SECONDS),
  },

  // index.html 的老師/課程/分店查詢排行（細節見 rankingHandler）。
  "GET /publicTeacherStats": {
    limit: 30,
    handler: rankingHandler({ rawTable: "teacher_search_events", nameColumn: "teacherName", monthlyTable: "teacher_search_monthly", itemsKey: "teachers", limit: 15 }),
  },
  "GET /publicCourseStats": {
    limit: 30,
    handler: rankingHandler({ rawTable: "course_search_events", nameColumn: "courseName", monthlyTable: "course_search_monthly", itemsKey: "courses", limit: 15 }),
  },
  "GET /publicBranchStats": {
    limit: 30,
    handler: rankingHandler({ rawTable: "branch_search_events", nameColumn: "branchName", monthlyTable: "branch_search_monthly", itemsKey: "branches", limit: 10 }),
  },

  "GET /queryAccessStats": { limit: 30, admin: true, handler: handleQueryAccessStats },

  // 首頁「三個點」頁面的最愛／提醒／語音報表：只回傳彙總數字與趨勢，不含個資，所以不驗證 token，
  // 一律走 cachedStats（isolate 內 5 分鐘）＋jsonCached（邊緣快取，見 functions/api/[[path]].js）。
  // 最愛：totalAdders 讀 favorite_client_seen（即時維護，不受清理影響，永遠是正確的全時間去重人數）；
  // 月度趨勢一樣是「彙總 UNION 明細」合併查詢。
  "GET /publicFavoriteStats": {
    limit: 30,
    handler: async ({ env, origin }) => jsonCached(await cachedStats("favoriteStats", () => favoriteStatsCombined(env.DB)), 200, origin, PUBLIC_STATS_CACHE_SECONDS),
  },

  // 提醒：單純看每個月「登記提醒」被觸發幾次，評估這個功能有沒有人在用，不分辨是不是同一人、不追蹤取消
  // （見 reminders.js 的 trackReminderAdd）。舊月份的明細會被每月排程搬進 reminder_add_monthly（見 analytics.js），
  // 這裡一律用「彙總 UNION 明細」的合併查詢，讀起來完全無感。
  "GET /publicReminderStats": {
    limit: 30,
    handler: async ({ env, origin }) => jsonCached(await cachedStats("reminderStats", () => reminderStatsCombined(env.DB)), 200, origin, PUBLIC_STATS_CACHE_SECONDS),
  },

  // 語音：近 30 天（含今天）的每日計數，原樣回傳 voice_daily 的列，加總、補 0 的日期、成功率與平均值都交給前端算
  // （資料量只有 30 天 × 幾種結果，很小）。只涵蓋 /transcribeVoice 實際收到的請求，也就是只有 iOS／iPadOS；
  // 桌面與 Android 的原生辨識不經過 Worker，看不到（那邊看 GA）。含每日上限與出錯次數，這是刻意公開的。
  "GET /publicVoiceStats": {
    limit: 30,
    handler: async ({ env, origin }) => {
      const data = await cachedStats("voiceStats", async () => {
        const today = todayIsoTaipei();
        const since = addDaysIso(today, -(VOICE_STATS_DAYS - 1));
        const { results } = await env.DB.prepare(
          "SELECT day, outcome, cnt, bytes_sum AS bytesSum, ms_sum AS msSum FROM voice_daily WHERE day >= ? ORDER BY day"
        ).bind(since).all();
        return { today, days: VOICE_STATS_DAYS, dailyLimit: VOICE_DAILY_LIMIT, rows: results };
      });
      return jsonCached(data, 200, origin, PUBLIC_STATS_CACHE_SECONDS);
    },
  },

  // 讀 meta_filter_options 快取（一列資料），不用每次頁面載入都對 classes 全表重新 GROUP BY。
  // 這張快取只在整輪爬蟲成功時由 runScrape 的 finalizeFilterOptions 寫入（見 scrape.js）。
  "GET /filterOptions": {
    limit: 60,
    handler: async ({ env, origin }) => {
      if (filterOptionsCache && Date.now() - filterOptionsCache.at < STATS_ISOLATE_TTL_MS) {
        return publicCacheable(jsonText(filterOptionsCache.jsonText, 200, origin), PUBLIC_STATS_CACHE_SECONDS);
      }
      const row = await env.DB.prepare("SELECT classNames, teacherNames FROM meta_filter_options WHERE id = ?")
        .bind("filterOptions")
        .first();
      if (!row) return json({ classNames: [], teacherNames: [] }, 200, origin);
      // 這份清單一天只在爬蟲跑完時更新兩次，但每次載入頁面都會讀，加短時間的 isolate 與瀏覽器快取。
      // 上面「還沒有資料」的空回應刻意不快取，免得把暫時狀態卡在使用者瀏覽器或 isolate 裡。
      // 兩欄在資料庫裡本來就是 JSON 字串（爬蟲存進去的），直接拼進回應，不用先 JSON.parse 再 JSON.stringify
      // （約 40KB，每次載入頁面的關鍵路徑上都要多做一輪）。
      const payload = `{"classNames":${row.classNames},"teacherNames":${row.teacherNames}}`;
      filterOptionsCache = { at: Date.now(), jsonText: payload };
      return publicCacheable(jsonText(payload, 200, origin), PUBLIC_STATS_CACHE_SECONDS);
    },
  },

  "POST /verifyAdminToken": { limit: 10, handler: handleVerifyAdminToken },
  "POST /adminLogout": { limit: 10, admin: true, handler: handleAdminLogout },
  "GET /scrapeManual": { limit: 5, admin: true, handler: handleScrapeManual },
  "POST /sendMessageToAuthor": { limit: 5, handler: handleSendMessageToAuthor },

  // 手動觸發一次分店清單月度掃描（平常由每月排程自動跑），方便隨時確認 branches-seed.js 是否過期。
  "POST /scanNewBranches": {
    limit: 5, admin: true,
    handler: async ({ env, origin }) => json(await scanForNewBranches(env), 200, origin),
  },

  // 刪除不在目前分店清單裡的舊課表資料（分店關店/從 branches-seed.js 移除後的孤兒資料）。
  "POST /cleanupStaleBranches": {
    limit: 5, admin: true,
    handler: async ({ env, origin }) => {
      const result = await cleanupStaleBranches(env.DB);
      invalidateFilterOptionsCaches();
      return json(result, 200, origin);
    },
  },

  // 手動觸發一次分析報表的月度彙總（見 analytics.js），平常由每月排程自動跑，
  // 這裡讓後台可以隨時手動確認/補跑，不用等到月初或自己下 SQL。
  "POST /rollupAnalyticsManual": {
    limit: 5, admin: true,
    handler: async ({ env, origin }) => json(await rollupAnalyticsEvents(env.DB), 200, origin),
  },

  "POST /registerReminder": { limit: 60, handler: handleRegisterReminder },

  // 取消一顆已登記的課表通知。subscriptionEndpoint 是必要欄位，用來驗證呼叫端真的擁有
  // 這個 push subscription，不能只憑 id（見 reminders.js 的 cancelReminder 說明）。
  "POST /cancelReminder": {
    limit: 60,
    handler: async ({ req, env, origin }) => {
      const body = await readJson(req);
      if (typeof body.subscriptionEndpoint !== "string" || !body.subscriptionEndpoint || (body.id !== undefined && typeof body.id !== "string")) {
        return json({ error: "invalid cancelReminder" }, 400, origin);
      }
      return json(await cancelReminder(env.DB, body), 200, origin);
    },
  },

  // 某個 push subscription 底下所有還沒發送的通知清單(還原鈴鐺狀態/畫「通知」清單用)。
  "GET /myReminders": {
    limit: 60,
    handler: async ({ env, url, origin }) => {
      const endpoint = url.searchParams.get("endpoint") || "";
      if (!endpoint) return json({ reminders: [] }, 200, origin);
      return json({ reminders: await listReminders(env.DB, endpoint) }, 200, origin);
    },
  },
};

export default {
  async fetch(req, env, ctx) {
    // 只開放台灣 IP：cf.country 沒有值(如本機開發)就放行，避免擋掉自己測試。
    // 海外的搜尋引擎/AI 爬蟲只放行唯讀路徑，細節見 crawlers.js。
    if (!isRequestAllowed(req)) {
      return new Response("Forbidden", { status: 403 });
    }

    const origin = req.headers.get("Origin") || "";
    const url = new URL(req.url);

    if (req.method === "OPTIONS") {
      // Max-Age 讓瀏覽器把 preflight 結果快取一陣子（沒帶的話 Chrome/Firefox 只快取 5 秒），
      // 不然每個跨網域 JSON POST（查詢、打點）都要先多打一次 OPTIONS。故意只設 10 分鐘：
      // 之後如果改了 Allow-Headers／ALLOWED_ORIGINS，舊 preflight 最多撐 10 分鐘就會自己過期。
      return new Response(null, { status: 204, headers: { ...corsHeaders(origin), "Access-Control-Max-Age": "600" } });
    }

    try {
      const route = ROUTES[`${req.method} ${url.pathname}`]; // key 含空白，不可能撞到 Object.prototype 的屬性
      if (!route) return json({ error: "not found" }, 404, origin);

      const name = url.pathname.slice(1);
      const ip = req.headers.get("CF-Connecting-IP") || "unknown";
      const ipKey = ipLimitKey(ip); // 限流與登入鎖定的 key；IPv6 以 /64 為單位，攻擊者在同一段內換位址不會重置額度
      const allowed = await checkRateLimit(env, name, ipKey, route.limit, ctx);
      if (route.logAccess) logQueryAccess(env, ctx, name, ip, req.headers.get("User-Agent") || "", !allowed);
      if (!allowed) return json({ error: "rate_limited" }, 429, origin);
      if (route.admin && !(await isAdminRequest(req, env))) {
        return json({ error: "forbidden" }, 403, origin);
      }
      if (route.queryToken) {
        const verification = await verifyQueryToken(env, req.headers.get("X-Query-Token"));
        if (!verification.ok) return json({ error: verification.reason }, 401, origin);
      }
      return await route.handler({ req, env, ctx, url, origin, ip, ipKey });
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status, origin);
      console.error("worker error", e);
      return json({ error: "internal error" }, 500, origin);
    }
  },

  async scheduled(event, env, ctx) {
    // 每天台灣時間 03:00、17:00（UTC 19:00、09:00）各自動重抓一次全部分店，見 wrangler.toml 的 cron 設定。
    // 這支爬蟲對每間分店（目前 110 間）逐一發出 subrequest，「單次執行」就用掉一百多個，
    // 需要 Workers Paid 方案（單次執行 subrequest 上限 1000）才跑得完；免費方案單次執行上限只有 50，會在跑到一半時失敗。
    // 跑完會依結果決定要不要發 Teams 通知（失敗一半以上、整輪丟例外、全站合計 0 筆課程），見 scrape.js 的 runScheduledScrape。
    if (event.cron === "0 19 * * *" || event.cron === "0 9 * * *") {
      ctx.waitUntil(runScheduledScrape(env).finally(invalidateFilterOptionsCaches));
      return;
    }
    // 每月 2 號台灣時間 04:00（cron 一律是 UTC，所以設定寫成 1 號 20:00）：清一次 query_access_log 的舊紀錄，
    // 並把分析報表明細表（teacher/course/branch 查詢次數、查詢量、最愛、廣告事件）超過保留窗口
    // 的舊月份壓縮成彙總、刪除明細（見 analytics.js 的 rollupAnalyticsEvents）。見 wrangler.toml 的 cron 設定。
    if (event.cron === "0 20 1 * *") {
      ctx.waitUntil(
        Promise.allSettled([cleanupOldQueryAccessLog(env.DB), rollupAnalyticsEvents(env.DB)]).then(async (outcomes) => {
          const labels = ["cleanupOldQueryAccessLog", "rollupAnalyticsEvents"];
          const failed = outcomes
            .map((o, i) => (o.status === "rejected" ? `${labels[i]}：${String(o.reason?.message || o.reason).slice(0, 120)}` : null))
            .filter(Boolean);
          if (failed.length === 0) return;
          console.error("每月排程失敗", failed);
          await sendTeamsAlert(env, [
            { type: "TextBlock", text: "課表查詢網站：每月統計彙總／清理排程失敗", weight: "bolder", wrap: true },
            { type: "TextBlock", text: failed.join("\n"), wrap: true },
          ], "monthly cron");
        })
      );
      return;
    }
    // 每月 3 號台灣時間 05:00（設定寫成 UTC 2 號 21:00）：跟官網 sitemap 比對一次分店清單有沒有新增/疑似下架，
    // 有差異才發 Teams 通知，不會自動改資料，見 branchScan.js 的說明。見 wrangler.toml 的 cron 設定。
    if (event.cron === "0 21 2 * *") {
      ctx.waitUntil(scanForNewBranches(env));
      return;
    }
    // 其餘（每 5 分鐘）用來掃一次課表通知。
    ctx.waitUntil(dispatchDueReminders(env.DB, env));
  },
};
