// Worker 各檔案共用的小工具：台灣時間、短雜湊、爬官網用的 User-Agent、推 Teams 訊息。
// 以前這些各自複製在 index.js / scrape.js / reminders.js / queryClasses.js / branchScan.js 裡，
// 改一份容易漏另一份（連註解都寫著「跟 xxx.js 同一套」）。
// 這個檔案也會被 functions/（Pages Functions）直接 import，所以只放不依賴 Worker 綁定的純函式。

// 台灣沒有日光節約時間，固定 UTC+8。
const TAIWAN_OFFSET_MS = 8 * 3600 * 1000;

// 「台灣牆上時鐘」：把現在往後位移 8 小時（再加上 offsetMs），之後用 getUTC*() 讀出來就是台灣的年月日時分。
export function taiwanClock(offsetMs = 0) {
  return new Date(Date.now() + TAIWAN_OFFSET_MS + offsetMs);
}

// D1 裡存的時間戳一律用台灣時間（+08:00），不是 UTC —— 純位移 8 小時再貼 +08:00 後綴，
// 這樣才能跟其他時間戳直接用字串比較/排序。不用 Intl.DateTimeFormat 是因為那個格式化起來反而更囉唆。
// offsetMs 可正可負，例如 taiwanIso(-90 * 86400000) 是 90 天前的台灣時間。
export function taiwanIso(offsetMs = 0) {
  return taiwanIsoOf(taiwanClock(offsetMs));
}
// 把「台灣牆上時鐘」（Date 或毫秒數，讀 getUTC*() 就是台灣的年月日時分，例如 taiwanClock() 的結果，
// 或是用 Date.UTC(年, 月, 日, 時, 分) 湊出來的上課時間）轉成 D1 用的台灣時間字串。
export function taiwanIsoOf(wallClock) {
  return new Date(wallClock).toISOString().replace("Z", "+08:00");
}
export function nowTaiwanIso() {
  return taiwanIso();
}

// 台灣今天的日期（YYYY-MM-DD）。用台灣牆上時鐘而不是執行環境的 UTC，避免台北時間 00:00~08:00
// 這段區間算出「昨天」，導致查詢範圍少了今天的課、或爬蟲抓到的資料整批往前錯位一天。
// 台灣沒有日光節約時間，直接切 taiwanIso() 的前 10 碼就是 Asia/Taipei 的日期；不用 Intl.DateTimeFormat
// 是因為每次呼叫都要重建格式化器（/queryClasses 每個請求都會呼叫）。
export function todayIsoTaipei() {
  return taiwanIso().slice(0, 10);
}
export function addDaysIso(iso, days) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function pad2(n) {
  return String(n).padStart(2, "0");
}

// 台灣「現在」往前推 monthsAgo 個月的月份字串（YYYY-MM），0 就是這個月。
// 報表沒帶 year/month 時的預設值、每月壓縮的切分點都用這個，不要各處自己算。
export function taiwanMonthKey(monthsAgo = 0) {
  const now = taiwanClock();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 1));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
}

// Workers 的 Web Crypto 沒有 MD5，這裡只是要一組穩定、大致不重複的短字串接在 id 後面做區隔，
// 不是安全用途，FNV-1a 這種非加密雜湊就夠用。
export function fnv1aHex(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

// 限流與登入失敗鎖定用的「IP key」：IPv4 原樣；IPv6 只取前 64 位（/64，例如 2001:db8:1:2::）。
// 一般家用網路與手機會拿到一整段 /64（2^64 個位址），攻擊者在段內隨便換位址，只用完整位址當 key 的話
// 每換一個就是新的額度、新的鎖定計數，等於沒有限制。副作用是同一個 /64 底下的人共用額度（實務上就是同一戶或同一支手機）。
// 只用在「擋人」的 key；存取紀錄（query_access_log）仍記完整位址，報表才看得出實際來源。
// IPv4-mapped IPv6（::ffff:1.2.3.4）本質是 IPv4，照 IPv4 算；格式看不懂就原樣回傳（等於維持舊行為，不丟例外）。
export function ipLimitKey(ip) {
  if (typeof ip !== "string" || !ip.includes(":")) return ip || "unknown";
  let addr = ip.toLowerCase().split("%")[0]; // 去掉 zone id（fe80::1%eth0）
  const mapped = addr.match(/^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (mapped) return mapped.slice(1).every((n) => Number(n) <= 255) ? mapped.slice(1).join(".") : ip;
  const dotted = addr.match(/^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/); // 尾巴是點分十進位（64:ff9b::1.2.3.4）
  if (dotted) {
    const [a, b, c, d] = dotted.slice(2).map(Number);
    if ([a, b, c, d].some((n) => n > 255)) return ip;
    addr = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = addr.split("::");
  if (halves.length > 2) return ip;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (halves.length === 1 ? head.length !== 8 : head.length + tail.length > 7) return ip;
  const groups = halves.length === 1 ? head : [...head, ...Array(8 - head.length - tail.length).fill("0"), ...tail];
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return ip;
  return groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":") + "::";
}

// 爬官網（課表與 sitemap）時用的 User-Agent：跟舊版 C# 爬蟲打這個端點時用的一樣，
// 沒有瀏覽器特徵的請求會被官網拒絕。
export const SCRAPER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36";

// 對官網（課表、sitemap）單次請求的逾時。爬蟲是依序逐一抓每間分店，卡住一間，後面的全部都在等，
// 所以每個請求一定要有上限；官網正常回應（約 170KB 的 JSON）幾秒內就回來，20 秒很寬鬆。
// 逾時會丟 TimeoutError，由呼叫端當成「這一次失敗」處理（課表是該間保留舊資料，見 scrape.js 的 runScrape）。
export const OFFICIAL_SITE_TIMEOUT_MS = 20000;

// 把一組 AdaptiveCard 區塊（body）推到 Teams 頻道 webhook，回傳 fetch 的 Response 讓呼叫端自己看 ok/status。
// 不檢查 env.TEAMS_WEBHOOK_URL 有沒有設：沒設的處理方式由呼叫端決定（月度掃描是靜靜略過，留言是回錯誤）。
// 有逾時：Teams 卡住時不能讓留言請求與每月掃描一路掛到平台上限。逾時會丟 AbortError（TimeoutError），由呼叫端處理。
const TEAMS_TIMEOUT_MS = 10000;
export function postTeamsCard(env, body) {
  return fetch(env.TEAMS_WEBHOOK_URL, {
    method: "POST",
    signal: AbortSignal.timeout(TEAMS_TIMEOUT_MS),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "AdaptiveCard",
      $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
      version: "1.4",
      body,
    }),
  });
}

// 排程告警專用：未設定 webhook 就靜默略過，發送失敗或非 2xx 只記 log、絕不拋出例外中斷排程。
export async function sendTeamsAlert(env, body, label) {
  if (!env.TEAMS_WEBHOOK_URL) return;
  try {
    const res = await postTeamsCard(env, body);
    if (!res.ok) console.error(`${label} Teams webhook responded with error`, res.status, await res.text());
  } catch (e) {
    console.error(`${label} Teams webhook failed`, e);
  }
}
