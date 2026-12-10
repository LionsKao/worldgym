import { CRAWLER_UA_PATTERN } from "../worker/src/crawlers.js";

// 只開放台灣 IP：cf.country 沒有值(如本機開發)就放行，避免擋掉自己測試。
// 已知的搜尋引擎/AI/社群預覽爬蟲另外放行（不限地區），不然 Google/AI 爬蟲多半從海外機房發request，
// 光靠 robots.txt 是擋不住這層 IP 限制的，永遠爬不到內容。User-Agent 可以偽造，但這裡放行後看到的
// 也只是原本任何訪客都能公開查到的課表資料，偽造成本大於利益，風險可接受。
// UA 清單（CRAWLER_UA_PATTERN）直接 import 自 worker/src/crawlers.js，Worker 與 Pages 共用同一份，
// 要增減爬蟲只改那裡（Pages Functions 打包時本來就會把 import 的 worker/src 檔案一起包進去）。
// Google-InspectionTool：Search Console「網址審查／即時測試」用的 UA，不含 Googlebot 字樣，
// 之前沒放行導致從海外機房發出的即時測試一律 403（GoogleOther 是 Google 另一支通用爬蟲，一併補上）。
// Google-Site-Verification：Search Console「擁有權驗證」（HTML 標記、HTML 檔案、Google Analytics 這幾種要抓頁面的方式）
// 用的 UA，同樣不含 Googlebot 字樣，沒放行的話海外機房發出的驗證與定期複查都會 403、擁有權就驗不過。

// robots.txt / sitemap.xml / llms.txt 本來就是公開給爬蟲與 AI 讀的，一律放行，不看 UA 也不看 IP：
// Search Console 抓 sitemap 的 UA 不一定在上面的白名單內，海外抓取被 403 會顯示「無法讀取 Sitemap」；
// llms.txt 是給各家 AI 讀的站點摘要，AI 的抓取 UA 五花八門、清單永遠追不完，擋了就沒有意義。
// 這三個檔只放摘要與分店網址索引，都是任何訪客本來就能公開查到的資訊。
// /sitemap-static.xml：暫時的對照用靜態 sitemap（內容是某一刻的動態 sitemap 快照），用來診斷 Search Console
// 一直顯示「無法讀取 Sitemap」是不是動態 Function 造成的；問題釐清後連同根目錄的 sitemap-static.xml 一起刪掉。
const PUBLIC_CRAWLER_PATHS = new Set(["/robots.txt", "/sitemap.xml", "/sitemap-static.xml", "/llms.txt"]);

// 海外 IP 被擋時回的 403 頁（根目錄 403.html，仿 404.html）要靠 style.css 才有樣式，所以 style.css 本身不能也被 403 擋掉；
// 它是任何訪客都能直接下載的公開檔案，放行沒有風險。其餘資源（script.js、icons 等）照舊擋。
const PUBLIC_ASSET_PATHS = new Set(["/style.css"]);

// 海外被擋時：瀏覽器開頁面（GET + Accept 含 text/html）回帶樣式的 403 頁，其餘請求（腳本、API、爬蟲）維持純文字 Forbidden。
// 403.html 取自 env.ASSETS（直接讀靜態資源，不會再進這個 middleware）；讀不到就退回純文字，不讓錯誤頁本身出錯。
// Pages 會把 /403.html 轉址到 /403，所以直接要 /403。
async function forbiddenResponse(context) {
  const plain = () => new Response("Forbidden", { status: 403 });
  const { request, env } = context;
  if (request.method !== "GET" || !(request.headers.get("Accept") || "").includes("text/html") || !env.ASSETS) {
    return plain();
  }
  try {
    const page = await env.ASSETS.fetch(new Request(new URL("/403", request.url)));
    if (!page.ok) return plain();
    const headers = new Headers(page.headers);
    headers.set("Content-Type", "text/html; charset=utf-8");
    headers.set("Cache-Control", "no-store");
    headers.set("X-Robots-Tag", "noindex, nofollow");
    headers.delete("ETag");
    return new Response(page.body, { status: 403, headers });
  } catch {
    return plain();
  }
}

// 部署會把整個 repo 根目錄當成靜態資源發布（Pages 不吃 .assetsignore），這些不是網站的一部分、
// 不該被公開讀取：後端原始碼與設定、專案文件、工具設定檔、點開頭的檔案（.gitignore、.claude/ …）。
// 一律回 404，跟「這個路徑不存在」看起來一樣；不看 UA 也不看 IP（爬蟲也不該抓到）。
// 路徑先 decode 再比對，避免用 /%77orker/ 這類百分比編碼繞過。
const BLOCKED_TOP_DIRS = new Set(["worker", "hosting", "functions", "docs", "node_modules", "unused", "private", "dist"]);
function isBlockedPath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname).toLowerCase();
  } catch {
    return true; // 編碼不合法的路徑直接擋掉
  }
  const segments = decoded.split("/").filter(Boolean);
  if (segments.length === 0) return false;
  if (BLOCKED_TOP_DIRS.has(segments[0])) return true;
  // 點開頭的檔案/目錄一律擋，只有 .well-known（憑證驗證、安全聯絡資訊等標準用途）放行。
  if (segments.some((seg) => seg.startsWith(".") && seg !== ".well-known")) return true;
  return decoded.endsWith(".md") || decoded.endsWith(".toml");
}

export async function onRequest(context) {
  const { pathname } = new URL(context.request.url);
  if (isBlockedPath(pathname)) {
    return new Response("Not Found", { status: 404 });
  }
  if (PUBLIC_CRAWLER_PATHS.has(pathname) || PUBLIC_ASSET_PATHS.has(pathname)) {
    return context.next();
  }
  const country = context.request.cf?.country;
  if (country && country !== "TW") {
    const ua = context.request.headers.get("User-Agent") || "";
    if (!CRAWLER_UA_PATTERN.test(ua)) {
      return forbiddenResponse(context);
    }
  }
  return context.next();
}
