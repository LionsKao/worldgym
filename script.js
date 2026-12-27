// GA4 初始化（原本獨立的 ga-init.js，併入這裡少一次阻塞腳本請求；
// 只有本檔的 trackEvent 呼叫 gtag，這裡提早宣告、等 window load 再非同步載入 gtag/js）。
window.dataLayer = window.dataLayer || [];
function gtag(){ window.dataLayer.push(arguments); }
gtag("js", new Date());
gtag("config", "G-Q7NZN45T0D");
function onWindowLoad(fn){
  if (document.readyState === "complete") fn();
  else window.addEventListener("load", fn, { once: true });
}
onWindowLoad(() => {
  const s = document.createElement("script");
  s.async = true;
  s.src = "https://www.googletagmanager.com/gtag/js?id=G-Q7NZN45T0D";
  document.head.appendChild(s);
});

// 課表查詢、分店/課程/老師篩選選項都由 Cloudflare Worker + D1 提供（API 網域 WORKER_BASE 在 common.js）。
// 篩選後結果超過這個筆數就視為條件太寬鬆，不導到結果頁、只在查詢按鈕上提示使用者多加篩選。
const RESULT_COUNT_WARN_LIMIT = 250;

// 篩選區的六個群組（對應 input 的 name）：網址參數、分享網址、我的最愛、重設、儲存選擇都用這份順序。
const FILTER_GROUPS = ["day", "time", "branch", "room", "course", "teacher"];
// 各群組勾選結果存在 localStorage 的 key（wg_selected_day、wg_selected_time ...）
const selectionKey = (name) => `wg_selected_${name}`;
const SELECTION_STORAGE_KEYS = FILTER_GROUPS.map(selectionKey);

// 打自家 Worker API 的 POST（body 一律 JSON），回傳 fetch 的 Promise。
function postJson(path, body){
  return fetch(`${WORKER_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
// 打點類請求：失敗靜默吞掉，不影響前台體驗、不重試。
function fireAndForgetPost(path, body){
  postJson(path, body).catch(() => {});
}
// 讀 localStorage（useSession=true 則是 sessionStorage）裡的 JSON：沒有、格式壞掉、被瀏覽器擋掉都回 fallback。
// 讀寫 localStorage／sessionStorage 一律走下面這幾個函式：儲存空間滿了、或被瀏覽器擋住（無痕、關閉 cookie）時，
// 讀寫甚至連取得 localStorage 本身都可能丟例外。這些只是「記住使用者的選擇」的便利功能，失敗了不能讓查詢、渲染跟著失敗
// （以前寫入丟例外，會被 runSearchAndShowResults 的 catch 當成「網路連線異常」，成功的查詢結果也出不來）。
// 寫入失敗只留一則 console 警告，回傳 false。
function readStored(key, useSession = false){
  try { return (useSession ? sessionStorage : localStorage).getItem(key); }
  catch(e){ return null; }
}
function writeStored(key, value, useSession = false){
  try { (useSession ? sessionStorage : localStorage).setItem(key, value); return true; }
  catch(e){ console.warn("寫入儲存空間失敗", key, e); return false; }
}
function removeStored(key){
  try { localStorage.removeItem(key); }
  catch(e){ /* 取不到儲存空間就當沒有東西可清 */ }
}
function readStoredJson(key, fallback, useSession = false){
  try { return JSON.parse(readStored(key, useSession)) || fallback; }
  catch(e){ return fallback; }
}
function writeStoredJson(key, value, useSession = false){
  return writeStored(key, JSON.stringify(value), useSession);
}

// 課表通知（Web Push）：VAPID public key，跟 worker/.dev.vars 的 VAPID_PUBLIC_KEY 是同一組 key pair。
const VAPID_PUBLIC_KEY = "BCcFfPhUxaUYFMtosUu21nd24j5El9YcuYNndb3Ll0_rjC-SwSnT4YvQfi7nVTuQWYjIiDlZqG1jrZrwi7uuw4k";

// 網址帶 ?pwa=1 等同貼 localStorage.setItem("wg_debug_force_pwa","1")，方便直接分享測試連結，不用開 Console。
// 寫進 localStorage 才不會在查詢送出後被 buildShareUrl 換掉網址（只保留篩選參數）就失效。
if (new URLSearchParams(location.search).get("pwa") === "1"){
  writeStored("wg_debug_force_pwa", "1");
}

// 臨時公告（例如颱風提醒）：沿用廣告 banner 的位置，純文字、沒有連結；今天（台灣）早於 endDate 才顯示，
// 過期自動消失。優先於廣告，公告期間不載入廣告、也不送廣告點擊統計。
// 下次要發公告就改 text、startDate（含當天）與 endDate（「不含當天」的結束日），一併設好 icon、accent（預設 fa-bullhorn、var(--navy)），script.js 版號加一。
const SITE_NOTICE = {
  text: "12/25 部分課程縮課，詳情請見官方網站",
  startDate: "2026-12-25", // 含當天
  endDate: "2026-12-26", // 不含當天（12/25 00:00～23:59 顯示）
  icon: "fa-bookmark", // 圖示 class（沒特別要求就用 fa-bullhorn）
  accent: "var(--amber)", // 圖示標籤底色（沒特別要求就用 var(--navy)）
};
const siteNoticeActive = () => todayIso() >= SITE_NOTICE.startDate && todayIso() < SITE_NOTICE.endDate; // todayIso 來自 common.js
const showSiteNotice = siteNoticeActive(); // 載入時定一次：頁面開著跨過結束日也不會變成「看得到公告卻被當廣告統計」

// 廣告文案：內容改由 D1 的 ads table 提供（上下架時間 + enabled 開關），
// 首頁載入時打 /ads 拿目前生效中的廣告，隨機挑一則顯示，同一個工作階段（頁面沒重整）
// 就固定顯示那一則，不會再輪播切換。每則廣告各自帶自己的連結，換廣告時同步換外層 <a> 的 href。
let AD_BANNERS = [];
let currentAdIndex = 0;
// 廣告曝光/點擊落地存進 D1（跟 GA4 的 trackEvent 分開），失敗靜默吞掉，不影響前台體驗、不重試。
// 本機開發(localhost/127.0.0.1)不計入，避免測試把廣告曝光/點擊數字洗掉。
function isAdTrackingExcluded(){
  return ["localhost", "127.0.0.1"].includes(location.hostname);
}

// 點擊是低頻、有明確意圖的事件，直接送單筆即可，不用跟曝光一起排隊等 batch。
function trackAdClick(adId){
  if (!adId || isAdTrackingExcluded()) return;
  fireAndForgetPost("/trackAdEvent", { adId, type: "click" });
}

// 廣告一個工作階段只隨機挑一則顯示（不輪播），曝光先攢在記憶體裡，
// 使用者切到背景或離開頁面時才送出，見 flushAdImpressions()。
let adImpressionBuffer = [];
function bufferAdImpression(adId){
  if (!adId || isAdTrackingExcluded()) return;
  adImpressionBuffer.push(adId);
}

// 分頁切到背景/即將卸載時呼叫，優先用 sendBeacon 確保即使頁面馬上關閉也送得出去（沒有 sendBeacon 才退回 fetch）。
// 清空 buffer 前先複製一份，避免送出中途又有新曝光被吃掉。
// 曾經用 setInterval 每 30 秒定時 flush 一次（廣告輪播年代留下的保險機制），拿掉了：
// 現在一個工作階段最多只有 1 筆曝光，visibilitychange／pagehide 這兩個事件已經夠涵蓋所有離開頁面
// 的情境，不需要手機上一直醒著的計時器（省電）。
function flushAdImpressions(){
  if (adImpressionBuffer.length === 0) return;
  const events = adImpressionBuffer.map((adId) => ({ adId, type: "impression" }));
  adImpressionBuffer = [];
  const payload = JSON.stringify({ events });
  if (navigator.sendBeacon){
    navigator.sendBeacon(`${WORKER_BASE}/trackAdEvents`, new Blob([payload], { type: "text/plain" }));
    return;
  }
  fireAndForgetPost("/trackAdEvents", { events });
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) flushAdImpressions();
});
window.addEventListener("pagehide", flushAdImpressions);

// 老師/課程/分店查詢次數落地存進 D1，用來給 admin.html 統計「哪些老師/課程/分店最常被查」。
// 同一裝置 30 分鐘內重複查同一個值只算 1 次，避免上一頁/重查造成洗次數。
// 一次查詢常常同時勾多個老師/課程/分店，三種各自去重篩選完之後合成一個 payload，
// 一次 fetch 打 /trackSearchEvents 讓 worker 一次 batch 寫完，不要選了幾個就發幾個獨立 request。
const SEARCH_COUNT_DEDUPE_WINDOW_MS = 30 * 60 * 1000;
function makeSearchCountFilter(dedupeKey){
  return function filterLoggable(values){
    const map = readStoredJson(dedupeKey, {});
    const now = Date.now();
    for (const k of Object.keys(map)){
      if (now - map[k] > SEARCH_COUNT_DEDUPE_WINDOW_MS) delete map[k];
    }
    const loggable = [];
    for (const value of values || []){
      if (!value) continue;
      const last = map[value];
      if (last && now - last < SEARCH_COUNT_DEDUPE_WINDOW_MS) continue;
      map[value] = now;
      loggable.push(value);
    }
    writeStoredJson(dedupeKey, map);
    return loggable;
  };
}
const filterLoggableTeachers = makeSearchCountFilter("wg_teacher_search_dedupe");
const filterLoggableCourses = makeSearchCountFilter("wg_course_search_dedupe");
const filterLoggableBranches = makeSearchCountFilter("wg_branch_search_dedupe");
function logSearchEvents(teachers, courses, branches){
  const payload = {
    teachers: filterLoggableTeachers(teachers),
    courses: filterLoggableCourses(courses),
    branches: filterLoggableBranches(branches),
  };
  if (payload.teachers.length === 0 && payload.courses.length === 0 && payload.branches.length === 0) return;
  fireAndForgetPost("/trackSearchEvents", payload);
}

// 整體查詢量落地存進 D1，每次真的送出查詢就打一次，不去重，用來看使用量趨勢。
// resultCount 記錄這次查詢實際顯示的課程數，沒結果或結果太多沒顯示時傳 0。
function logSearchEvent(resultCount){
  fireAndForgetPost("/trackSearch", { resultCount });
}

// 沒有帳號系統，只能用存在 localStorage 的匿名 id 估算「幾個人」用過某個功能，
// 不會拿去對應任何個人資料，純粹統計用。
const CLIENT_ID_KEY = "wg_client_id";
function getClientId(){
  let id = readStored(CLIENT_ID_KEY);
  if (!id){
    id = crypto.randomUUID();
    writeStored(CLIENT_ID_KEY, id);
  }
  return id;
}

// 我的最愛使用量落地存進 D1：add 是成功建立一個最愛、apply 是點最愛套用篩選，不去重，
// 用來在 admin.html 看「多少人做起來」跟「做起來後按了幾次」。
function logFavoriteEvent(type){
  // 打點絕不能擋住主流程：沒有 crypto.randomUUID 的舊瀏覽器在 getClientId() 會丟例外，
  // 而呼叫端（加入最愛、套用最愛）在這一行之後還有事要做（關視窗、送出查詢）。
  try {
    fireAndForgetPost("/trackFavorite", { clientId: getClientId(), type });
  } catch(e){
    console.warn("最愛打點失敗", e);
  }
}
// 廣告連結只收 http(s)：ads.url 是寫在資料庫裡的字串，會直接變成 <a href>，
// 要是不小心（或被人）寫成 javascript: 之類，點下去就會執行。不合格的廣告當作沒有這則。
function hasWebUrl(ad){
  try {
    return ["http:", "https:"].includes(new URL(ad.url).protocol);
  } catch(err){
    return false;
  }
}
function withUtmSource(url){
  try {
    const u = new URL(url);
    u.searchParams.set("utm_source", "worldgym.pages.dev");
    u.searchParams.set("utm_medium", "referral");
    return u.toString();
  } catch(err){
    return url;
  }
}

// 一次工作階段只隨機挑一則廣告顯示，不再輪播；使用者要看到別的廣告只能重新整理頁面（等同開新的工作階段）。
// 橫幅在 index.html 裡預設就是 hidden、也沒有預設文字與連結：沒有生效中的廣告時完全不會出現，
// 不會在等 /ads 回應的那段時間先閃一下舊內容再消失；有廣告才在這裡填內容並顯示。
function initAdBanner(){
  const banner = document.getElementById("adBanner");
  const el = document.getElementById("adBannerText");
  if (!banner || !el) return;
  if (showSiteNotice){
    el.textContent = SITE_NOTICE.text;
    banner.removeAttribute("href");
    const tag = banner.querySelector(".ad-banner-tag");
    tag.setAttribute("aria-label", "公告");
    tag.innerHTML = `<i class="fa-solid fa-fw ${SITE_NOTICE.icon}"></i>`;
    tag.style.setProperty("--accent", SITE_NOTICE.accent);
    banner.classList.remove("hidden");
    return;
  }
  if (AD_BANNERS.length === 0) return;
  currentAdIndex = Math.floor(Math.random() * AD_BANNERS.length);
  el.textContent = AD_BANNERS[currentAdIndex].text;
  banner.href = withUtmSource(AD_BANNERS[currentAdIndex].url);
  banner.classList.remove("hidden");
  bufferAdImpression(AD_BANNERS[currentAdIndex].id);
}
// /ads 本機短效快取（SWR）：回訪者在遮罩收掉前就同步畫出廣告（或維持隱藏），
// 背景抓回的新清單只寫回 localStorage 給下次開頁用，當次絕不中途插入或抽掉橫幅，避免頂部版面跳動。
// 首次造訪（無快取）則在 init() 收遮罩前給最多 ADS_COLD_WAIT_MS 上限等待；逾時就只寫入快取給下次，當次絕不中途插入造成 CLS。
const ADS_CACHE_KEY = "wg_cache_ads";
const ADS_CACHE_TTL_MS = 30 * 60 * 1000;
const ADS_COLD_WAIT_MS = 150;
let adsColdFetchPromise = null;
let adsColdWindowClosed = false;
function readCachedAds(){
  const cached = readStoredJson(ADS_CACHE_KEY, null);
  if (!cached || typeof cached.at !== "number" || !Array.isArray(cached.ads)) return null;
  if (Date.now() - cached.at >= ADS_CACHE_TTL_MS) return null;
  return cached.ads.filter(hasWebUrl);
}
if (showSiteNotice){
  initAdBanner();
} else {
  const cachedAds = readCachedAds();
  if (cachedAds !== null){
    AD_BANNERS = cachedAds;
    initAdBanner();
    fetchJson(`${WORKER_BASE}/ads`)
      .then((data) => {
        const ads = Array.isArray(data.ads) ? data.ads.filter(hasWebUrl) : [];
        writeStoredJson(ADS_CACHE_KEY, { at: Date.now(), ads });
      })
      .catch(() => {});
  } else {
    adsColdFetchPromise = fetchJson(`${WORKER_BASE}/ads`)
      .then((data) => {
        AD_BANNERS = Array.isArray(data.ads) ? data.ads.filter(hasWebUrl) : [];
        writeStoredJson(ADS_CACHE_KEY, { at: Date.now(), ads: AD_BANNERS });
      })
      .catch(() => { AD_BANNERS = []; })
      .finally(() => {
        if (!adsColdWindowClosed) initAdBanner();
      });
  }
}
document.querySelector(".ad-banner")?.addEventListener("click", () => {
  if (showSiteNotice) return;
  trackEvent("click_ad_banner", { ad_text: document.getElementById("adBannerText")?.textContent });
  trackAdClick(AD_BANNERS[currentAdIndex]?.id);
});

// 鈴鐺只在「已安裝成 standalone PWA」才顯示，不要求通知權限已授權（未授權按下去會先跳說明 modal）。
// 除錯用旁路：正式環境使用者不會知道這個 localStorage key，只是方便開發時在一般分頁看到鈴鐺。
function isPWAInstalled(){
  if (readStored("wg_debug_force_pwa") === "1") return true;
  return isStandaloneDisplay();
}

if ("serviceWorker" in navigator){
  onWindowLoad(() => navigator.serviceWorker.register("sw.js").catch((e) => console.error("service worker 註冊失敗", e)));
}

function urlBase64ToUint8Array(base64String){
  const padding = "=".repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

// 取得（或建立）目前裝置的 push subscription。權限已授權時 subscribe() 不會再跳提示。
async function ensurePushSubscription(){
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub){
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
    });
  }
  return sub;
}

// 課表通知：登記狀態存這個 Map，id -> { id, branchSlug, ..., classAt, remindAt, remindMinutes }（來自 /myReminders 或剛登記完的回應）。
const registeredReminders = new Map();
// 避免冷啟動背景預載（preloadRegisteredReminders）晚到時，把使用者期間已取消或剛由通知頁更新過的狀態倒退覆寫。
const cancelledReminderIds = new Set();
let reminderListSyncSeq = 0;
// 代課列有指定 classDate（只比對該實際日期），固定班表比對本週或下週同一天（避免 8–14 天後的代課提醒跟固定班互相撞到）。
function findRegisteredReminder({ branchSlug, dayOfWeek, startTime, className, teacherName, classDate, rowDate }){
  const dayNum = Number(dayOfWeek);
  for (const r of registeredReminders.values()){
    if (
      r.branchSlug !== branchSlug || Number(r.dayOfWeek) !== dayNum ||
      r.startTime !== startTime || r.className !== className || r.teacherName !== teacherName
    ) continue;
    const recDate = r.classAt?.slice(0, 10) || "";
    if (classDate){
      if (recDate === classDate) return r;
    } else if (!recDate || !rowDate || recDate === rowDate || recDate === addDaysIso(rowDate, 7)){
      return r;
    }
  }
  return undefined;
}
function findRegisteredReminderForBell(bell){
  return findRegisteredReminder({
    branchSlug: bell.dataset.branchSlug,
    dayOfWeek: bell.dataset.dayOfWeek,
    startTime: bell.dataset.startTime,
    className: bell.dataset.className,
    teacherName: bell.dataset.teacherName,
    classDate: bell.dataset.classDate || "",
    rowDate: bell.dataset.rowDate || "",
  });
}
// 推播通知點擊開啟的網址：只帶這堂課所屬分店與教室短代碼（不到 60 字），
// 避免送 location.href 在多篩選條件下超過後端 500 字上限而回 400。
function buildReminderClickUrl(bell){
  const branchCode = BRANCH_URL_CODE[bell.dataset.branchSlug] ?? bell.dataset.branchSlug;
  const roomCode = ROOM_URL_CODE[bell.dataset.roomName] || "1";
  const params = new URLSearchParams({ branch: branchCode, room: roomCode });
  return `${location.origin}/?${params.toString()}`;
}
// 鈴鐺是 <i> 圖示，沒有文字，名稱靠 aria-label；已登記時按下去是取消，所以名稱跟著狀態換。
function setBellLabel(bell, armed){
  bell.setAttribute("aria-label", armed ? "取消上課提醒" : "設定上課提醒");
}
// 查詢結果區的鈴鐺跟「通知」清單共用同一份 registeredReminders，其中一邊變動後呼叫這個同步畫面狀態。
function syncResultBellsToRegistered(){
  document.querySelectorAll("#resultArea .bell-icon").forEach((bell) => {
    const existing = findRegisteredReminderForBell(bell);
    setBellLabel(bell, !!existing);
    if (existing){
      bell.classList.add("armed");
      bell.classList.remove("fa-bell");
      bell.classList.add("fa-bell-slash");
      bell.dataset.reminderId = existing.id;
    } else {
      bell.classList.remove("armed");
      bell.classList.remove("fa-bell-slash");
      bell.classList.add("fa-bell");
      delete bell.dataset.reminderId;
    }
    setResultRowNotifyLine(bell, existing);
  });
}
// 查詢結果列底下顯示「會在 mm/dd 週幾 hh:mm 通知你（課前 N 分鐘）」，跟通知清單頁那行文字共用同一個 fillReminderNotifyText。
// reminder 是 registeredReminders 裡的紀錄，沒登記就傳 undefined（把那一行拿掉）。
function setResultRowNotifyLine(bell, reminder){
  const content = bell.closest(".result-row")?.querySelector(".result-row-content");
  if (!content) return;
  let notifyLine = content.querySelector(".reminder-notify-time");
  if (reminder?.remindAt){
    if (!notifyLine){
      notifyLine = document.createElement("div");
      notifyLine.className = "reminder-notify-time";
      content.appendChild(notifyLine);
    }
    fillReminderNotifyText(notifyLine, reminder);
  } else if (notifyLine){
    notifyLine.remove();
  }
}

// 畫面上的時間維持「0830」；螢幕閱讀器會把它當一個數字念（「八百三十」），所以視覺那份藏起來（aria-hidden），
// 另放一份看不見的「8點30分」。下載圖片會排除 .visually-hidden，不受影響。
function appendTimeWithSpoken(parent, hhmm){
  const visual = document.createElement("span");
  visual.setAttribute("aria-hidden", "true");
  visual.textContent = hhmm;
  const spoken = document.createElement("span");
  spoken.className = "visually-hidden spoken-time";
  spoken.textContent = spokenTime(hhmm);
  parent.append(visual, spoken);
}

// 「會在 mm/dd 週幾 hhmm 通知你（課前 N 分鐘）」：結果列底下與通知清單共用。
// remindAt 是 "YYYY-MM-DDTHH:mm:ss+08:00" 格式的字串，直接切字串取值，避免瀏覽器時區再轉一次。
function fillReminderNotifyText(el, reminder){
  const lead = reminder.remindMinutes || DEFAULT_REMIND_MINUTES;
  const m = reminder.remindAt.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m){
    el.textContent = `會在 ${reminder.remindAt} 通知你（課前 ${lead} 分鐘）`;
    return;
  }
  const [, year, month, date, hour, minute] = m;
  const weekday = WEEKDAY_LABEL[weekdayOfIso(`${year}-${month}-${date}`)];
  el.replaceChildren(document.createTextNode(`會在 ${month}/${date} 週${weekday} `));
  appendTimeWithSpoken(el, `${hour}${minute}`);
  el.append(document.createTextNode(` 通知你（課前 ${lead} 分鐘）`));
}

// 課前提醒可選的分鐘數，要跟 worker/src/reminders.js 的 REMIND_MINUTES_OPTIONS（後端白名單）、
// index.html 的 remindLead 三個 radio 一致。上次選的記在 localStorage，下次開視窗時預選。
const REMIND_MINUTES_OPTIONS = [30, 60, 90];
const DEFAULT_REMIND_MINUTES = 30;
const REMIND_MINUTES_KEY = "wg_remind_minutes";
function readRemindMinutes(){
  const n = parseInt(readStored(REMIND_MINUTES_KEY), 10);
  return REMIND_MINUTES_OPTIONS.includes(n) ? n : DEFAULT_REMIND_MINUTES;
}

const REMINDER_EMPTY_HTML = '<div class="empty-hint" id="reminderEmptyHint">沒有通知</div>';
const REMINDER_ERROR_HTML = '<div class="empty-hint" id="reminderEmptyHint">無法讀取通知，請稍後再試</div>';
let pendingReminderBell = null;
async function registerReminderForBell(bell, remindMinutes){
  bell.classList.add("busy");
  try{
    const sub = await ensurePushSubscription();
    const body = {
      branchSlug: bell.dataset.branchSlug,
      branchName: bell.dataset.branchName,
      className: bell.dataset.className,
      teacherName: bell.dataset.teacherName,
      roomName: bell.dataset.roomName,
      dayOfWeek: parseInt(bell.dataset.dayOfWeek, 10),
      startTime: bell.dataset.startTime,
      remindMinutes,
      pushSubscription: sub.toJSON(),
      clickUrl: buildReminderClickUrl(bell),
      ...(bell.dataset.classDate ? { classDate: bell.dataset.classDate } : {}),
    };
    const data = await readJsonOrThrow(await postJson("/registerReminder", body));
    cancelledReminderIds.delete(data.id);
    registeredReminders.set(data.id, { ...body, id: data.id, classAt: data.classAt, remindAt: data.remindAt, remindMinutes: data.remindMinutes });
    syncResultBellsToRegistered();
    trackEvent("register_reminder", { class_name: bell.dataset.className, teacher_name: bell.dataset.teacherName, lead_minutes: remindMinutes });
  } catch(e){
    console.error(e);
    const msg = e?.message === "remind_time_passed" ? "已超過這堂課的提醒時間"
      : e?.message === "reminder_limit_reached" ? "通知數量已達上限，請先取消部分通知"
      : e?.message === "rate_limited" ? "操作太頻繁，請稍後再試"
      : "設定通知失敗，請稍後再試";
    showPillWarning(bell, msg);
  } finally {
    bell.classList.remove("busy");
  }
}
// 取消一則已登記的通知（結果頁的鈴鐺、「通知」清單的鈴鐺共用）。
async function cancelReminderRequest(id){
  const sub = await ensurePushSubscription();
  const res = await postJson("/cancelReminder", { id, subscriptionEndpoint: sub.endpoint });
  // fetch 遇到 429／500 也是正常 resolve：不檢查的話，畫面會顯示「已取消」，伺服器卻還留著，課前照樣收到通知。
  if (!res.ok) throw new Error(`cancelReminder failed: ${res.status}`);
}
// 這個 push subscription 底下所有還沒發送的通知。讀取失敗要丟錯，不能回空陣列——
// 呼叫端會把空陣列當成「沒有通知」，把畫面與登記記錄都清掉。
async function fetchMyReminders(endpoint){
  const data = await fetchJson(`${WORKER_BASE}/myReminders?endpoint=${encodeURIComponent(endpoint)}`);
  return data.reminders || [];
}
async function cancelReminderForBell(bell){
  bell.classList.add("busy");
  try{
    const id = bell.dataset.reminderId;
    await cancelReminderRequest(id);
    if (id){
      cancelledReminderIds.add(id);
      registeredReminders.delete(id);
    }
    syncResultBellsToRegistered();
    trackEvent("cancel_reminder", { class_name: bell.dataset.className, teacher_name: bell.dataset.teacherName, source: "result_bell" });
  } catch(e){
    console.error(e);
    showPillWarning(bell, "取消通知失敗，請稍後再試");
  } finally {
    bell.classList.remove("busy");
  }
}
async function handleBellClick(bell){
  if (bell.classList.contains("busy")) return;
  if (bell.classList.contains("armed")){
    await cancelReminderForBell(bell);
    return;
  }
  openReminderModal(bell);
}

function canLoadReminders(){
  return isPWAInstalled() && typeof Notification !== "undefined" && Notification.permission === "granted";
}
// 「通知」清單：畫出目前這個 push subscription 底下所有已登記的通知。沒授權/沒訂閱就顯示空清單。
async function renderReminderList(){
  const grid = document.getElementById("reminderGrid");
  if (!canLoadReminders()){
    grid.replaceChildren();
    return;
  }
  let list;
  try{
    const sub = await ensurePushSubscription();
    list = await fetchMyReminders(sub.endpoint);
  } catch(e){
    console.error(e);
    // 讀取失敗（網路、被限流、伺服器錯誤）不是「沒有通知」：清單與登記記錄維持原樣，
    // 只有畫面上原本什麼都沒有時才提示讀取失敗。
    if (grid.children.length === 0) grid.innerHTML = REMINDER_ERROR_HTML;
    return;
  }
  reminderListSyncSeq++;
  registeredReminders.clear();
  list.forEach((r) => registeredReminders.set(r.id, r));
  syncResultBellsToRegistered();

  if (list.length === 0){
    grid.innerHTML = REMINDER_EMPTY_HTML;
    return;
  }
  const fragment = document.createDocumentFragment();
  list.forEach((r) => {
    const row = document.createElement("div");
    row.className = "result-row reminder-row";
    row.dataset.reminderId = r.id;
    const text = document.createElement("div");
    text.className = "reminder-text";
    const mainLine = document.createElement("div");
    mainLine.appendChild(document.createTextNode(`${r.branchName} 週${WEEKDAY_LABEL[r.dayOfWeek]} `));
    appendTimeWithSpoken(mainLine, r.startTime.replace(":", ""));
    mainLine.appendChild(document.createTextNode(` ${r.className} `));
    const teacherSpan = document.createElement("span");
    teacherSpan.className = "reminder-teacher";
    teacherSpan.textContent = r.teacherName;
    mainLine.appendChild(teacherSpan);
    text.appendChild(mainLine);
    if (r.remindAt){
      const notifyLine = document.createElement("div");
      notifyLine.className = "reminder-notify-time";
      fillReminderNotifyText(notifyLine, r);
      text.appendChild(notifyLine);
    }
    row.appendChild(text);
    const bell = document.createElement("i");
    bell.className = "fa-solid fa-bell-slash reminder-cancel-bell";
    bell.setAttribute("role", "button");
    bell.tabIndex = 0;
    bell.setAttribute("aria-label", "取消通知");
    row.appendChild(bell);
    fragment.appendChild(row);
  });
  grid.replaceChildren(fragment);
}
document.getElementById("reminderGrid").addEventListener("click", async (e) => {
  const bell = e.target.closest(".reminder-cancel-bell");
  if (!bell || bell.classList.contains("busy")) return;
  const row = bell.closest(".reminder-row");
  const id = row.dataset.reminderId;
  bell.classList.add("busy");
  try{
    await cancelReminderRequest(id);
    const cancelledReminder = registeredReminders.get(id) || null;
    if (id) cancelledReminderIds.add(id);
    registeredReminders.delete(id);
    syncResultBellsToRegistered();
    trackEvent("cancel_reminder", { class_name: cancelledReminder?.className, teacher_name: cancelledReminder?.teacherName, source: "reminder_list" });
    const overlay = document.createElement("div");
    overlay.className = "reminder-cancel-overlay";
    overlay.setAttribute("role", "status"); // 先掛上空的 live region 再填字，螢幕閱讀器才會念出「通知已取消」
    row.appendChild(overlay);
    overlay.textContent = "通知已取消";
    void overlay.offsetHeight;
    overlay.classList.add("visible");
    setTimeout(() => {
      row.classList.add("fading-out");
      setTimeout(() => {
        // 鍵盤焦點還在這一列時，列被移除焦點會掉回頁首：先移到下一列（沒有就上一列、再沒有就返回鍵）的取消鈕。
        if (row.contains(document.activeElement)){
          const next = row.nextElementSibling || row.previousElementSibling;
          (next?.querySelector(".reminder-cancel-bell") || document.getElementById("mailBackBtn"))?.focus({ preventScroll: true });
        }
        row.remove();
        if (document.getElementById("reminderGrid").children.length === 0){
          document.getElementById("reminderGrid").innerHTML = REMINDER_EMPTY_HTML;
        }
      }, 250);
    }, 1000);
  } catch(e){
    console.error(e);
    showPillWarning(bell, "取消通知失敗，請稍後再試");
    bell.classList.remove("busy");
  }
});

// 頁面載入時,如果通知權限已經授權過、也已經有 push subscription,先把已登記的通知讀回來,
// 讓一開始查詢課表結果時鈴鐺就能正確顯示黃色,不用先跑去「通知」清單那邊才會同步。
async function preloadRegisteredReminders(){
  if (!canLoadReminders()) return;
  const seq = reminderListSyncSeq;
  try{
    // 尚無 active Service Worker（例如剛裝 PWA 或剛清網站資料）時不可能已有 push subscription，
    // 直接離開避免在 window.load 註冊 SW 之前白卡在 navigator.serviceWorker.ready。
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg?.active) return;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    const list = await fetchMyReminders(sub.endpoint);
    if (seq !== reminderListSyncSeq) return; // 期間通知頁已拉回更新的完整清單，略過過期預載
    list.forEach((r) => {
      if (!cancelledReminderIds.has(r.id) && !registeredReminders.has(r.id)){
        registeredReminders.set(r.id, r);
      }
    });
  } catch(e){
    console.error(e);
  }
}

// slug -> Google Maps 連結，從 #branchGrid 分店 checkbox 的 data-map-url 讀進來（不是每間分店都有）。
let BRANCH_MAP_URLS = {};
// 分店 slug 在網址參數裡很長，選很多間會讓網址爆長，改用這份固定順序表的位置當短代碼。
// 順序要保持不變、只能往後附加（跟 worker/src/branches-seed.js 同一個順序），不然舊的分享網址會解碼出錯的分店。
// 關店的分店（seed 標 closed）也要留著佔位；它沒有分店 pill，舊網址解碼出來勾不到任何東西。
const BRANCH_SLUG_ORDER = ["taipei-101","taipei-minsheng","taipei-gongguan","taipei-station","taipei-dazhi","taipei-changchun","taipei-minquan-east","taipei-nanjing","taipei-daan","taipei-tonling","taipei-guangfu","taipei-ximen","taipei-songren","taipei-songlong","taipei-tienmu-dexing","taipei-shilin","taipei-tienmu","taipei-beitou-zhonghe","taipei-neihu","taipei-neihu-fuhwa","new-taipei-banqiao-shuangshi","new-taipei-banciao-chongcing","new-taipei-banqiao-fuzhong","new-taipei-banqiao-zhongshan","new-taipei-xizhi","new-taipei-xike","new-taipei-hsindian","new-taipei-yonghe","new-taipei-yonghe-minquan","new-taipei-zhonghe","new-taipei-jingping","new-taipei-tucheng","new-taipei-sanchong","new-taipei-beihsinzhuang","new-taipei-hsinzhuang","new-taipei-danshui","new-taipei-linkou","taoyuan-taimall","taoyuan-neili","taoyuan-pingzhen","taoyuan-dayou","taoyuan-fuxing","taoyuan-guoqiang","hsinchu-zhonghua","hsinchu-zhongzheng","hsinchu-zhubei","miaoli-yuanli","taichung-xuefu","taichung-meicun","taichung-e-chung","taichung-chongde","taichung-dongshan","taichung-xitun","taichung-liming","taichung-wuri","taichung-fengyuan","taichung-qingshui","taichung-dajia","nantou-caotun","changhua-heping","changhua-yuanlin","chiayi-minzu","tainan-focus","tainan-shulin","tainan-ximen","tainan-yongkang","tainan-shanhua","kaohsiung-zhonghua","kaohsiung-datong-heping","kaohsiung-sogo","kaohsiung-baocheng","kaohsiung-gangshan","kaohsiung-fengshan-zhongshan","pingtung-ziyou","pingtung-chaozhou","yilan-youai","yilan-luodong","hualian-guolian","keelung-xinyi","changhua-lukang","kaohsiung-yangming","yunlin-douliu","taichung-daya","taipei-minsheng-yuanhuan","taipei-neihu-gangqia","taichung-shalu","taoyuan-yangmei","taoyuan-zhongli-zhongyuan","taichung-taiping","miaoli-zhunan","miaoli-toufen","new-taipei-tucheng-haishan","hualien-jian","tainan-rende","tainan-yongkang-yongda","yunlin-huwei","tainan-haian","tainan-annan","tainan-xinying","tainan-anping","hsinchu-xinfeng","hsinchu-zhubei-huaxing","kaohsiung-zuoying","kaohsiung-fengshan-wujia","chiayi-xingye","hsinchu-xiangshan","tainan-zhonghua-east","taoyuan-yiwen","miaoli-zhongzheng","changhua-xihu","taoyuan-bade"];
const BRANCH_URL_CODE = Object.fromEntries(BRANCH_SLUG_ORDER.map((slug, i) => [slug, String(i)]));
const BRANCH_URL_DECODE = Object.fromEntries(BRANCH_SLUG_ORDER.map((slug, i) => [String(i), slug]));
// slug -> { lat, lng }，供依目前位置篩選分店（1km/3km/5km）使用，從 data-lat/data-lng 讀進來。
let BRANCH_COORDS = {};
// 分店 slug → 畫面上的分店名稱，initBranchGrid 讀 pill 時建好，branchSlugToName 查它。
let BRANCH_NAMES = new Map();

function trackEvent(name, params){
  if (typeof gtag === "function") gtag("event", name, params);
}

// 同一次瀏覽（分頁沒關掉前）同一個事件+對象只送一次，避免狂點洗數字。
const SESSION_TRACKED_EVENTS_KEY = "wg_session_tracked_events";
function trackEventOncePerSession(name, dedupValue, params){
  const key = `${name}:${dedupValue}`;
  const tracked = new Set(readStoredJson(SESSION_TRACKED_EVENTS_KEY, [], true));
  if (tracked.has(key)) return;
  tracked.add(key);
  writeStoredJson(SESSION_TRACKED_EVENTS_KEY, [...tracked], true);
  trackEvent(name, params);
}
function trackTeacherEventOncePerSession(name, teacherName){
  trackEventOncePerSession(name, teacherName, { teacher_name: teacherName });
}

// 下一次 search_schedule 事件的觸發來源；送出後會重置回 "manual"。
let searchTriggerSource = "manual";
// 語音查詢的原句顯示在結果頁篩選標籤列最前面（renderActiveFilters）。pendingVoiceTranscript 是語音比對完、
// 尚未送出時暫存的原句（runVoiceProcessing 設定）；resultVoiceTranscript 是這次結果頁要顯示的原句，
// 由 performSearch 決定：只有 triggerSource 是 "voice" 才有值，其他任何查詢（手動、最愛、老師連結）都清成 null。
// 兩者都是 { text: 原句, spans: [[start, end], ...] }，spans 是聽懂的關鍵字在原句裡的字元範圍。
let pendingVoiceTranscript = null;
let resultVoiceTranscript = null;

// 台灣今天的日期 todayIso()、日期加減 addDaysIso() 在 common.js（前後台共用）。
function weekdayOfIso(iso){
  const jsDay = new Date(iso + "T00:00:00").getDay();
  return jsDay === 0 ? 7 : jsDay;
}
// "today"/"tomorrow" 是相對值：存最愛、存分享網址時保留原始字串，
// 只有在真的要送查詢給後端之前才 resolve（見 resolveQueryState）。
// "今天"/"明天" resolve 成實際日期（exactDates），不是星期幾——這兩個字面上就是指「這一天」，
// 不該像明確勾選的星期幾一樣，連帶把 7~14 天後同星期的代課也撈出來（那是給「星期日」這種
// 明確星期幾篩選用的，見 worker/src/queryClasses.js 的 SUBSTITUTE_DAYS_AHEAD 說明）。
function resolveQueryState(state){
  const weekdays = [];
  const exactDates = [];
  for (const v of (state.day || [])){
    if (v === "today") exactDates.push(todayIso());
    else if (v === "tomorrow") exactDates.push(addDaysIso(todayIso(), 1));
    else weekdays.push(v);
  }
  return { ...state, day: [...new Set(weekdays)], exactDates: [...new Set(exactDates)] };
}

const TIME_OPTIONS = [
  { value: "0600", label: "06 - 11" },
  { value: "1200", label: "12 - 17" },
  { value: "1800", label: "18 - 23" },
];
const TIME_LABEL = Object.fromEntries(TIME_OPTIONS.map(o => [o.value, o.label]));
let pillIdSeq = 0;
function makePill(name, value, label, checked){
  const wrap = document.createElement("span");
  wrap.className = "pill";
  // 名稱把非英數、非中日韓統一表意文字的字元都換成底線，只差在標點、空白、注音符號的兩個名稱會得到同一個 id
  // （label 的 for 就指到第一顆、點第二顆勾到第一顆），所以尾巴加流水號保證不重複。id 沒有其他地方在引用。
  const id = `${name}-${value}`.replace(/[^a-zA-Z0-9一-鿿-]/g, "_") + "-" + (++pillIdSeq);
  // 課程/老師名稱來自爬官網的資料，不能直接拼進 innerHTML（官網資料若含 < 會被當成 HTML 執行），
  // 一律用 DOM API 設值，瀏覽器自己會當純文字處理。
  const input = document.createElement("input");
  input.type = "checkbox";
  input.name = name;
  input.value = value;
  input.id = id;
  if (checked) input.checked = true;
  const labelEl = document.createElement("label");
  labelEl.htmlFor = id;
  labelEl.textContent = label;
  wrap.append(input, labelEl);
  return wrap;
}

// 動態產生的篩選 grid（課程、老師）快取 pill 陣列，搜尋打字時不用每個按鍵都重新 querySelectorAll 掃 1,000+ 個節點。
const gridPillsCache = new Map();
function getGridPills(grid){
  return gridPillsCache.get(grid.id) || [...grid.querySelectorAll(".pill")];
}
function renderGrid(containerId, name, options){
  const grid = document.getElementById(containerId);
  grid.querySelectorAll(".pill, .empty-hint").forEach(el => el.remove());
  if (options.length === 0){
    gridPillsCache.set(containerId, []);
    grid.insertAdjacentHTML("beforeend", '<span class="empty-hint">目前沒有資料</span>');
    return;
  }
  const fragment = document.createDocumentFragment();
  const pills = [];
  options.forEach(opt => {
    const pill = makePill(name, opt.value, opt.label, opt.checked);
    pills.push(pill);
    fragment.appendChild(pill);
  });
  gridPillsCache.set(containerId, pills);
  grid.appendChild(fragment);
}

function getZoneState(zoneName, isTaipei) {
  const states = readStoredJson("wg_zone_states", {});
  return states[zoneName] !== undefined ? states[zoneName] : isTaipei;
}

function saveZoneState(zoneName, isExpanded) {
  const states = readStoredJson("wg_zone_states", {});
  states[zoneName] = isExpanded;
  writeStoredJson("wg_zone_states", states);
}

function getClickCounts(key) {
  return readStoredJson(key, {});
}
// 一次替好幾個值各加一次（整份次數表只讀一次、寫一次）：語音一句話可能勾起好幾個項目（別名對應多位老師、多門課）。
function incrementClickCounts(key, values) {
  if (!values || values.length === 0) return;
  const counts = getClickCounts(key);
  values.forEach(value => { counts[value] = (counts[value] || 0) + 1; });
  writeStoredJson(key, counts);
}
function incrementClickCount(key, value) {
  incrementClickCounts(key, [value]);
}
function sortByClickCount(items, key) {
  const counts = getClickCounts(key);
  return items.toSorted((a, b) => (counts[b] || 0) - (counts[a] || 0));
}
// 把 container 底下的 .pill 依點擊次數由多到少重排（常用的排前面）：只搬動「點擊次數 > 0」的少數節點到最前面，
// 零點擊的節點維持原順序不動（老師有一千多個 pill，平常只點過幾位，省掉上千次 appendChild）；
// 插在第一個零點擊 pill 之前，也會自動保留分店區最前面的「xx全選」按鈕位置。
// counts：選填，已經解析好的次數表；同一個 key 要重排好幾個容器時（分店的各個分區）傳進來，不用每個容器各解析一次。
function reorderPillsByClicks(container, key, counts = getClickCounts(key)){
  const pills = [...container.querySelectorAll(".pill")];
  if (pills.length <= 1) return;
  const clicked = [];
  for (const pill of pills){
    const c = counts[pill.querySelector("input").value] || 0;
    if (c > 0) clicked.push([pill, c]);
  }
  if (clicked.length === 0) return;
  clicked.sort((a, b) => b[1] - a[1]);
  const ordered = clicked.map(([pill]) => pill);
  if (ordered.every((pill, i) => pill === pills[i])) return;
  const movedSet = new Set(ordered);
  const anchor = pills.find(pill => !movedSet.has(pill)) || null;
  const fragment = document.createDocumentFragment();
  ordered.forEach(pill => fragment.appendChild(pill));
  container.insertBefore(fragment, anchor);
}

// 分店 pill、1/3/5km 距離按鈕、全選按鈕都已經寫死在 index.html 裡（不是用 JS 動態產生），
// 這裡只負責讀出寫死的 data-* 屬性、把事件綁上去，並套用使用者的分區展開狀態跟分店點擊次數排序。
function initBranchGrid(){
  const grid = document.getElementById("branchGrid");
  const branchSectionHead = document.getElementById("branchSectionHead");

  const branchInputs = [...grid.querySelectorAll('input[name="branch"]')];
  BRANCH_MAP_URLS = Object.fromEntries(
    branchInputs.filter(input => input.dataset.mapUrl).map(input => [input.value, input.dataset.mapUrl])
  );
  BRANCH_NAMES = new Map(branchInputs.map(input => [input.value, input.nextElementSibling.textContent]));
  BRANCH_COORDS = Object.fromEntries(
    branchInputs.filter(input => input.dataset.lat && input.dataset.lng)
      .map(input => [input.value, { lat: Number(input.dataset.lat), lng: Number(input.dataset.lng) }])
  );

  if (!navigator.geolocation) {
    branchSectionHead.querySelectorAll(".geo-filter-btn").forEach(el => el.remove());
  } else {
    branchSectionHead.querySelectorAll(".geo-filter-btn").forEach(btn => {
      btn.addEventListener("click", () => requestGeoFilter(Number(btn.dataset.radiusKm)));
    });
  }

  const zoneToggles = {};
  function applyZoneExpanded(toggle, group, expanded){
    group.classList.toggle("collapsed", !expanded);
    toggle.classList.toggle("expanded", expanded);
    toggle.setAttribute("aria-expanded", String(expanded));
  }
  grid.querySelectorAll(".zone-toggle").forEach(toggle => {
    const zoneName = toggle.dataset.zoneName;
    zoneToggles[zoneName] = { toggle };
    toggle.addEventListener("click", () => {
      const group = toggle.nextElementSibling;
      const expanded = group.classList.contains("collapsed");
      saveZoneState(zoneName, expanded);
      applyZoneExpanded(toggle, group, expanded);
    });
  });

  // 套用使用者上次留下的分區展開/收合狀態，可能跟寫死的預設值（只有台北區展開）不同。
  grid.querySelectorAll(".zone-group").forEach(group => {
    const zoneName = group.dataset.zoneName;
    const toggle = zoneToggles[zoneName]?.toggle;
    if (!toggle) return;
    applyZoneExpanded(toggle, group, getZoneState(zoneName, zoneName === "台北區"));
  });

  function selectAllAndExpand(inputs, trackLabel, zoneName){
    inputs.forEach(input => { input.checked = true; });
    saveSelection("branch");
    syncFilterButtons();
    trackEvent("select_all_branch", { city_name: trackLabel });

    const zoneToggle = zoneToggles[zoneName];
    if (zoneToggle && !zoneToggle.toggle.classList.contains("expanded")) {
      zoneToggle.toggle.click();
    }
  }

  // 全選鈕在各地區裡（跟地區標題、分店膠囊同一行），所以從 grid 找；桃園、新竹沒有全選（語音搜尋把每顆全選鈕當成整區詞）。
  // 每顆鈕管的分店清單只算一次（分店 checkbox 寫死在 HTML，不會增減），updateZoneCounts 每次勾選都會用到。
  grid.querySelectorAll("[data-select-all-city]").forEach(btn => {
    const cityName = btn.dataset.selectAllCity;
    const inputs = branchInputs.filter(input => input.dataset.city === cityName);
    selectAllGroups.push({ btn, inputs });
    btn.addEventListener("click", () => selectAllAndExpand(inputs, cityName, ZONE_MAP[cityName] || cityName));
  });
  grid.querySelectorAll("[data-select-all-zone]").forEach(btn => {
    const zoneName = btn.dataset.selectAllZone;
    const inputs = [...grid.querySelector(`.zone-group[data-zone-name="${zoneName}"]`).querySelectorAll('input[name="branch"]')];
    selectAllGroups.push({ btn, inputs });
    btn.addEventListener("click", () => selectAllAndExpand(inputs, btn.dataset.selectAllLabel, zoneName));
  });
  zoneCountGroups = [...grid.querySelectorAll(".zone-group")].map(group => {
    const toggle = zoneToggles[group.dataset.zoneName]?.toggle;
    return {
      toggle,
      name: toggle?.firstChild?.textContent.trim(), // 標題的可見文字（台北、桃園…）
      count: toggle?.querySelector(".zone-count"),
      inputs: [...group.querySelectorAll('input[name="branch"]')]
    };
  });

  // 分店在各分區內再依使用者點擊次數重排（常用分店排前面），改成搬動既有節點，不用重新產生 DOM。
  reorderBranchGrids();
  updateZoneCounts();
}
// 每個地區標題旁的已選數量徽章，與各「xx全選」鈕的 .on（該範圍分店全部勾選）。updateSubmitState() 會呼叫，
// 勾選、全選、套用最愛、定位、語音、重設都會經過；initBranchGrid() 之前（還沒建立快取）什麼都不做。
let zoneCountGroups = [];
const selectAllGroups = [];
function updateZoneCounts(){
  zoneCountGroups.forEach(({ toggle, name, count, inputs }) => {
    if (!count) return;
    const n = inputs.reduce((sum, input) => sum + (input.checked ? 1 : 0), 0);
    count.hidden = n === 0;
    count.textContent = n || "";
    // 螢幕閱讀器只會唸出「台北22」，數字沒有意義：標題的名稱帶上「已選 N 間」（可見文字「台北」仍包含在內）。
    if (n) toggle.setAttribute("aria-label", `${name}，已選 ${n} 間`);
    else toggle.removeAttribute("aria-label");
  });
  selectAllGroups.forEach(({ btn, inputs }) => {
    const allChecked = inputs.length > 0 && inputs.every(input => input.checked);
    btn.classList.toggle("on", allChecked);
    btn.setAttribute("aria-pressed", String(allChecked)); // 「已全選」不能只靠顏色表達
  });
}
// 分店各分區內依常用次數重排；分店有好幾個分區，次數表只解析一次（載入時與返回篩選頁時共用）。
function reorderBranchGrids(){
  const counts = getClickCounts("wg_branch_clicks");
  document.querySelectorAll("#branchGrid .zone-group").forEach(group => reorderPillsByClicks(group, "wg_branch_clicks", counts));
}

// 每個 pill 的 label 小寫文字只算一次：老師有一千多個 pill，打字時每個按鍵（輸入法組字時更密集）都要比對一遍，
// 以前每次都重新 querySelector("label")、讀 textContent、轉小寫。label 文字在 pill 建立後不會變，
// pill 重新產生就是新節點，WeakMap 的快取跟著換、舊的自動回收。
const pillLabelCache = new WeakMap();
function pillLabelText(pill){
  let text = pillLabelCache.get(pill);
  if (text === undefined){
    text = pill.querySelector("label").textContent.toLowerCase();
    pillLabelCache.set(pill, text);
  }
  return text;
}
// 課程／老師的「展開全部」區塊（.collapsible）一次設好四件事：inline max-height（展開時是當下 scrollHeight 的快照，
// 收合時清掉回到 CSS 的 160px）、wrap 的 expanded class、按鈕的 expanded class 與 aria-expanded。
// 支援 calc-size() 的瀏覽器（Chrome／Edge 129+）由 style.css 直接做高度動畫，不需要快照，所以不寫 inline max-height；
// 這個判斷要跟 style.css 裡那個 @supports 的條件完全一樣。
// 搜尋框輸入、點「展開」按鈕、返回篩選頁時的收合（collapseFilterSections）都走這一個，btn 可以是 null。
const COLLAPSIBLE_USES_CSS_SIZE = CSS.supports("height", "calc-size(auto, min(size, 160px))");
// useCssLimit=true（搜尋打字中）：不支援 calc-size() 的瀏覽器清掉 inline max-height、交給 CSS .expanded（3000px），
// 避免剛改完上千顆 pill 的 display 就同步讀 scrollHeight 造成強制 reflow。
function setSectionExpanded(wrap, btn, expanding, { useCssLimit = false } = {}){
  wrap.style.maxHeight = expanding && !COLLAPSIBLE_USES_CSS_SIZE && !useCssLimit ? wrap.scrollHeight + "px" : "";
  wrap.classList.toggle("expanded", expanding);
  btn?.classList.toggle("expanded", expanding);
  btn?.setAttribute("aria-expanded", expanding);
}
document.querySelectorAll(".section-search").forEach(input => {
  if (!input.dataset.searchFor) return;
  const clearBtn = input.closest(".search-wrap")?.querySelector(".search-clear");
  const grid = document.getElementById(input.dataset.searchFor);
  const wrapId = input.dataset.collapsible;
  const wrap = wrapId ? document.getElementById(wrapId) : null;
  const moreBtn = wrapId ? document.querySelector(`.more-btn[data-target="${wrapId}"]`) : null;
  let filterRaf = 0;
  let overflowFixTimer = null;
  const applySearchFilter = () => {
    filterRaf = 0;
    const text = input.value.trim().toLowerCase();
    // 老師搜尋改按需掛載：先取消仍在跑的分幀展開（避免下一幀把不符關鍵字的老師塞回結果），
    // 再只把 pendingTeacherNames 裡真的命中關鍵字的老師補進 DOM，降低打字與清空搜尋的 style recalc／layout 成本（INP）。
    if (input.dataset.searchFor === "teacherGrid"){
      cancelTeacherChunkedRender();
      if (text !== "" && pendingTeacherNames.length > 0){
        const matched = pendingTeacherNames.filter((n) => n.toLowerCase().includes(text));
        if (matched.length) ensureTeacherPillsFor(matched);
      }
    }
    const pills = getGridPills(grid);
    for (let i = 0; i < pills.length; i++){
      const pill = pills[i];
      const shouldHide = text !== "" && !pillLabelText(pill).includes(text);
      if (pill.classList.contains("hidden") !== shouldHide) pill.classList.toggle("hidden", shouldHide);
    }
    if (!wrap) return;
    clearTimeout(overflowFixTimer);
    setSectionExpanded(wrap, moreBtn, text !== "", { useCssLimit: true });
    // 不支援 calc-size() 時若單字搜尋結果極多超過 CSS 的 3000px，等打字停頓 180ms 後才補量一次實際高度，不阻塞按鍵當下。
    if (text !== "" && !COLLAPSIBLE_USES_CSS_SIZE){
      overflowFixTimer = setTimeout(() => {
        if (wrap.classList.contains("expanded") && wrap.scrollHeight > 3000){
          wrap.style.maxHeight = wrap.scrollHeight + "px";
        }
      }, 180);
    }
  };
  // 這個搜尋框在 #filterForm 裡，按 Enter（手機鍵盤的「前往」）會觸發表單送出；沒勾任何篩選時，送出等於按下麥克風
  // （見 filterForm 的 submit 監聽器），使用者只是想搜尋名字，卻突然開始錄音／跳出麥克風權限視窗。這時改成只收起鍵盤；
  // 已經有勾選時維持原本的 Enter 就查詢。輸入法組字中的 Enter 是「確認選字」，不能攔。
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing || e.keyCode === 229 || !micEligible()) return;
    e.preventDefault();
    input.blur();
  });
  input.addEventListener("input", () => {
    clearBtn?.classList.toggle("visible", input.value !== "");
    if (input.value.trim() === ""){
      if (filterRaf){ cancelAnimationFrame(filterRaf); filterRaf = 0; }
      applySearchFilter();
      return;
    }
    if (!filterRaf) filterRaf = requestAnimationFrame(applySearchFilter);
  });
  // 老師搜尋的放大鏡（.search-toggle）：點了才橫向展開搜尋框；收合一律清空文字並觸發 input，名單恢復完整，不會留下看不見的篩選。
  const searchWrap = input.closest(".search-wrap");
  const toggleBtn = searchWrap?.querySelector(".search-toggle");
  // × 的名稱：展開但還沒打字時它的作用是收合，其餘是清除
  const syncClearLabel = () => clearBtn?.setAttribute("aria-label", searchWrap.classList.contains("open") && input.value === "" ? "收合搜尋" : "清除搜尋");
  function setSearchOpen(open){
    if (!toggleBtn || searchWrap.classList.contains("open") === open) return;
    if (!open && input.value !== ""){
      input.value = "";
      input.dispatchEvent(new Event("input"));
    }
    searchWrap.classList.toggle("open", open);
    toggleBtn.setAttribute("aria-expanded", String(open));
    syncClearLabel();
  }
  searchWrap?.addEventListener("wg-search-close", () => setSearchOpen(false));
  toggleBtn?.addEventListener("click", () => {
    const open = !searchWrap.classList.contains("open");
    setSearchOpen(open);
    if (open) input.focus(); // 同一個點擊手勢內 focus，iOS 才會叫出鍵盤
  });
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !toggleBtn || !searchWrap.classList.contains("open")) return;
    e.preventDefault();
    setSearchOpen(false);
    toggleBtn.focus();
  });
  // 刻意不做「失焦且沒字就自動收合」：iOS 點按鈕不會給它焦點，失焦先收合、接著 click 又展開，會閃一下。
  clearBtn?.addEventListener("click", () => {
    if (toggleBtn && input.value === ""){ // 沒字時 × 的作用是收合
      setSearchOpen(false);
      toggleBtn.focus();
      return;
    }
    input.value = "";
    input.dispatchEvent(new Event("input"));
    input.focus();
  });
  if (toggleBtn) input.addEventListener("input", syncClearLabel);
});

document.querySelectorAll(".more-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    const wrap = document.getElementById(btn.dataset.target);
    const expanding = !wrap.classList.contains("expanded");
    if (btn.dataset.target === "teacherWrap"){
      if (expanding && pendingTeacherNames.length > 0){
        // 展開全部老師：先同步掛第一批立刻填滿可視區，其餘分幀補齊，避免低階手機一次建立 ~3,000 個 DOM 節點卡住點擊幀（INP）。
        setSectionExpanded(wrap, btn, true, { useCssLimit: true });
        ensureAllTeacherPillsChunked(wrap);
        return;
      }
      if (!expanding) cancelTeacherChunkedRender();
    }
    setSectionExpanded(wrap, btn, expanding);
  });
});

function hasTeacherSelected(){
  return !!document.querySelector('#teacherGrid input[name="teacher"]:checked');
}
// 查詢按鈕只看「有沒有選分店或老師」——這兩種篩選查詢起來對 D1 讀取量最省
// （分店 ≤40 間會走 idx_classes_branch 索引 seek，老師是等值查詢會走 idx_classes_teacherName），
// 完全不篩分店/老師是最貴的查詢，直接從按鈕鎖住擋掉，不用等送出後才用筆數提示。
function isSearchValid(){
  return hasTeacherSelected() || !!document.querySelector('#branchGrid input[name="branch"]:checked');
}
function updateSubmitState(){
  // 只選星期（或只選時間、教室、課程）查出的課程會太多、超過結果數量上限，所以不解鎖查詢鈕——
  // 星期格的 change 事件因此也不需要呼叫這個函式。「加到最愛」在查詢結果頁底下，進得了結果頁就一定通過這個條件，不用另外擋。
  const valid = isSearchValid();
  document.getElementById("scheduleSubmitBtn").classList.toggle("gray-btn", !valid);
  refreshSubmitIcon({ valid });
  updateZoneCounts();
}
const pillWarnTooltip = document.createElement("div");
pillWarnTooltip.id = "pillWarnTooltip";
pillWarnTooltip.className = "pill-warn-tooltip";
document.body.appendChild(pillWarnTooltip);
let pillWarnTimer = null;
let activeTooltipAnchor = null;
const voiceTooltipEl = document.getElementById("submitTooltip");
// pillWarnTooltip（提示/警告訊息）跟 #submitTooltip（語音聆聽中提示）是兩個獨立定位的浮動元素，
// 互不知道對方的存在；其中一個要出現時，如果另一個還在淡出轉場中（CSS transition 150ms），
// 兩個會同時半透明疊在畫面上，文字糊成一團看不清楚。這裡在「即將顯示
// 其中一個」之前，先把另一個瞬間隱藏（暫時拔掉 transition、強制 reflow、再還原），不讓它有
// 淡出的時間可以跟新出現的這個重疊；各自原本「自然消失」時仍然照舊淡出，不受影響。
function hideTooltipElementImmediately(el){
  const prevTransition = el.style.transition;
  el.style.transition = "none";
  el.classList.remove("visible", "wrap");
  void el.offsetWidth; // 強制瀏覽器套用上面這行，下一行還原 transition 才不會連這次隱藏也變成淡出
  el.style.transition = prevTransition;
}
// 靠右對齊的鈴鐺離螢幕邊緣很近，不夾住的話 tooltip 置中對齊錨點時會超出可視範圍被切掉。
// modal（showModal）在最上層，掛在 body 的提示會被蓋住：錨點在開著的 dialog 裡就掛進同一個 dialog，否則掛回 body
// （showPillWarning 與 showHoverTooltip 共用同一個元素，dialog 關掉後提示不能留在隱藏的 dialog 裡），所以掛載放在這裡，量寬度之前。
function positionPillTooltip(anchorEl){
  const host = anchorEl.closest("dialog[open]") || document.body;
  if (pillWarnTooltip.parentNode !== host) host.appendChild(pillWarnTooltip);
  const rect = anchorEl.getBoundingClientRect();
  const half = pillWarnTooltip.offsetWidth / 2;
  const margin = 8;
  const anchorCenterX = rect.left + rect.width / 2;
  const centerX = Math.max(half + margin, Math.min(window.innerWidth - half - margin, anchorCenterX));
  pillWarnTooltip.style.left = centerX + "px";
  pillWarnTooltip.style.bottom = (window.innerHeight - rect.top + 10) + "px";
  // 箱體被夾住往左移的話，尖角要跟著留在原本錨點正下方，不然看起來會指向旁邊。
  const arrowPct = half > 0 ? Math.max(10, Math.min(90, ((anchorCenterX - centerX) / (half * 2) + 0.5) * 100)) : 50;
  pillWarnTooltip.style.setProperty("--arrow-left", arrowPct + "%");
}
function showPillWarning(anchorEl, text, iconClass){
  hideTooltipElementImmediately(voiceTooltipEl); // 避免跟還在淡出的語音聆聽提示疊在一起
  // 這個提示框跟標籤的完整內容提示（showHoverTooltip）是同一個元素：內容換掉之後，標籤就不再是「提示開著」的那個。
  // 不清掉的話，標籤提示開著時按別的鈕（例如灰色的愛心）顯示的提示，會被接著冒泡到 document 的 click 處理器立刻收掉。
  activeTooltipAnchor = null;
  const rect = anchorEl.getBoundingClientRect();
  pillWarnTooltip.classList.remove("wrap");
  pillWarnTooltip.replaceChildren();
  if (iconClass){
    const icon = document.createElement("i");
    icon.className = iconClass;
    pillWarnTooltip.appendChild(icon);
    pillWarnTooltip.appendChild(document.createTextNode(" "));
  }
  pillWarnTooltip.appendChild(document.createTextNode(text));
  positionPillTooltip(anchorEl);
  pillWarnTooltip.classList.add("visible");
  clearTimeout(pillWarnTimer);
  pillWarnTimer = setTimeout(() => pillWarnTooltip.classList.remove("visible"), 1800);
}
function showHoverTooltip(anchorEl, text){
  hideTooltipElementImmediately(voiceTooltipEl); // 避免跟還在淡出的語音聆聽提示疊在一起
  pillWarnTooltip.classList.add("wrap"); // 完整內容可能很長，允許換行（showPillWarning 的短提示會把它拿掉）
  // text 含課程/老師名稱（來自爬官網的資料），一律當純文字放，不能用 innerHTML。
  pillWarnTooltip.textContent = text;
  positionPillTooltip(anchorEl);
  clearTimeout(pillWarnTimer);
  pillWarnTooltip.classList.add("visible");
}
function hideHoverTooltip(){
  clearTimeout(pillWarnTimer);
  pillWarnTooltip.classList.remove("visible");
  activeTooltipAnchor = null;
}
// 手機沒有 hover，改成點擊開關；點 tooltip 或錨點以外的地方要能收起。
document.addEventListener("click", (e) => {
  if (activeTooltipAnchor && !activeTooltipAnchor.contains(e.target) && !pillWarnTooltip.contains(e.target)){
    hideHoverTooltip();
  }
});

const githubLinkIcon = document.getElementById("githubLinkIcon");
githubLinkIcon.addEventListener("click", () => trackEvent("click_github_icon", {}));

const copyUrlBtn = document.getElementById("copyUrlBtn");
copyUrlBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  copyTextWithToast(
    location.origin + "/?utm_source=website_link&utm_medium=copy_link",
    copyUrlBtn,
    "已複製網站網址到剪貼簿",
    { iconClass: "fa-solid fa-fw fa-clipboard-check", onSuccess: () => trackEvent("copy_site_url", {}) },
  );
});

// QR code 固定指向正式站網址（見 icons/qrcode.png，用 vendor/qrcode-generator.js 離線產生），
// 不再即時用 JS 產生：省掉一整包 56KB 的 QR 函式庫，換成一張幾 KB 的靜態圖。
// 點按鈕開關浮層、點浮層與按鈕以外的地方收起（QR code、隱私說明、通知說明共用）。
// wrapSelector 是按鈕與浮層共同的外層，點在裡面不算「點外面」；onOpen 在剛打開時呼叫。
// 一次只開一個：按鈕的 click 有 stopPropagation，別的浮層的「點外面收起」收不到這次點擊，不互斥的話
// 先開隱私說明再按 QR code，兩個浮層會同時開著、疊在一起看不清楚。
const togglePopoverTooltips = [];
function setupTogglePopover(btn, tooltip, wrapSelector, onOpen){
  togglePopoverTooltips.push(tooltip);
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const opening = !tooltip.classList.contains("visible");
    togglePopoverTooltips.forEach(other => { if (other !== tooltip) other.classList.remove("visible"); });
    tooltip.classList.toggle("visible", opening);
    if (onOpen && opening) onOpen();
  });
  document.addEventListener("click", (e) => {
    if (!tooltip.classList.contains("visible")) return;
    if (e.target.closest(wrapSelector)) return;
    tooltip.classList.remove("visible");
  });
}
setupTogglePopover(document.getElementById("qrCodeBtn"), document.getElementById("qrCodeTooltip"), "#qrCodeBtnWrap", () => trackEvent("open_qr_code", {}));

// 隱私與免責說明：點擊開啟原生 <dialog> modal；點擊卡片外圍遮罩也可關閉（按下與放開都在卡片外才算，避免選字拖曳誤關）。
const privacyModal = document.getElementById("privacyModal");
const privacyModalBox = privacyModal.querySelector(".modal-box");
document.getElementById("privacyBtn").addEventListener("click", () => openModal(privacyModal));
document.getElementById("privacyModalCloseBtn").addEventListener("click", () => privacyModal.close());
{
  const isOutsideBox = (e) => {
    const r = privacyModalBox.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  privacyModal.addEventListener("pointerdown", (e) => { pressedOutside = isOutsideBox(e); });
  privacyModal.addEventListener("pointerup", (e) => { if (pressedOutside && isOutsideBox(e)) privacyModal.close(); });
}

// 通知說明：只在「還不是 PWA 模式」時顯示，讓使用者知道怎麼加入主畫面開啟通知；
// 已經是 PWA 模式（standalone）就不需要這顆按鈕了。點擊切換顯示提示文字。
const notifyInfoBtnWrap = document.getElementById("notifyInfoBtnWrap");
if (isStandaloneDisplay()) notifyInfoBtnWrap.classList.add("hidden");
setupTogglePopover(document.getElementById("notifyInfoBtn"), document.getElementById("notifyInfoTooltip"), "#notifyInfoBtnWrap");

// 某一組篩選（input 的 name）目前勾選的值。
function checkedValues(name){
  return Array.from(document.querySelectorAll(`input[name="${name}"]:checked`)).map(i => i.value);
}
// 星期／分店／課程／老師：勾選後記住選擇，下次打開頁面自動套用。
function saveSelection(name){
  writeStoredJson(selectionKey(name), { [name]: checkedValues(name) });
}
// 整組取代所有篩選（最愛、語音、點老師）之後：每一組都要存，不然沒存的組重新整理後會從舊的儲存值還原。
function saveAllSelections(){
  FILTER_GROUPS.forEach(name => saveSelection(name));
}
function applyStateToInputs(state, names){
  if (names.includes("teacher")) ensureTeacherPillsFor(state?.teacher);
  names.forEach(name => {
    const values = new Set(state[name] || []);
    document.querySelectorAll(`input[name="${name}"]`).forEach(input => {
      if (values.has(input.value)) input.checked = true;
    });
  });
}
function applySavedSelection(name){
  const state = readStoredJson(selectionKey(name), null);
  if (!state) return;
  applyStateToInputs(state, [name]);
}
// 還原篩選勾選：網址帶了參數（分享連結）就用網址的，否則用上次存在 localStorage 的。
function restoreFilterGroups(urlState, names){
  if (urlState) applyStateToInputs(urlState, names);
  else names.forEach(name => applySavedSelection(name));
}
// 分享網址：把目前篩選條件編碼進網址 query string，讓別人打開網址時能直接重現同一個查詢結果。
// room 的值（"團體教室"/"飛輪教室"）中文字很長，網址上用短代碼 1/2 表示。
const ROOM_URL_CODE = { "團體教室": "1", "飛輪教室": "2" };
const ROOM_URL_DECODE = { "1": "團體教室", "2": "飛輪教室" };
function getUrlFilterState(){
  const params = new URLSearchParams(location.search);
  if ([...params.keys()].length === 0) return null;
  const state = {};
  FILTER_GROUPS.forEach(name => {
    let values = params.getAll(name);
    if (name === "room") values = values.map(v => ROOM_URL_DECODE[v] || v);
    // branch 的短代碼這裡先留原始代碼，實際用 BRANCH_URL_DECODE 解碼發生在 init() 裡。
    if (values.length) state[name] = values;
  });
  return Object.keys(state).length ? state : null;
}
// 單一分店＋團體教室（無其他篩選）與伺服器端 canonical／sitemap／llms.txt 一律用 slug 網址
// （/?branch=<slug>&room=1），避免 Googlebot 渲染分店頁或使用者從搜尋點進來時被 replaceState 覆寫成短代碼；
// 多分店或複合條件維持短代碼，避免分享網址過長。
function isCanonicalBranchQuery(state){
  return state.branch?.length === 1
    && state.room?.length === 1 && state.room[0] === "團體教室"
    && FILTER_GROUPS.every(g => g === "branch" || g === "room" || !state[g]?.length);
}
function buildShareUrl(state){
  const params = new URLSearchParams();
  const useBranchSlug = isCanonicalBranchQuery(state);
  FILTER_GROUPS.forEach(name => {
    (state[name] || []).forEach(v => {
      const code = name === "room" ? (ROOM_URL_CODE[v] || v)
        : name === "branch" ? (useBranchSlug ? v : (BRANCH_URL_CODE[v] || v))
        : v;
      params.append(name, code);
    });
  });
  const url = new URL(location.href);
  url.search = params.toString();
  return url.toString();
}
function updateResetButtonState(){
  const hasSelection = hasAnyFilterSelected();
  const btn = document.getElementById("resetFiltersBtn");
  btn.classList.toggle("gray-btn", !hasSelection);
  btn.classList.toggle("reset-active", hasSelection);
  refreshSubmitIcon({ hasAny: hasSelection });
}
// 同時更新查詢鈕、重設鈕與分區計數時走這裡：valid／hasAny 只算一次、refreshSubmitIcon 只跑一次，避免單次點擊重複掃 DOM。
function syncFilterButtons(){
  const valid = isSearchValid();
  const hasAny = valid || hasAnyFilterSelected();
  document.getElementById("scheduleSubmitBtn").classList.toggle("gray-btn", !valid);
  const resetBtn = document.getElementById("resetFiltersBtn");
  resetBtn.classList.toggle("gray-btn", !hasAny);
  resetBtn.classList.toggle("reset-active", hasAny);
  refreshSubmitIcon({ valid, hasAny });
  updateZoneCounts();
}
["day", "time", "room"].forEach(name => {
  document.getElementById(`${name}Grid`).addEventListener("change", () => { saveSelection(name); updateResetButtonState(); });
});
document.getElementById("branchGrid").addEventListener("change", (e) => {
  const input = e.target;
  if (input.matches('input[name="branch"]') && input.checked) incrementClickCount("wg_branch_clicks", input.value);
  saveSelection("branch");
  syncFilterButtons();
});
document.getElementById("courseGrid").addEventListener("change", (e) => {
  if (e.target.checked) incrementClickCount("wg_course_clicks", e.target.value);
  saveSelection("course"); updateResetButtonState();
});
document.getElementById("teacherGrid").addEventListener("change", (e) => {
  if (e.target.checked){
    incrementClickCount("wg_teacher_clicks", e.target.value);
    trackTeacherEventOncePerSession("select_teacher_filter", e.target.value);
  }
  saveSelection("teacher");
  syncFilterButtons();
});

document.getElementById("resetFiltersBtn").addEventListener("click", (e) => {
  trackEvent("reset_filters", {});
  cancelVoiceSearch(); // 清除篩選順便把語音搜尋狀態也收乾淨——沒有進行中的語音也安全（內部已判斷）
  showPillWarning(e.currentTarget, "已清除所有篩選條件");
  FILTER_GROUPS.forEach(name => {
    document.querySelectorAll(`input[name="${name}"]`).forEach(input => { input.checked = false; });
  });
  SELECTION_STORAGE_KEYS.forEach(removeStored);
  document.querySelectorAll("#filterForm .section-search").forEach(input => {
    input.value = "";
    input.dispatchEvent(new Event("input"));
  });
  document.querySelectorAll("#filterForm .search-wrap").forEach(wrap => wrap.dispatchEvent(new Event("wg-search-close"))); // 老師搜尋列一併收合
  const defaultRoomInput = document.querySelector('input[name="room"][value="團體教室"]');
  if (defaultRoomInput) defaultRoomInput.checked = true;
  syncFilterButtons();
});

// 我的最愛：把目前勾選的篩選存成一組快照，之後可以一鍵套用。
const FAVORITES_KEY = "wg_favorites";

function getFavorites(){
  const favs = readStoredJson(FAVORITES_KEY, []);
  // 只收結構完整的（陣列、每筆是帶 state 的物件）：載入時頂層就會跑 renderFavorites()，內容壞掉（被改過的儲存空間）
  // 丟出例外的話，整支 script.js 後面的 init() 都不會執行，使用者只能手動清網站資料。壞掉的筆數下次存檔時就掉了。
  return Array.isArray(favs)
    ? favs.filter(f => f && typeof f === "object" && f.state && typeof f.state === "object")
    : [];
}
function saveFavorites(favs){
  writeStoredJson(FAVORITES_KEY, favs);
}
function currentFilterState(){
  const state = {};
  FILTER_GROUPS.forEach(name => {
    state[name] = checkedValues(name);
  });
  return state;
}
function applyFilterState(state){
  ensureTeacherPillsFor(state?.teacher);
  FILTER_GROUPS.forEach(name => {
    const values = new Set(state[name] || []);
    document.querySelectorAll(`input[name="${name}"]`).forEach(input => {
      input.checked = values.has(input.value);
      if (name === "branch" && input.checked) expandZoneForBranchInput(input);
    });
  });
  updateSubmitState();
}
// 套用最愛/分享網址等會直接勾選分店 checkbox 的情境，若該分店所在的地區是折疊狀態，
// 使用者會看不到自己被選起來的分店，所以要連動展開對應的 zone-group。
function expandZoneForBranchInput(input){
  const group = input.closest(".zone-group");
  const toggle = group?.previousElementSibling;
  if (!group || !toggle || !toggle.classList.contains("zone-toggle")) return;
  if (!toggle.classList.contains("expanded")) toggle.click();
}
// 這組篩選是不是已經在最愛裡：每組值排序後再比（同一組篩選，勾選的 DOM 順序會因老師排序而不同）。
// 只比篩選內容，不管名稱／圖示／顏色。
function filterStateKey(state){
  // 最愛來自 localStorage，不保證每組都是陣列（被改過的儲存空間）：Array.from 對非可迭代的值回空陣列、不丟例外
  // （載入時就會跑，丟例外整支 script.js 會停），字串則照舊展開成字元，行為跟原本的 [...x] 一樣。
  return FILTER_GROUPS.map(name => Array.from(state?.[name] || []).sort().join("\u0000")).join("|");
}
function isCurrentStateFavorite(){
  const key = filterStateKey(currentFilterState());
  return getFavorites().some(fav => filterStateKey(fav.state) === key);
}
// 結果頁的愛心：這組篩選已經是最愛就變灰（aria-disabled 而不是 disabled，這樣按下去還能出提示說明為什麼不能加）。
// 顯示結果頁、新增／編輯／刪除最愛之後都要更新。
function updateFavoriteHeart(){
  const btn = document.getElementById("addFavoriteBtn");
  const already = isCurrentStateFavorite();
  btn.classList.toggle("gray-btn", already);
  btn.setAttribute("aria-disabled", already ? "true" : "false");
}
const FUNNY_DEFAULT_FAVORITE_LABELS = [
  "興奮到模糊 🤩",
  "已購買小孩愛吃 😋",
  "阿姨我不想努力了 👵",
  "小丑竟是我自己 🤡",
  "我全都要 ✊",
  "請開始你的表演 🎭",
  "ㄅ級分 💯",
  "高麗菜煮蛋那桌 🥬",
  "留友看 👥",
  "咕嚕咕嚕 🌀",
  "聽君一席話，如聽一席話 🧠",
];
function randomFunnyFavoriteLabel(){
  return FUNNY_DEFAULT_FAVORITE_LABELS[Math.floor(Math.random() * FUNNY_DEFAULT_FAVORITE_LABELS.length)];
}
function favoriteLabel(state){
  const branchLabels = (state.branch || []).map(branchSlugToName);
  if (branchLabels.length){
    const joined = branchLabels.join("、");
    return joined.length > 15 ? joined.slice(0, 15) + "…" : joined;
  }
  return randomFunnyFavoriteLabel();
}
function applyFavorite(fav){
  applyFilterState(fav.state);
  saveAllSelections();
  updateResetButtonState();
  // 最愛名稱是使用者自己打的自由文字，不送進 GA（隱私說明寫「不收集個人資料」）；fav.label 只用來在本機去重。
  trackEventOncePerSession("apply_favorite", fav.label);
  logFavoriteEvent("apply");
  // 直接呼叫共用的 performSearch()，不經過 requestSubmit() 重新進入表單監聽器——該監聽器原本會在
  // 重入時把這裡剛設好的 searchTriggerSource 蓋回 "manual"（因為套用最愛後 isSearchValid() 多半為真，
  // 不會落入語音那條分支），導致 search_schedule 的 trigger_source 從未真正記成 "favorite" 過。
  performSearch("favorite");
}
// 長按最愛晶片（約 0.5 秒）開編輯視窗；短按照舊套用並查詢。手指移動超過一小段距離（在捲動）或提早放開就取消。
// 桌機右鍵、鍵盤的 Menu 鍵／Shift+F10 會觸發 contextmenu，也開編輯視窗。
const FAV_LONG_PRESS_MS = 500;
const FAV_PRESSING_FEEDBACK_MS = 250; // 按住這麼久才出現縮小的回饋，輕點時不閃
const FAV_LONG_PRESS_MOVE_PX = 10;
function bindFavoriteLongPress(btn, index, fav){
  let longPressed = false; // 這次按壓已經開了編輯視窗，放手時接著來的 click 不能再套用
  let timer = null;
  let feedbackTimer = null;
  let startX = 0;
  let startY = 0;
  const cancel = () => {
    clearTimeout(timer);
    clearTimeout(feedbackTimer);
    timer = null;
    btn.classList.remove("pressing");
  };
  btn.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return; // 滑鼠右鍵走 contextmenu
    // 第二根手指（雙指縮放等）不是長按：把進行中的取消掉就好。不這樣的話第二次 pointerdown 會蓋掉 timer 變數，
    // 第一根手指排的計時器就再也清不掉，放手後編輯視窗還是會跳出來。
    cancel();
    if (!e.isPrimary) return;
    longPressed = false;
    startX = e.clientX;
    startY = e.clientY;
    feedbackTimer = setTimeout(() => btn.classList.add("pressing"), FAV_PRESSING_FEEDBACK_MS);
    timer = setTimeout(() => {
      timer = null;
      longPressed = true;
      btn.classList.remove("pressing");
      openFavoriteEditor(index, fav, btn);
    }, FAV_LONG_PRESS_MS);
  });
  btn.addEventListener("pointermove", (e) => {
    if (timer && Math.hypot(e.clientX - startX, e.clientY - startY) > FAV_LONG_PRESS_MOVE_PX) cancel();
  });
  ["pointerup", "pointercancel", "pointerleave"].forEach(type => btn.addEventListener(type, cancel));
  btn.addEventListener("contextmenu", (e) => {
    e.preventDefault(); // 擋掉 Android／桌機的系統選單
    cancel();
    longPressed = true;
    openFavoriteEditor(index, fav, btn);
  });
  // 鍵盤按 Enter／空白鍵觸發的 click 沒有 pointerdown，要自己把殘留的旗標清掉，不然會被吃掉一次。
  btn.addEventListener("keydown", () => { longPressed = false; });
  btn.addEventListener("click", () => {
    if (longPressed){ longPressed = false; return; }
    applyFavorite(fav);
  });
}
// 顏色選項裡的特殊值：不是色碼，晶片改用對應的 class 畫彩虹底色（2026-10 同志遊行彩蛋期間新增的最愛會存成這些值，選色視窗已沒有對應色票，但晶片樣式永久保留）
// （鮮豔或奶油色系的彩虹各有不會動與流動兩種；聖誕的紅綠斜紋 xmas-stripe）
const FAV_RAINBOW_CLASSES = new Map([
  ["rainbow", "fav-rainbow"], ["rainbow-flow", "fav-rainbow-flow"],
  ["cream", "fav-cream"], ["cream-flow", "fav-cream-flow"],
  ["xmas-stripe", "fav-xmas-stripe"],
]);
function applyFavoriteColor(el, color){
  FAV_RAINBOW_CLASSES.forEach(cls => el.classList.remove(cls));
  const rainbowClass = FAV_RAINBOW_CLASSES.get(color);
  if (rainbowClass){
    el.style.background = "";
    el.classList.add(rainbowClass);
  } else {
    el.style.background = color || "#e8604c";
  }
}
function renderFavorites(){
  updateFavoriteHeart();
  const grid = document.getElementById("favoriteGrid");
  grid.querySelectorAll(".fav-item").forEach(el => el.remove());
  const favs = getFavorites();
  // 沒有最愛就整張卡隱藏（用獨立的 class、不碰 hidden：showFilterView 等處會直接切 hidden，
  // 不能因此又把空卡片翻出來）；index.html 預設就帶 fav-none，所以載入時不會先閃一下再消失。
  document.getElementById("favoriteSheet").classList.toggle("fav-none", favs.length === 0);
  if (favs.length === 0) return;
  favs.forEach((fav, index) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "fav-item";
    applyFavoriteColor(btn, fav.color);
    btn.innerHTML = `<i class="fa-solid fa-${escapeHtml(fav.icon || "heart")}"></i>${escapeHtml(fav.label)}`;
    bindFavoriteLongPress(btn, index, fav);
    grid.appendChild(btn);
  });
  appendFavEditNotice(grid); // FAV_EDIT_NOTICE
}

const addFavoriteModal = document.getElementById("addFavoriteModal");
const favNameInput = document.getElementById("favNameInput");
const FAV_NAME_DEFAULT_MAXLENGTH = Number(favNameInput.getAttribute("maxlength")) || 20; // 存原始值：編輯超長舊資料時會動態調大 maxLength，調大後 getAttribute 讀到的就不是預設值了
const favNameClearBtn = document.getElementById("favNameClearBtn");
function syncFavNameClearBtn(){
  favNameClearBtn.classList.toggle("visible", favNameInput.value !== "");
}
// 新增與編輯共用 #addFavoriteModal：favEdit 是 null 就是新增模式，否則是編輯模式，內容是
// { target, chip, index, newIndex, total }：
//   target   開窗當下那顆最愛的內容。最愛沒有 id，位置在多個分頁同時開著時會對不上（別的分頁刪了前面一顆，
//            位置就整個前移），所以儲存／刪除前先用內容（sameFavorite）在最新的清單裡重新找，找不到就不動任何一顆；
//   chip     被長按的那顆晶片（刪除動畫要收合的就是它）；
//   index    開窗時 target 在清單裡的位置；newIndex 是視窗裡暫存的新順序，按儲存才生效，取消不動；total 是當時的總數。
// 編輯專用的控制項（順序列、刪除鈕、標題的鉛筆）只在編輯模式顯示。
let favEdit = null;
const favModalSubmitBtn = document.getElementById("favModalSubmitBtn");
function sameFavorite(a, b){
  return !!a && a.label === b.label && a.icon === b.icon && a.color === b.color
    && JSON.stringify(a.state) === JSON.stringify(b.state);
}
// 在目前的清單裡找 target：先看原本的位置，再找內容一樣的；找不到（被別的分頁改掉或刪掉）回 -1。
function findFavoriteIndex(favs, target, hintIndex){
  if (sameFavorite(favs[hintIndex], target)) return hintIndex;
  return favs.findIndex(f => sameFavorite(f, target));
}
const favModalTag = document.getElementById("favModalTag");
const favModalTagIcon = document.getElementById("favModalTagIcon");
const favPreviewChip = document.getElementById("favPreviewChip");
const favPreviewIcon = document.getElementById("favPreviewIcon");
const favPreviewLabel = document.getElementById("favPreviewLabel");
const favIconOptions = document.getElementById("favIconOptions");
const favOrderRow = document.getElementById("favOrderRow");
const favMoveEarlierBtn = document.getElementById("favMoveEarlierBtn");
const favMoveLaterBtn = document.getElementById("favMoveLaterBtn");
const favOrderText = document.getElementById("favOrderText");
const favDeleteBtn = document.getElementById("favDeleteBtn");
// 開窗時算好一次預設名稱（未勾分店時 favoriteLabel 會隨機抽詞，快取起來避免清空名稱後每次點圖示／顏色都亂跳）。
let favDefaultLabel = "";
function syncFavPreview(){
  const fallbackIcon = favEdit ? favEdit.target.icon : "star";
  const fallbackColor = favEdit ? favEdit.target.color : "#e8604c";
  const icon = checkedFavoriteValue("favIcon", fallbackIcon) || "heart";
  const color = checkedFavoriteValue("favColor", fallbackColor) || "#e8604c";
  const label = favNameInput.value.trim() || favDefaultLabel;
  applyFavoriteColor(favPreviewChip, color);
  favPreviewIcon.className = `fa-solid fa-${icon}`;
  favPreviewLabel.textContent = label;
  // 選中圖示跟著最愛顏色上色；特殊漸層色或深色模式下的炭黑（#2b2b2b）改用高對比的預設墨色。
  const isDark = document.documentElement.dataset.theme === "dark";
  const accent = color === "xmas-stripe"
    ? "#c8453e"
    : (FAV_RAINBOW_CLASSES.has(color) || (isDark && color === "#2b2b2b") ? "" : color);
  if (accent) favIconOptions.style.setProperty("--fav-active-color", accent);
  else favIconOptions.style.removeProperty("--fav-active-color");
}
function configureFavoriteModal(){
  const editing = favEdit !== null;
  favModalTag.setAttribute("aria-label", editing ? "編輯最愛" : "新增最愛");
  favModalTagIcon.classList.toggle("fa-pen", editing);
  favModalTagIcon.classList.toggle("fa-plus", !editing);
  favDeleteBtn.classList.toggle("hidden", !editing);
  favOrderRow.classList.toggle("hidden", !editing || favEdit.total < 2);
  if (editing) updateFavOrderControls();
}
function updateFavOrderControls(){
  favOrderText.textContent = `第 ${favEdit.newIndex + 1} / ${favEdit.total}`;
  favMoveEarlierBtn.disabled = favEdit.newIndex <= 0;
  favMoveLaterBtn.disabled = favEdit.newIndex >= favEdit.total - 1;
}
function closeFavoriteModal(){
  addFavoriteModal.close();
  favEdit = null;
}
// 預填圖示／顏色：值來自 localStorage，不一定在預設選項裡（舊資料、自己用 devtools 改過的自訂圖示／顏色），
// 也可能是被藏起來的限時色票（彩蛋期間藏起來的深綠、棕、金、青，或過期後下架的彩虹）。
// 對不到（藏起來的也算）就把整組取消勾選：畫面上沒有選取，儲存時沿用原值（checkedFavoriteValue 的 fallback），
// 不會被上一次勾選的選項偷偷蓋掉；藏起來的色票也不會留著勾選、在新增模式被偷偷存下去。
// 看得見用色票自己的 display 判斷（視窗還沒顯示，不能用 offsetParent）。
function isFavoriteRadioShown(input){
  return getComputedStyle(input.parentElement).display !== "none";
}
function checkFavoriteRadio(name, value){
  const inputs = [...document.querySelectorAll(`input[name="${name}"]`)];
  const match = inputs.find(el => el.value === value && isFavoriteRadioShown(el));
  inputs.forEach(el => { el.checked = el === match; });
}
function checkedFavoriteValue(name, fallback){
  return checkedValues(name)[0] ?? fallback;
}
// 新增模式一定要有選取：上一次編輯自訂圖示／顏色的最愛會留下「整組沒選」，補回每組預設的那一顆（HTML 上有 checked 的）。
// 不能直接用第一個 input：色票的第一格現在是限時色票，期間外是藏起來的，勾到它會留下看不見的勾選。
function ensureFavoriteRadioDefaults(){
  ["favIcon", "favColor"].forEach(name => {
    if (checkedValues(name).length === 0){
      const inputs = [...document.querySelectorAll(`input[name="${name}"]`)];
      (inputs.find(el => el.defaultChecked && isFavoriteRadioShown(el)) ?? inputs.find(isFavoriteRadioShown)).checked = true;
    }
  });
}
// 編輯模式：名稱／圖示／顏色／順序都跟開窗時一樣就不能儲存（沒東西好存）；新增模式永遠可以。
function favFormChanged(){
  if (!favEdit) return true;
  const { target } = favEdit;
  return favNameInput.value.trim() !== target.label
    || checkedFavoriteValue("favIcon", target.icon) !== target.icon
    || checkedFavoriteValue("favColor", target.color) !== target.color
    || favEdit.newIndex !== favEdit.index;
}
function syncFavSubmitState(){
  favModalSubmitBtn.disabled = !favFormChanged();
}
// 名稱欄的狀態同時影響清除鈕與儲存鈕，開窗、輸入、骰子、清除都走這個。
function syncFavNameField(){
  // maxlength 加上去之前存的舊名稱可能本來就比預設上限長：若只是把 maxLength 調到剛好等於目前長度，
  // 長度一樣會「已達上限」，使用者還是打不動。這種情況多給一點空間讓使用者能接著打字/修改，不是鎖死在目前長度；
  // 正常情況（新增，或舊名稱沒超過上限）維持原本的上限。
  favNameInput.maxLength = favNameInput.value.length > FAV_NAME_DEFAULT_MAXLENGTH
    ? favNameInput.value.length + 50
    : FAV_NAME_DEFAULT_MAXLENGTH;
  syncFavNameClearBtn();
  syncFavSubmitState();
  syncFavPreview();
}
function openFavoriteEditor(index, fav, chip){
  if (addFavoriteModal.open) return; // 長按與 contextmenu 可能先後觸發，已經開著就不重複開
  const favs = getFavorites();
  const resolved = findFavoriteIndex(favs, fav, index);
  if (resolved === -1){ renderFavorites(); return; } // 晶片是舊的（別的分頁改過清單）：重畫成最新的，不開視窗
  const target = favs[resolved];
  favEdit = { target, chip, index: resolved, newIndex: resolved, total: favs.length };
  favDefaultLabel = favoriteLabel(target.state || {});
  checkFavoriteRadio("favIcon", target.icon);
  checkFavoriteRadio("favColor", target.color);
  favNameInput.value = target.label;
  configureFavoriteModal();
  syncFavNameField();
  markFavEditHintSeen(); // 都會開編輯視窗了，已經知道這個功能，以後不用再提示
  removeFavEditNotice(); // FAV_EDIT_NOTICE
  openModal(addFavoriteModal);
}
document.getElementById("addFavoriteBtn").addEventListener("click", (e) => {
  if (isCurrentStateFavorite()){
    showPillWarning(e.currentTarget, "這組篩選已經是最愛了", "fa-solid fa-heart");
    return;
  }
  favEdit = null;
  favDefaultLabel = favoriteLabel(currentFilterState());
  configureFavoriteModal();
  ensureFavoriteRadioDefaults();
  favNameInput.value = favDefaultLabel;
  syncFavNameField();
  openModal(addFavoriteModal);
});
// 順序往前／往後移一格；到頭尾時按鈕是 disabled（updateFavOrderControls），點不到，不用再擋。
function moveFavEditOrder(delta){
  favEdit.newIndex += delta;
  updateFavOrderControls();
  syncFavSubmitState();
}
favMoveEarlierBtn.addEventListener("click", () => moveFavEditOrder(-1));
favMoveLaterBtn.addEventListener("click", () => moveFavEditOrder(1));
addFavoriteModal.addEventListener("change", () => { syncFavSubmitState(); syncFavPreview(); }); // 圖示／顏色 radio
// 在最新的清單裡找出正在編輯的那一顆；找不到（開著視窗時被別的分頁改掉或刪掉）就關窗、重畫成最新的，回 -1，不動別顆。
function resolveFavEditIndex(favs){
  const current = findFavoriteIndex(favs, favEdit.target, favEdit.index);
  if (current === -1){ closeFavoriteModal(); renderFavorites(); }
  return current;
}
// 使用者有沒有設「減少動態效果」：有的話，動畫要跳過、直接做最後的狀態。
function prefersReducedMotion(){
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
// 讀 style.css :root 的時長變數（--dur-fast／--dur-base／--dur-slow）轉成毫秒；讀不到用 fallbackMs。
// 要等 CSS 淡出再收尾的 JS 用它，時長就只有 CSS 一份。
function cssDurationMs(name, fallbackMs){
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return fallbackMs;
  return raw.endsWith("ms") ? n : n * 1000;
}
// 等 el「自己」的 CSS 動畫結束就呼叫 done（只呼叫一次）：子元素的動畫結束事件會冒泡上來，那個不算；
// animationend 沒來（分頁在背景等）時，fallbackMs 之後照樣呼叫，fallbackMs 只要比動畫長就好。
// 兩條路誰先到誰收尾，另一條一併取消。
function whenAnimationDone(el, fallbackMs, done){
  const finish = () => {
    clearTimeout(timer);
    el.removeEventListener("animationend", onEnd);
    done();
  };
  const onEnd = (e) => { if (e.target === el) finish(); };
  const timer = setTimeout(finish, fallbackMs);
  el.addEventListener("animationend", onEnd);
}
// 晶片收合消失：套 .removing 動畫（style.css 的 fav-remove），結束後呼叫 done（只呼叫一次）。
// 資料都在動畫開始前就處理好了，動畫只是視覺；使用者設了「減少動態效果」就直接 done。
// 刪除：等編輯視窗淡出完（style.css 的 --dur-base）再開始收合，不然動畫被灰幕蓋住
const favRemoveStartDelayMs = () => cssDurationMs("--dur-base", 200);
const FAV_COLLAPSE_FALLBACK_MS = 1000; // 比 fav-remove 的 .3 秒長就好
function collapseChip(chip, done){
  if (prefersReducedMotion()){ done(); return; }
  chip.style.setProperty("--fav-w", `${chip.offsetWidth}px`); // 寬度收合動畫的起點，要先量好
  chip.classList.add("removing");
  whenAnimationDone(chip, FAV_COLLAPSE_FALLBACK_MS, done);
}
// 按垃圾桶就直接刪，沒有二次確認（刻意設計）。
favDeleteBtn.addEventListener("click", () => {
  if (!favEdit) return;
  const favs = getFavorites();
  const current = resolveFavEditIndex(favs);
  if (current === -1) return;
  favs.splice(current, 1);
  saveFavorites(favs);
  trackEvent("delete_favorite");
  const { chip } = favEdit;
  closeFavoriteModal();
  setTimeout(() => (chip.isConnected ? collapseChip(chip, renderFavorites) : renderFavorites()), favRemoveStartDelayMs());
});
favNameInput.addEventListener("input", syncFavNameField);
favNameInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing && !favModalSubmitBtn.disabled){
    e.preventDefault();
    favModalSubmitBtn.click();
  }
});
document.getElementById("favNameRandomBtn").addEventListener("click", () => {
  favNameInput.value = randomFunnyFavoriteLabel();
  syncFavNameField();
});
favNameClearBtn.addEventListener("click", () => {
  favNameInput.value = "";
  syncFavNameField();
  favNameInput.focus();
});
document.getElementById("favModalCloseBtn").addEventListener("click", closeFavoriteModal);
onModalCancel(addFavoriteModal, closeFavoriteModal); // Esc／返回手勢也要清掉 favEdit
// 長按才開得了編輯視窗、沒有可見提示，所以靠下面的彩虹提示 pill（FAV_EDIT_NOTICE）提醒。
// 「已經知道長按可以編輯」的記號：看過提示 pill、點掉它、或真的開過編輯視窗，就不再提示。
const FAV_EDIT_HINT_KEY = "wg_fav_edit_hint_seen";
function markFavEditHintSeen(){
  writeStored(FAV_EDIT_HINT_KEY, "1");
}
favModalSubmitBtn.addEventListener("click", () => {
  const typedName = favNameInput.value.trim();
  const favs = getFavorites();
  if (!favEdit){
    const icon = checkedValues("favIcon")[0]; // 新增模式的兩組 radio 一定有選取（ensureFavoriteRadioDefaults）
    const color = checkedValues("favColor")[0];
    const name = typedName || favDefaultLabel || favoriteLabel(currentFilterState());
    favs.push({ label: name, icon, color, state: currentFilterState() });
    saveFavorites(favs);
    trackEvent("add_favorite");
    logFavoriteEvent("add");
    // 還沒看過「長按可編輯」的人，renderFavorites 會接一顆提示 pill（FAV_EDIT_NOTICE）；最愛區塊此刻是隱藏的，回篩選頁才看得到。
    renderFavorites();
    closeFavoriteModal();
    return;
  }
  const current = resolveFavEditIndex(favs);
  if (current === -1) return;
  const old = favs[current];
  const name = typedName || favDefaultLabel || favoriteLabel(old.state || {});
  const icon = checkedFavoriteValue("favIcon", old.icon); // 自訂圖示／顏色沒被改就沿用原值
  const color = checkedFavoriteValue("favColor", old.color);
  // 只改名稱／圖示／顏色，state（篩選條件）原封不動；先拿掉、再插到新順序的位置。
  // 沒調順序就留在目前的位置（別的分頁在前面增減過的話，開窗時的位置已經不準，不能拿來插回去）。
  const insertAt = favEdit.newIndex === favEdit.index ? current : favEdit.newIndex;
  favs.splice(current, 1);
  favs.splice(insertAt, 0, { ...old, label: name, icon, color });
  saveFavorites(favs);
  trackEvent("edit_favorite");
  renderFavorites();
  closeFavoriteModal();
});

// FAV_EDIT_NOTICE：給還沒看過「長按可編輯」的人的一次性提示 pill（第一次新增最愛的人、以及編輯功能上線前就有最愛的舊使用者），
// 長得像最愛晶片、接在所有最愛後面，用會流動的彩虹底色。有最愛、而且還沒記為看過就會出現；
// 「看過」的定義是 pill 完整出現在畫面上連續滿 FAV_EDIT_NOTICE_SEEN_MS（載入遮罩還在、分頁在背景、最愛列被藏起來
// ——例如分享連結直接顯示查詢結果——都不算），滿了才寫記號，所以下一次載入就不再出現；點一下則收合並立刻記為看過。
// 這是永久的提示，給第一次新增最愛的人用。
const FAV_EDIT_NOTICE_SEEN_MS = 2000;
const FAV_EDIT_NOTICE_TICK_MS = 500;
const FAV_EDIT_NOTICE_MAX_TICKS = 600; // 一直沒看到（例如停在查詢結果頁）時 5 分鐘後就不再偵測；沒記為看過，下次載入頁面會重新偵測
function removeFavEditNotice(){
  document.querySelector("#favoriteGrid .fav-edit-notice")?.remove();
}
// 整顆 pill 都在畫面內：沒被藏起來、載入遮罩已經消失、分頁在前景。
function isFavEditNoticeOnScreen(el){
  if (document.hidden || document.getElementById("loadingOverlay")) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0
    && r.bottom <= window.innerHeight && r.right <= window.innerWidth;
}
function watchFavEditNoticeSeen(el){
  let visibleMs = 0;
  let ticks = 0;
  const timer = setInterval(() => {
    if (!el.isConnected || ++ticks > FAV_EDIT_NOTICE_MAX_TICKS){ clearInterval(timer); return; }
    if (!isFavEditNoticeOnScreen(el)){ visibleMs = 0; return; } // 要連續滿 2 秒，中途離開畫面就重算
    visibleMs += FAV_EDIT_NOTICE_TICK_MS;
    if (visibleMs < FAV_EDIT_NOTICE_SEEN_MS) return;
    clearInterval(timer);
    markFavEditHintSeen();
    trackEvent("fav_edit_notice_shown", {});
  }, FAV_EDIT_NOTICE_TICK_MS);
}
function appendFavEditNotice(grid){
  if (readStored(FAV_EDIT_HINT_KEY) === "1") return; // 已經知道長按可以編輯了
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "fav-item fav-rainbow-flow fav-edit-notice";
  btn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i>長按最愛可以編輯';
  btn.addEventListener("click", () => {
    markFavEditHintSeen();
    trackEvent("fav_edit_notice_dismiss", {});
    btn.disabled = true; // 收合動畫期間不要再被點
    collapseChip(btn, () => btn.remove());
  });
  grid.appendChild(btn);
  watchFavEditNoticeSeen(btn);
}

const clearMemoryModal = document.getElementById("clearMemoryModal");
document.getElementById("clearMemoryBtn").addEventListener("click", () => openModal(clearMemoryModal));
document.getElementById("clearMemoryCloseBtn").addEventListener("click", () => clearMemoryModal.close());
// 「篩選記憶」＝勾選條件、常用排序（點擊次數）、分店地區展開狀態；新增這類記憶的 key 要加進來。
// 其餘（wg_client_id、提醒分鐘、wg_theme 主題偏好、各種旗標）不清：清掉 wg_client_id 會讓同一個人在最愛統計裡變成新使用者。
const FILTER_MEMORY_KEYS = [
  ...SELECTION_STORAGE_KEYS,
  "wg_branch_clicks", "wg_course_clicks", "wg_teacher_clicks",
  "wg_zone_states",
];
// 兩顆按鈕按了就清，沒有第二次確認（這個視窗本身就是確認）。
document.getElementById("clearFiltersMemoryBtn").addEventListener("click", () => {
  trackEvent("clear_memory", { memory_type: "filters" });
  FILTER_MEMORY_KEYS.forEach(removeStored);
  // 一併清掉清單與廣告本機快取，作為使用者手動破快取出口。
  removeStored(FILTER_OPTIONS_CACHE_KEY);
  removeStored(ADS_CACHE_KEY);
  location.reload(); // 排序與展開狀態是載入時套用的，重新整理最簡單
});
document.getElementById("clearFavoritesBtn").addEventListener("click", () => {
  trackEvent("clear_memory", { memory_type: "favorites" });
  removeStored(FAVORITES_KEY);
  clearMemoryModal.close();
  renderFavorites();
});

// 淺色／深色切換（頁尾的按鈕）：預設淺色、不跟隨系統設定；選深色才在 localStorage 留下 wg_theme=dark，換回淺色就清掉。
// 開頁時由 theme-init.js 在 <head> 先把 data-theme 貼到 <html>（趕在第一次繪製前，才不會先閃白），這裡只負責按鈕與切換。
const THEME_STORAGE_KEY = "wg_theme";
const themeToggleBtn = document.getElementById("themeToggleBtn");
function isDarkTheme(){
  return document.documentElement.getAttribute("data-theme") === "dark";
}
function renderThemeToggle(){
  const dark = isDarkTheme();
  const label = dark ? "切換為淺色模式" : "切換為深色模式";
  themeToggleBtn.innerHTML = `<i class="fa-solid fa-fw ${dark ? "fa-sun" : "fa-moon"}"></i>`;
  themeToggleBtn.setAttribute("aria-label", label);
  themeToggleBtn.title = label;
}
let themeSwitchTimer = null;
themeToggleBtn.addEventListener("click", () => {
  const next = isDarkTheme() ? "light" : "dark";
  // 先加 theme-switching（style.css：全站顏色淡入淡出），過場跑完再拿掉，平常的 hover／選取不受影響。
  document.documentElement.classList.add("theme-switching");
  clearTimeout(themeSwitchTimer);
  themeSwitchTimer = setTimeout(() => document.documentElement.classList.remove("theme-switching"), 400);
  if (next === "dark"){
    document.documentElement.setAttribute("data-theme", "dark");
    writeStored(THEME_STORAGE_KEY, "dark");
  } else {
    document.documentElement.removeAttribute("data-theme");
    removeStored(THEME_STORAGE_KEY);
  }
  renderThemeToggle();
  retintCharts();
  trackEvent("toggle_theme", { theme: next });
});
renderThemeToggle();

// 語音搜尋（對所有人開放，沒有開關）：
// 篩選頁完全沒勾選任何篩選（跟 #resetFiltersBtn 呈現 .gray-btn 同一個條件，比查詢鈕原本的
// isSearchValid() 更嚴格）時，查詢鈕圖示會從放大鏡換成麥克風，點下去語音輸入，
// 自動比對出分店/老師/課程/星期/時段/教室並直接送出查詢——沒有「聽到了沒」的確認畫面；
// 有勾選任何篩選時仍是放大鏡的原本查詢。瀏覽器不支援語音（isVoiceSupported() 為假）或麥克風權限被拒時，一律維持放大鏡。
// 比對演算法在另外延遲載入的 voice-search.js（見 loadVoiceSearch），這裡只負責：
// 查詢鈕的圖示/狀態機、SpeechRecognition／錄音生命週期、以及套用/送出篩選的兩個全域出口
// （window.applyVoiceFilters／window.submitVoiceSearch，voice-search.js 比對完會呼叫這兩個）。
const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
function isSpeechRecognitionSupported(){ return !!SpeechRecognitionCtor; }
// 雙軌（見 docs/voice-search.md）：iOS／iPadOS 的 Safari（含加到主畫面的 PWA）SpeechRecognition 第二次
// 之後收不到音，是 WebKit 平台 bug、純 JS 繞不過，所以這類裝置完全不走 SpeechRecognition，改用 MediaRecorder
// 錄最長 VOICE_RECORD_MAX_MS、上傳 Worker 的 /transcribeVoice 用 Workers AI 轉成文字，再丟進同一個比對引擎。
// 其他裝置（桌面、Android）照舊用瀏覽器原生 SpeechRecognition，這條路徑一行都沒動。
// iOS／iPadOS 判斷：下載圖片（iOS 的 <a download> 不會存檔，改開預覽視窗）也用同一個。
// iPadOS 13 起 UA／platform 都偽裝成 Mac，要另外用「有沒有觸控」分辨：除了 ontouchend 再加
// maxTouchPoints > 1 輔助（真正的 Mac 沒有多點觸控），兩個條件任一成立就算 iPad。
// 放在使用它的語音區塊之前、不靠函式提升：以前定義在下載圖片那段（約 1300 行之後），語音在載入時就會呼叫它，
// 之後有人把那段包進區塊或改成 const，整支 script.js 會在載入時丟 ReferenceError。
function isIOS(){
  return /iP(hone|od|ad)/.test(navigator.platform)
    || (navigator.userAgent.includes("Mac") && ("ontouchend" in document || navigator.maxTouchPoints > 1));
}
function useRecorderVoice(){
  return isIOS() && typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
}
function isVoiceSupported(){ return useRecorderVoice() || isSpeechRecognitionSupported(); }
// "idle" | "starting"（已按下，等瀏覽器權限視窗／onstart）| "listening"（真的在收音）| "processing"（收到結果，比對中）。
// 原本 voiceRecognitionState／voiceProcessing 是兩個獨立旗標，"starting"／"processing" 這兩個中間狀態
// 一律用同一個 state 表示：micEligible() 只看是不是 "idle"，不用再各自檢查兩個變數。
let voiceRecognitionState = "idle";
// 麥克風權限被拒絕後，紅色麥克風要變回原本的灰色查詢鈕，不然使用者會一直點到注定失敗的麥克風。
// 單一狀態值（不是兩個各自要注意先後順序的旗標）："unknown"（還不知道，例如查不到 Permissions API
// 的瀏覽器、或還沒查完）｜"prompt"｜"granted"｜"denied"。有 Permissions API 支援的瀏覽器用真正的
// 權限狀態（見下方 navigator.permissions.query，連使用者事後跑去瀏覽器設定重新允許都會透過 onchange
// 自動反映，不用重新整理頁面）直接覆寫這個值；只有在查不到 Permissions API（仍是 "unknown"）時，
// onerror 收到 not-allowed 才退回去把它設成 "denied"，只能重新整理頁面復原——使用者只是把瀏覽器原生
// 的麥克風權限視窗按掉（不等於真的封鎖）時，真正的權限狀態通常還是 "prompt"，onchange 永遠不會觸發，
// 若 onerror 也跟著設成 "denied" 就會卡住回不去，所以已經查得到真正狀態時 onerror 不該再自己猜。
let voiceMicPermission = "unknown";
// room 一定會有預設值（團體教室），所以不算進「有沒有選篩選」的判斷，不然按鈕永遠不會變灰——
// #resetFiltersBtn 的灰色狀態跟麥克風是否出現共用這個判斷。
function hasAnyFilterSelected(){
  return FILTER_GROUPS.some(name =>
    name !== "room" && document.querySelector(`#${name}Grid input[name="${name}"]:checked`)
  );
}
// 麥克風出現條件故意比 isSearchValid()（只看分店/老師）更嚴格，鍵結 resetFiltersBtn 的灰色條件；
// 聖誕樹彩蛋只取代「放大鏡」，不影響麥克風：沒選任何篩選時照常是麥克風，選了篩選才換成樹。
function micEligible(hasAny){
  return isVoiceSupported() && voiceRecognitionState === "idle" && voiceMicPermission !== "denied"
    && !(hasAny ?? hasAnyFilterSelected());
}
// 查詢鈕圖示的單一決定點：語音辨識／比對中（"processing"）是轉圈圈；沒選任何篩選且支援語音
// （或已經按下麥克風、等待中／收音中）是麥克風；其餘是放大鏡，聖誕期間換成樹。查詢送出中（.busy）的轉圈圈由
// runSearchAndShowResults 自己設定（refreshSubmitIcon 遇到 .busy 直接 return），不經過這裡。
// mic 由呼叫端算好傳進來（refreshSubmitIcon() 已經算過一次，這裡不用重算一次 micEligible()）。
function computeSubmitIconClass(mic, recognizing){
  // 語音辨識／比對中（iOS 要上傳雲端轉文字，會有一兩秒）：轉圈圈，跟查詢中同一個圖示，
  // 之後直接送出查詢時 .busy 的轉圈圈會無縫接上，使用者看到的是「麥克風 → 聆聽動畫 → 轉圈圈」。
  // fa-spin 在使用者開了「減少動態效果」時 Font Awesome 自己會停掉動畫，不用另外處理。
  if (recognizing) return "fa-solid fa-spinner fa-spin";
  if (mic) return "fa-solid fa-microphone";
  return xmasActive ? "fa-solid fa-tree" : "fa-solid fa-magnifying-glass";
}
// 錄音中的視覺（iOS 錄音路徑）：進度環是 index.html 裡的靜態 SVG，只有 .voice-recording 時顯示，
// 每次重新顯示 CSS 動畫自然從頭跑；動畫時間用 --voice-max 傳給 CSS，來源是 VOICE_RECORD_MAX_MS（跟自動停止的計時器同一個常數）。
// 倒數靠 CSS 動畫，不要用 setInterval 逐秒更新。
// 音量條是模擬的起伏（整體像說話一樣忽大忽小、偶爾停頓，每根各自起伏），不是真的音量：
// 用 AudioContext／AnalyserNode 接同一條 stream 會動到 iOS 的音訊 session，這個平台在這裡踩過很多次坑，不值得冒險。
let recordingBarsRaf = 0;
function setRecordingVisuals(submitBtn, on){
  const was = submitBtn.classList.contains("voice-recording");
  submitBtn.classList.toggle("voice-recording", on);
  if (was === on) return;
  cancelAnimationFrame(recordingBarsRaf);
  const bars = [...submitBtn.querySelectorAll(".voice-bars span")];
  bars.forEach((bar) => { bar.style.transform = ""; });
  if (!on) return;
  submitBtn.style.setProperty("--voice-max", VOICE_RECORD_MAX_MS + "ms");
  if (prefersReducedMotion()) return; // 減少動態效果：音量條不播（CSS 也把它藏起來）
  let env = 0, envTarget = 0.6, envNext = 0;
  const level = bars.map(() => 0), target = bars.map(() => Math.random()), next = bars.map(() => 0);
  const tick = (t) => {
    if (t > envNext){ envTarget = Math.random() < 0.22 ? 0.06 : 0.3 + Math.random() * 0.7; envNext = t + 90 + Math.random() * 230; }
    env += (envTarget - env) * (envTarget > env ? 0.38 : 0.12); // 起音快、收音慢
    bars.forEach((bar, i) => {
      if (t > next[i]){ target[i] = Math.random(); next[i] = t + 60 + Math.random() * 120; }
      level[i] += (target[i] - level[i]) * 0.3;
      bar.style.transform = "scaleY(" + (0.15 + 0.85 * Math.min(1, env * (0.35 + 0.8 * level[i]))).toFixed(3) + ")";
    });
    recordingBarsRaf = requestAnimationFrame(tick);
  };
  recordingBarsRaf = requestAnimationFrame(tick);
}
function refreshSubmitIcon({ valid, hasAny } = {}){
  const submitBtn = document.getElementById("scheduleSubmitBtn");
  if (submitBtn.classList.contains("busy")) return; // 查詢中的樣式交給 runSearchAndShowResults 自己管
  const mic = voiceRecognitionState !== "idle" || micEligible(hasAny);
  // 狀態在這裡一次推導：iOS 錄音路徑聆聽中（recording）是停止鈕＋進度環；SpeechRecognition 路徑聆聽中（listening）是脈動環；
  // 已按停止、等錄音收尾（stopping）跟辨識中（processing）一樣是轉圈圈。recording 與 listening 互斥。
  const session = activeRecorderSession;
  const stopping = !!session?.stopping;
  const recognizing = voiceRecognitionState === "processing" || stopping;
  const inVoice = voiceRecognitionState === "listening" && !stopping;
  submitBtn.classList.toggle("coral-btn", mic);
  submitBtn.classList.toggle("voice-listening", inVoice && !session);
  setRecordingVisuals(submitBtn, inVoice && !!session);
  if (mic) submitBtn.classList.remove("gray-btn");
  else if (!(valid ?? isSearchValid())) submitBtn.classList.add("gray-btn");
  submitBtn.querySelector("i").className = computeSubmitIconClass(mic, recognizing);
  submitBtn.setAttribute("aria-label", !mic ? "查詢課表"
    : recognizing ? "辨識中"
    : inVoice ? (session ? "停止錄音" : "聆聽中，再次點擊結束")
    : "語音搜尋課表");
}

// 瀏覽器連語音搜尋都不支援時（沒有 SpeechRecognition、也不能走 iOS 錄音），查麥克風權限毫無意義
// （micEligible() 一定是 false）——不用為了這種瀏覽器也付出一次非同步的 Permissions API 查詢＋留著一個常駐的 onchange listener。
if (isVoiceSupported() && navigator.permissions?.query){
  navigator.permissions.query({ name: "microphone" }).then((status) => {
    voiceMicPermission = status.state;
    refreshSubmitIcon();
    status.onchange = () => {
      voiceMicPermission = status.state;
      refreshSubmitIcon();
    };
  }).catch(() => {}); // 查不到（例如 Safari 不支援 "microphone" descriptor）就維持 "unknown"，退回 onerror 的 fallback
}

const loadVoiceSearch = createVendorScriptLoader("voice-search.js?v=30", () => !!window.WGVoiceSearch);
let activeRecognition = null;
let voiceTimeoutTimer = null;
let voiceAudioStartTimer = null;
const VOICE_RECOGNITION_TIMEOUT_MS = 6000;
// iOS 錄音路徑（useRecorderVoice）：一次最長錄 6 秒（太短會把講兩個條件的一句話無聲截斷——一句話約 3～4 秒、再扣掉開口前的停頓；
// 太長則逼近 Worker 的 256KB 上傳上限；它同時是成本與上傳量的天花板，也是沒再點一下時要等的時間）；
// 點下麥克風到真的拿到麥克風（getUserMedia 回來，中間可能卡在權限視窗）最多等 10 秒，比錄音上限寬，因為第一次要讓人看懂並按下權限視窗；
// 上傳＋轉錄最多等 15 秒。三個時間都是起始值，沒有精確測試依據。
const VOICE_RECORD_MAX_MS = 6000;
const VOICE_RECORD_START_TIMEOUT_MS = 10000;
const VOICE_TRANSCRIBE_TIMEOUT_MS = 15000;
const VOICE_ENGINE_LOAD_TIMEOUT_MS = 10000; // 拿到文字後等 voice-search.js 載入的上限（它在點麥克風時就開始平行載入）
let activeRecorderSession = null; // iOS 錄音路徑目前這一次的 session（見 startRecorderVoiceSearch）
let activeTranscribeController = null; // 正在上傳辨識的那一個請求（cancelVoiceSearch 要能中止它，不讓它白白跑完耗 Workers AI 額度）
// 上一個 session 真的被瀏覽器收尾完（麥克風資源釋放）了嗎——下一次點麥克風要先確認這個是 true
// 才能開始新的收音。實機 iOS 測試發現：stop()／abort() 兩種寫法都一樣，第二次語音查詢會
// 「完全沒聽到聲音」，懷疑是上一個 session 的底層音訊資源還沒真的釋放乾淨，新的 SpeechRecognition
// 就搶著 start()，結果根本沒拿到真正的收音。**這裡刻意用同步的布林值查詢，不是 await 一個 promise**：
// iOS Safari 的 SpeechRecognition.start() 要求必須在使用者點擊的同一個同步呼叫鏈裡觸發，中間只要
// 插入任何 await／microtask（哪怕是 await 一個已經 resolved 的 promise，JS 規範上也一定會讓後面的
// 程式碼延到下一個 microtask 才繼續），iOS 就可能認定這次呼叫已經脫離「使用者手勢」，靜默讓收音失效
// ——這樣反而可能讓「每一次」語音查詢都收不到音，不只是第二次。所以不用 Promise 讓下一次呼叫自動
// 等待，改成：還沒收尾完就直接放棄這次點擊、顯示提示，讓使用者自己再點一次（下一次點擊本身就是新的
// 使用者手勢，到時候通常已經收尾完畢）。只有這個 session 自己的 onend／start() 例外會把它設回 true。
let recognitionReady = true;
// onend 事件觸發不等於 iOS 底層真的把麥克風硬體釋放乾淨：實機上看過，onend 已經來過、
// recognitionReady 照理說已經能開始下一次，但緊接著點第二次麥克風時 UI 正常進入「聆聽中」
// （紫色/紅色、脈衝環都有），手機狀態列卻只有麥克風圖示、沒有代表「真的在收音」的橘色圓點，
// 等於完全沒收到音。緩衝一小段時間才把 recognitionReady 設回 true，讓太快點第二次的使用者
// 先吃到「請稍候一下再試一次」；緩衝期間之外的下一次點擊本身仍是全新、同步的使用者手勢，
// 不受影響（這個緩衝只延後「門什麼時候重新打開」，不是在點擊當下 await 等待，不會重蹈
// 「await 讓 recognition.start() 脫離使用者手勢同步呼叫鏈」的舊坑）。
const RECOGNITION_COOLDOWN_MS = 400;
// onstart 觸發後，給瀏覽器這麼長時間真的開始收音（onaudiostart）；正常情況權限已經允許過，
// 硬體應該幾乎立刻回應，抓一個比 6 秒逾時短一些的值，讓「麥克風其實叫不醒」這種情況能提早
// 偵測到、提早提示使用者，不用乾等到 6 秒逾時才知道這次注定沒有結果。
const AUDIO_START_CHECK_MS = 2500;

// 聆聽／比對期間鎖住的不只是重設/通知兩顆按鈕，篩選 checkbox 本身也要鎖：不然使用者在這段期間
// 手動勾選，會被語音結果套用時的 applyFilterState()（整組取代）悄悄蓋掉、毫無提示。
// day/time/room/branch 的 checkbox 一律寫死在 index.html、parse 完就不會再變，第一次用到就快取起來，
// 不用每次鎖/解鎖都重新查一次 DOM（光分店就 100 多個 checkbox）。course/teacher 是 /filterOptions
// 回來後才非同步渲染的，用到當下不一定已經存在，故意不快取，照舊每次查 document.querySelectorAll。
const STATIC_LOCK_GROUPS = ["day", "time", "room", "branch"];
let cachedStaticLockInputs = null;
let voiceRecordingLocked = false;
function setVoiceRecordingLock(active){
  voiceRecordingLocked = active;
  ["resetFiltersBtn", "notifyBtn"].forEach(id => {
    const el = document.getElementById(id);
    el.disabled = active;
    el.classList.toggle("voice-dimmed", active);
  });
  // 最愛晶片（點了直接套用並查詢，進結果頁）與分店區的距離／全選鈕（直接改勾選）也會改掉篩選，一樣要鎖：
  // 不然語音結果回來時整組取代，手動的改動毫無提示地消失，或結果頁被語音那一輪的查詢蓋掉。這些元素數量少、
  // 最愛晶片又會重畫，不快取、每次現查。
  document.querySelectorAll("#favoriteGrid .fav-item, #branchSectionHead .pill-btn, #branchGrid .pill-btn").forEach(el => {
    el.disabled = active;
    el.classList.toggle("voice-dimmed", active);
  });
  if (!cachedStaticLockInputs){
    cachedStaticLockInputs = STATIC_LOCK_GROUPS.flatMap(name => [...document.querySelectorAll(`input[name="${name}"]`)]);
  }
  cachedStaticLockInputs.forEach(input => { input.disabled = active; });
  ["course", "teacher"].forEach(name => {
    document.querySelectorAll(`input[name="${name}"]`).forEach(input => { input.disabled = active; });
  });
}
// 預設是 SpeechRecognition 路徑用的兩行版（「聆聽中・請說話」加「再點一下或停頓即可結束」）；iOS 錄音路徑傳 compact=true，
// 只顯示「聆聽中」：它沒有「停頓自動結束」，預設的副文字會誤導，而且不需要對使用者多做說明。
let voiceStartingSlowTimer = null; // 「準備中」等太久要換成「麥克風啟動中」的計時器（見 showVoicePreparingTooltip）
function showVoiceTooltipHtml(html, wrap){
  clearTimeout(voiceStartingSlowTimer); // 任何新的提示都取代還沒觸發的換字
  hideTooltipElementImmediately(pillWarnTooltip); // 避免跟還在淡出的提示/警告 pill 疊在一起
  clearTimeout(pillWarnTimer);
  voiceTooltipEl.innerHTML = html;
  // 兩行版用固定寬度的 wrap 版型；單行讓提示依文字長度縮到最短。
  voiceTooltipEl.classList.toggle("wrap", wrap);
  voiceTooltipEl.classList.add("visible");
}
function showVoiceTooltip(compact = false){
  showVoiceTooltipHtml(compact ? "聆聽中" : '聆聽中・請說話<span class="voice-tooltip-hint">再點一下或停頓即可結束</span>', !compact);
}
// 按下麥克風到真的開始收音之間（"starting"）：瀏覽器／系統在開麥克風，這段畫面原本完全沒有回饋，
// 使用者容易搶先開口、前幾個字沒收到。顯示「準備中」告訴他先等一下；
// 進入 "listening" 時 showVoiceTooltip() 換成「聆聽中」，字一換就是「現在可以講了」的信號。
// 兩段式：iOS 實機量到熟了之後（暖啟動）按下到開始錄約 0.33～0.39 秒，只會看到「準備中」一閃；
// 第一次（冷啟動，Safari 約 1.2 秒、Chrome 約 1.7 秒且含權限視窗）等超過 VOICE_STARTING_SLOW_MS 還沒開始，
// 就換成「麥克風啟動中」，讓人知道為什麼比較久。不預測冷暖（沒有 API 能事先知道，暖的狀態能撐多久也沒量過），
// 純看實際等了多久。失敗、逾時、取消一律經過 resetVoiceUI() → hideVoiceTooltip()，不會留著。
const VOICE_STARTING_SLOW_MS = 750; // 夾在暖啟動（約 0.39 秒以內）與冷啟動（約 1.2 秒以上）中間
function showVoicePreparingTooltip(){
  showVoiceTooltipHtml("準備中", false);
  voiceStartingSlowTimer = setTimeout(() => {
    if (voiceRecognitionState === "starting") showVoiceTooltipHtml("麥克風啟動中", false);
  }, VOICE_STARTING_SLOW_MS);
}
function hideVoiceTooltip(){
  clearTimeout(voiceStartingSlowTimer);
  voiceTooltipEl.classList.remove("visible", "wrap");
}
// 把這次 recognition 的計時器／參照／提示收乾淨，但不解鎖按鈕、不改 voiceRecognitionState——
// 呼叫端（onresult 收到結果轉成 "processing"、或 resetVoiceUI() 真的回到 "idle"）自己決定下一步。
// 取名特意跟 resetVoiceUI() 分開（不是「reset」系列），避免以後有人誤以為它也會解鎖/收尾。
function clearRecognitionSession(){
  clearTimeout(voiceTimeoutTimer);
  clearTimeout(voiceAudioStartTimer);
  voiceAudioStartTimer = null;
  activeRecognition = null;
  hideVoiceTooltip();
}
// 真正「這次語音嘗試整個結束」才呼叫：取消、逾時、辨識出錯、沒聽到聲音、比對/送出完成都走這裡。
// 第一行 cancelRecorderSession() 是 iOS 錄音路徑的收尾：停掉錄音、放開麥克風串流。放在這裡（而不是讓每個呼叫端
// 各自記得先呼叫）是因為只重設畫面會把計時器清掉、錄音物件與麥克風卻繼續開著（iOS 橘點一直亮）；
// 沒有錄音 session 時（SpeechRecognition 路徑、或錄音已經正常結束）是 no-op，不影響桌面。
function resetVoiceUI(){
  cancelRecorderSession();
  clearRecognitionSession();
  setVoiceRecordingLock(false);
  voiceRecognitionState = "idle";
  refreshSubmitIcon();
}
function reportVoiceFailure(reason, message){
  trackEvent("voice_search_failed", { reason });
  showPillWarning(document.getElementById("scheduleSubmitBtn"), message);
}
// 拔掉這個 recognition 物件「會顯示訊息／改狀態」的事件處理器：abort()/stop() 之後瀏覽器仍會非同步
// 觸發 onerror("aborted")／onresult，不拔掉的話這些事後才到的事件會跟呼叫端自己的收尾重複處理
// （例如彈出第二次、矛盾的失敗訊息）。onend 刻意不拔：它是瀏覽器唯一會告訴我們「這個 session 真的
// 結束、麥克風資源釋放了」的信號，下一次點麥克風要看 recognitionReady 才知道能不能開始新的收音。
// 順便呼叫 recognition._markSettled()：這個 session 的使用者可見結果（訊息、狀態收尾）已經處理過了，
// 之後才非同步觸發的 onend 只會把 recognitionReady 設回 true，不會再重複跳一次訊息。
// _markSettled 是 startVoiceSearch() 建立這個 recognition 物件時掛上去的，特意存在物件本身（不是
// 模組層級變數）：模組層級的共用旗標會被「下一個 session」的重設覆蓋，導致這個已經過期的 session
// 事後才到的 onend 誤判成新 session 還沒處理過，把新 session 正在進行的聆聽狀態打斷、重複跳訊息。
function detachRecognitionHandlers(recognition){
  recognition._markSettled?.();
  recognition.onstart = null;
  recognition.onresult = null;
  recognition.onerror = null;
}
// 拔掉處理器＋abort() 這組動作 cancelVoiceSearch()／handleVoiceTimeout() 都要做，抽成一個共用函式；
// 回傳「有沒有真的中止到什麼」，讓 handleVoiceTimeout() 可以沿用原本「沒有 session 就整個不做事」的行為。
// 實機驗證過：就算改成每次都丟棄、強制下一次 new 全新物件，「沒聽到聲音」／「使用者自己按
// 中止」這兩種會真的呼叫到這裡（abort()）的路徑，麥克風還是叫不醒——代表問題不在「這個 JS 物件」
// 層級（新舊物件結果一樣），而是手動呼叫 abort()/stop() 這個動作本身，讓整個分頁底層的音訊硬體
// 狀態卡住，不是靠換物件能救回來的（跟「必須整個關掉 App 才會好」是同一個現象）。
// 曾經試過「共用同一個物件、手動中止過就丟棄重建」的機制，驗證無效後已經拿掉，退回最簡單的寫法。
function abortActiveRecognition(){
  if (!activeRecognition) return false;
  detachRecognitionHandlers(activeRecognition);
  try{ activeRecognition.abort(); } catch(e){}
  return true;
}
// 目前唯一的呼叫端是「清除篩選」（#resetFiltersBtn）：那顆鈕在語音進行中是 disabled（setVoiceRecordingLock），
// 所以實際上語音進行中碰不到這裡。以前還有「語音搜尋開關」會在辨識中途取消，voiceRunId／
// isCurrent／取消上傳都是為它準備的；留著當防護，之後若有新的取消來源可以直接用。
function cancelVoiceSearch(){
  abortActiveRecognition();
  voiceRunId++; // 讓還在上傳辨識中的那一輪（runVoiceProcessing）變成過期，結果回來不再套用
  activeTranscribeController?.abort(); // 要在 voiceRunId++ 之後：上傳因此失敗時，那一輪的 catch 才看得出自己已經過期、不跳錯誤訊息
  resetVoiceUI();
}
// 切到背景時把畫面狀態收乾淨（不碰 recognition 物件本身）：continuous=false 只有「真的講完話
// 偵測到停頓」或逾時才會自然結束，使用者點了麥克風、還沒講話就切到別的 App 的話，收音會一直
// 掛著不會自動停（Web Speech API 規範本身的行為，不是沒處理好——MDN 官方範例也一樣，使用者
// 實測驗證過）。**刻意不呼叫 cancelVoiceSearch()／abortActiveRecognition()**：使用者懷疑手動
// abort() 可能反而干擾 iOS 收尾音訊 session 的時機（跟 onresult 那邊拿掉 abort() 的實驗是
// 同一個方向），這裡改成只呼叫 resetVoiceUI()——把畫面按鈕解鎖、狀態改回 "idle"、清掉計時器，
// 但不碰底層 recognition，讓它自己照 continuous=false 的規則結束。代價是：如果這之後瀏覽器
// 才姍姍來遲觸發 onresult／onend，因為 handler 沒被拔掉，仍可能跳出遲到的訊息或悄悄套用結果——
// 跟 onresult 拿掉 abort() 那個實驗接受的風險是同一種，一起觀察。
// 刻意只在 "starting"／"listening" 這兩個真的還握著麥克風的狀態才處理："processing"（已經拿到
// 結果、在比對/送出中）這時候 recognition 早就不歸我們管了（onresult 一開始就清空
// activeRecognition），這裡貿然呼叫 resetVoiceUI() 只會讓狀態提前跳回 "idle"、跟稍後
// applyTranscript() 真正套用/送出的結果打架，徒增一個不相關的新問題。
// iOS 錄音路徑的錄音物件是我們自己持有的（不像 SpeechRecognition 有 abort() 干擾 iOS 音訊 session 的疑慮），
// resetVoiceUI() 會一併把它停掉、放開麥克風；SpeechRecognition 路徑沒有錄音 session，這一步是 no-op。
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && (voiceRecognitionState === "starting" || voiceRecognitionState === "listening")) resetVoiceUI();
});
// re-tap 用 stop()（不是 abort()）：結束音訊擷取但仍會對已經聽到的內容觸發一次 onresult——
// continuous=false 本來就是「暫停就結束」，re-tap 等於幫使用者提前結束這個暫停等待，不是放棄已經講的內容。
// iOS 錄音路徑的 re-tap 則是提前結束錄音（recorder.stop() 之後會照常走上傳辨識）。
function stopVoiceSearchManually(){
  if (activeRecorderSession){ stopRecorderSession(activeRecorderSession); return; }
  if (activeRecognition){ try{ activeRecognition.stop(); } catch(e){} }
}
// 逾時保險：瀏覽器的麥克風權限視窗如果使用者一直不理（不同意也不拒絕），SpeechRecognition
// 既不會觸發 onstart 也不會觸發 onerror，畫面會卡在看起來什麼事都沒發生。所以逾時計時從
// startVoiceSearch() 一開始（點下麥克風那一刻）就起算，不是等 onstart 才開始算——這樣不管是
// 「權限視窗沒人理」還是「已經在聽但一直不講話」，6 秒後都會放棄。
// iOS 錄音路徑等 getUserMedia（同樣可能卡在權限視窗）也共用這個處理，只是等待時間是 VOICE_RECORD_START_TIMEOUT_MS；
// 兩條路徑一個有 recognition、一個有錄音 session，都沒有就代表已經收尾過了，不重複顯示訊息。
function handleVoiceTimeout(){
  if (!abortActiveRecognition() && !activeRecorderSession) return;
  resetVoiceUI();
  reportVoiceFailure("timeout", "沒有反應，請再試一次");
}
// 轉錄／上傳失敗要帶「GA reason＋給使用者看的訊息」進 runVoiceProcessing 的 catch。
class VoiceFailure extends Error {
  constructor(reason, message){ super(message); this.reason = reason; }
}
// 拿到一段文字之後共用的流程：SpeechRecognition 的 onresult 與 iOS 錄音上傳辨識完都走這裡。
// getTranscript 回傳（或 resolve 成）辨識出來的文字；iOS 路徑裡它是「上傳＋雲端轉錄」，會花一兩秒。
// 整段（含狀態切換／refreshSubmitIcon）都包在 try/finally 裡：任何一步意外丟例外，
// finally 的 resetVoiceUI() 都保證會跑，不會讓狀態卡在 "processing" 回不去 "idle"。
// voiceRunId：iOS 路徑的辨識期間比較久，這段時間這一輪若被取消（cancelVoiceSearch）甚至又開始新的一次錄音；
// 過期的這一輪結果回來時不能再套用、也不能 resetVoiceUI() 把新的一輪蓋掉。
let voiceRunId = 0;
async function runVoiceProcessing(getTranscript){
  const runId = ++voiceRunId;
  const isCurrent = () => runId === voiceRunId;
  try{
    voiceRecognitionState = "processing";
    refreshSubmitIcon();
    const transcript = ((await getTranscript()) || "").trim();
    if (!isCurrent()) return;
    if (!transcript){ reportVoiceFailure("empty", "沒聽清楚，請再試一次"); return; }
    // 載入比對引擎（通常在錄音期間就載好了）加上限：<script> 一直載不進來、也沒失敗的話，
    // 狀態會停在 "processing"、篩選全被鎖住，只能重新整理頁面。
    await withTimeout(loadVoiceSearch(), VOICE_ENGINE_LOAD_TIMEOUT_MS, "載入語音比對");
    // isCurrent 傳進去：載入引擎之後、applyTranscript 內部等篩選選項／建詞彙表還有一段非同步，取消可能發生在那裡
    // （例如被取消後又馬上開始新的一輪），voice-search.js 在那段之後檢查一次，過期就什麼都不套用、不送出。
    // 聽懂的範圍（spans）由 applyTranscript 在送出之前交過來，結果頁用它把原句裡的關鍵字標色。
    const spoken = { text: transcript, spans: [] };
    pendingVoiceTranscript = spoken;
    const outcome = await window.WGVoiceSearch.applyTranscript(transcript, isCurrent, (spans) => { spoken.spans = spans; });
    if (outcome === "submitted") trackEvent("voice_search_matched", {});
    else if (outcome === "insufficient") reportVoiceFailure("insufficient", "請補充分店或老師名稱再試一次");
    else if (outcome === "no-match") reportVoiceFailure("no-match", "聽不懂這個條件，請再試一次");
    // "cancelled"：這一輪在比對期間已經過期（被 cancelVoiceSearch() 取消），voice-search.js 什麼都沒套用/送出，
    // 這裡也不用再顯示任何訊息（使用者已經看到自己的操作結果，不需要多一次提示）。
  } catch(e){
    if (!isCurrent()) return;
    if (e instanceof VoiceFailure){
      reportVoiceFailure(e.reason, e.message);
    } else {
      console.error("語音搜尋比對失敗", e);
      reportVoiceFailure("apply-error", "搜尋發生錯誤，請再試一次");
    }
  } finally {
    if (isCurrent()) resetVoiceUI();
  }
}

// ---- iOS／iPadOS 錄音路徑（第十版）----
// 注意：SpeechRecognition 那邊「點擊到 start() 之間不能插入 await」的教訓，這裡對應的是「getUserMedia() 要在
// 點擊的同步呼叫鏈裡第一個被呼叫」（startRecorderVoiceSearch 在第一個 await 之前只做同步的狀態設定）。
// 其餘（MediaRecorder.start()、上傳）都在使用者手勢授權之後，不受這個限制。
function pickRecorderMimeType(){
  // iOS Safari 一定支援 audio/mp4（AAC）；其餘是保險，萬一 isTypeSupported 都不認就交給瀏覽器預設。
  return ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find((t) => MediaRecorder.isTypeSupported?.(t)) || "";
}
function releaseRecorderStream(session){
  // 一定要把每條音軌 stop()，iOS 才會真的放開麥克風（狀態列的橘點才會消失），不能只丟掉 stream 參照。
  session.stream?.getTracks().forEach((track) => track.stop());
}
function stopRecorderSession(session){
  if (session.recorder?.state === "recording"){
    session.stopping = true;
    if (session === activeRecorderSession) refreshSubmitIcon(); // 手動或到時停止的那一刻就更新畫面，不等 onstop
    try{ session.recorder.stop(); } catch(e){ console.error(e); }
  }
}
// 放棄這次錄音（取消、切到背景、失敗）：停掉錄音、放開麥克風，並把 activeRecorderSession 清掉。
// 「這個 session 已經被取消／結束」就是 activeRecorderSession !== session——之後才非同步到的 onstop／onerror／
// getUserMedia 結果都靠這個判斷要不要處理（不另外存一個 cancelled 旗標，免得兩個來源不一致）。
// 沒有進行中的 session 就什麼都不做。resetVoiceUI() 會呼叫它，所以每個「這次語音嘗試整個結束」的出口都會一併收乾淨。
function cancelRecorderSession(){
  const session = activeRecorderSession;
  if (!session) return;
  activeRecorderSession = null;
  stopRecorderSession(session);
  releaseRecorderStream(session);
}
function beginVoiceStarting(){
  voiceRecognitionState = "starting";
  setVoiceRecordingLock(true);
  refreshSubmitIcon();
  showVoicePreparingTooltip();
  loadVoiceSearch().catch((e) => console.error("voice-search.js 載入失敗", e)); // 跟錄音／聆聽平行載入，不等它
}
async function startRecorderVoiceSearch(){
  beginVoiceStarting();
  // 順便預熱上傳要用的 token（同樣不等它）：token 還新就是 no-op，過期了就讓換發跟錄音重疊，不用等錄完才打 /issueToken。
  getQueryToken().catch(() => {});
  const session = { stream: null, recorder: null };
  activeRecorderSession = session;
  // 失敗統一出口：只處理還沒被取消的 session（被取消代表呼叫端已經收尾過了，不重複顯示訊息）。
  const fail = (reason, message) => {
    if (activeRecorderSession !== session) return;
    resetVoiceUI(); // 會一併放開錄音與麥克風
    reportVoiceFailure(reason, message);
  };
  // 權限視窗沒人理時 getUserMedia 會一直懸著，跟 SpeechRecognition 路徑共用同一個逾時處理（只是等待時間較寬）。
  voiceTimeoutTimer = setTimeout(handleVoiceTimeout, VOICE_RECORD_START_TIMEOUT_MS);

  let stream;
  try{
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch(e){
    const denied = e?.name === "NotAllowedError" || e?.name === "SecurityError";
    if (denied){
      // 跟 SpeechRecognition 路徑 onerror 同一套：Permissions API 已經查得到真正狀態時不自己猜。
      if (voiceMicPermission === "unknown") voiceMicPermission = "denied";
      fail("permission-denied", "請允許麥克風權限才能使用語音搜尋");
    } else {
      console.error("getUserMedia 失敗", e);
      fail("record-error", "無法使用麥克風，請再試一次");
    }
    return;
  }
  session.stream = stream; // 先掛上去：之後任何 cancel／fail 都能放開麥克風
  if (activeRecorderSession !== session){ releaseRecorderStream(session); return; } // 等權限期間已經被取消／逾時
  try{
    const mimeType = pickRecorderMimeType();
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    const chunks = [];
    session.recorder = recorder;
    recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
    recorder.onerror = (e) => { console.error("MediaRecorder 錯誤", e.error || e); fail("record-error", "錄音發生錯誤，請再試一次"); };
    recorder.onstop = () => {
      releaseRecorderStream(session);
      if (activeRecorderSession !== session) return; // 已經被取消，或錄音錯誤時 fail() 收尾過了
      activeRecorderSession = null;
      clearRecognitionSession(); // 清掉最長錄音的計時器與提示
      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/mp4" });
      runVoiceProcessing(() => transcribeVoiceBlob(blob));
    };
    recorder.start();
  } catch(e){
    console.error("MediaRecorder 啟動失敗", e);
    fail("record-error", "無法錄音，請再試一次");
    return;
  }
  // 從真的開始錄音起算最長 VOICE_RECORD_MAX_MS，到了自動結束並送去辨識（沒有靜音自動停止，使用者也可以提早再點一下）。
  clearTimeout(voiceTimeoutTimer);
  voiceTimeoutTimer = setTimeout(() => stopRecorderSession(session), VOICE_RECORD_MAX_MS);
  voiceRecognitionState = "listening";
  // 只顯示「聆聽中」、不加任何說明，提示框也縮到剛好包住文字：iOS 的實作差異
  // （錄音上傳、6 秒上限、平台 bug）不用讓使用者知道，這個網站靠圖示就看得懂怎麼操作。
  showVoiceTooltip(true);
  refreshSubmitIcon();
  trackEvent("start_voice_search", { engine: "recorder" });
}
// 上傳錄音到 Worker 的 /transcribeVoice，回傳辨識出來的文字。帶 /issueToken 的短效 token（跟 /queryClasses 同一套）。
// 失敗丟 VoiceFailure（runVoiceProcessing 會顯示訊息並送 GA）。
async function transcribeVoiceBlob(blob){
  if (blob.size < 200) return ""; // 跟 Worker 的 VOICE_MIN_BYTES 同一個意思：太小一定不是真的錄音，當成沒聽到
  const controller = new AbortController();
  activeTranscribeController = controller;
  const timer = setTimeout(() => controller.abort(), VOICE_TRANSCRIBE_TIMEOUT_MS);
  const post = (token) => fetch(`${WORKER_BASE}/transcribeVoice`, {
    method: "POST",
    headers: { "Content-Type": blob.type, "X-Query-Token": token }, // blob.type 在 onstop 建立時一定有值（至少 audio/mp4）
    body: blob,
    signal: controller.signal,
  });
  let res;
  let data = null;
  try{
    res = await post(await getQueryToken(controller.signal));
    if (res.status === 401) res = await post((await fetchFreshQueryToken(controller.signal)).token); // token 過期：換新的重試一次
    // 讀回應內容也要留在逾時（abort signal）的保護裡：回應標頭來了、body 卻一直讀不完的話，
    // 放在 finally 之後讀就沒有任何逾時，語音會一直停在「辨識中」、篩選全被鎖住，只能重新整理頁面。
    if (res.ok){
      try{ data = await res.json(); }
      catch(e){ if (e?.name === "AbortError") throw e; /* 不是 JSON：當成沒有文字，下面回空字串 */ }
    }
  } catch(e){
    if (e instanceof QueryRateLimitedError) throw new VoiceFailure("rate-limited", "操作太頻繁，請稍後再試");
    console.error("語音上傳失敗", e);
    throw new VoiceFailure("upload-failed", "網路連線異常，請再試一次");
  } finally {
    clearTimeout(timer);
    if (activeTranscribeController === controller) activeTranscribeController = null;
  }
  if (res.status === 429) throw new VoiceFailure("rate-limited", "操作太頻繁，請稍後再試");
  if (!res.ok) throw new VoiceFailure("transcribe-failed", "語音辨識失敗，請再試一次");
  return typeof data?.text === "string" ? data.text : "";
}

function startVoiceSearch(){
  if (useRecorderVoice()){
    // 兜底：任何沒被內部 try/catch 接住的例外（例如開始錄音之後才丟的）都走 resetVoiceUI()——
    // 它會連錄音與麥克風串流一起收掉（不然錄音上限的計時器被清掉、錄音卻繼續開著，iOS 橘點一直亮）。
    startRecorderVoiceSearch().catch((e) => { console.error(e); resetVoiceUI(); });
    return;
  }
  if (!isSpeechRecognitionSupported()) return;
  // 上一個 session 還沒真的被瀏覽器收尾完，這裡故意直接放棄這次點擊（同步 return，不等待），
  // 理由見 recognitionReady 宣告處的註解：等待一定要靠使用者下一次點擊重新觸發，不能在這個
  // function 裡用 await，否則會讓 recognition.start() 脫離使用者手勢的同步呼叫鏈。
  if (!recognitionReady){
    reportVoiceFailure("not-ready", "請稍候一下再試一次");
    return;
  }
  // "starting" 從點下麥克風這一刻就生效（不是等 onstart）：micEligible() 立刻變 false，
  // 按鈕與 checkbox 也立刻鎖住，雙重防止瀏覽器權限視窗還沒回應時再點一次造成同時兩個 session。
  beginVoiceStarting();
  // 每次都 new 全新物件：曾經試過共用同一個物件的實驗，驗證對「麥克風叫不醒」這個問題沒有幫助
  // （見 abortActiveRecognition() 的說明），退回最簡單的寫法。
  const recognition = new SpeechRecognitionCtor();
  recognition.lang = "zh-TW";
  recognition.continuous = false;
  recognition.interimResults = false;
  activeRecognition = recognition;
  // settled 刻意只存在這次呼叫的區域變數（閉包），不用模組層級變數共用：下一個 session 已經把這個
  // 狀態重新初始化之後，萬一上一個 session 的 onend 才姍姍來遲，不能讓它讀到／改到「新 session 的」
  // 狀態——例如誤判新 session 還沒處理過，把新 session 正在進行的聆聽打斷、重複跳一次「沒聽到聲音」。
  // detachRecognitionHandlers() 需要從 cancelVoiceSearch()／handleVoiceTimeout() 等外部函式呼叫，
  // 構不到這裡的區域變數，所以多掛一份在 recognition._markSettled（物件自己的屬性，一樣是每個
  // session 各自獨立）。
  let settled = false;
  recognition._markSettled = () => { settled = true; };
  recognitionReady = false;
  voiceTimeoutTimer = setTimeout(handleVoiceTimeout, VOICE_RECOGNITION_TIMEOUT_MS);
  // onaudiostart／onstart 是兩件不同的事：onstart 只代表「辨識引擎這個 session 啟動了」，不保證
  // 底層麥克風硬體真的開始收音；onaudiostart 才是「真的收到音訊資料」（對應手機狀態列的橘色圓點）。
  // 已知的 iOS 平台 bug：onstart 來了、畫面正常進入「聆聽中」，但 onaudiostart 遲遲不來，底層音訊
  // 硬體其實沒有真的打開——這種情況不管等多久都不會有結果，而且是「重新整理頁面才會好」的更嚴重
  // 狀態（不是「再點一次」就能解決），所以不等滿 6 秒逾時，提早判斷並給使用者更準確的提示。
  let audioStarted = false;
  recognition.onaudiostart = () => { audioStarted = true; };
  recognition.onstart = () => {
    voiceRecognitionState = "listening";
    showVoiceTooltip();
    refreshSubmitIcon();
    trackEvent("start_voice_search", {}); // 這裡才是真的確認開始聆聽；start() 呼叫失敗不算「開始聆聽」
    clearTimeout(voiceAudioStartTimer);
    voiceAudioStartTimer = setTimeout(() => {
      if (audioStarted || settled || activeRecognition !== recognition) return; // 已經真的在收音，或已經被其他路徑收尾／切背景重設，不用再管
      settled = true;
      resetVoiceUI();
      reportVoiceFailure("mic-silent", "麥克風目前無法使用，請重新整理頁面再試");
    }, AUDIO_START_CHECK_MS);
  };
  recognition.onresult = async (event) => {
    // 實驗性：拿掉原本這裡的 abortActiveRecognition()，改回最早版本（9ce8c36）的做法——
    // 收到結果後不手動 abort()/stop()，單純讓瀏覽器自己照 continuous=false 的規則自然結束
    // 這次收音。這段 abort() 當初（854a178／502c73d）是為了解決「查詢成功後麥克風指示燈
    // 一直亮著」加的，後來證實换 stop()／abort() 兩種寫法結果都一樣，真正的競態是靠
    // recognitionReady 這個同步旗標（加上後來的 400ms 冷卻緩衝）解決，跟這裡呼叫哪個
    // 方法收尾無關；手動呼叫 abort() 會不會反而干擾 iOS 自己的音訊 session 收尾時機，
    // 也還沒驗證過，這一版拿掉它、交給瀏覽器自然收尾，用來排除這個可能性。
    // 之後的「切到 processing → 比對 → 套用/送出 → 一定收尾」整段是跟 iOS 錄音路徑共用的
    // runVoiceProcessing()（第十版從這裡抽出去，行為沒變）。
    clearRecognitionSession();
    await runVoiceProcessing(() => event.results[0]?.[0]?.transcript || "");
  };
  recognition.onerror = (event) => {
    if (event.error === "aborted") return; // cancelVoiceSearch()/handleVoiceTimeout() 已經拔過處理器、收尾過了
    detachRecognitionHandlers(recognition); // 連帶標記 settled，之後才到的 onend 不會再顯示一次訊息
    const permissionIssue = event.error === "not-allowed" || event.error === "service-not-allowed";
    // Permissions API 已經查得到真正狀態時（voiceMicPermission 不是 "unknown"）不要在這裡再自己猜——
    // 使用者只是把瀏覽器原生的麥克風權限視窗按掉，真正的權限狀態通常還是 "prompt"（不是 "denied"），
    // onchange 永遠不會觸發，這裡設了就會卡住回不去；查不到 Permissions API 的瀏覽器才退回這個 fallback。
    if (permissionIssue && voiceMicPermission === "unknown") voiceMicPermission = "denied";
    resetVoiceUI();
    if (permissionIssue){
      reportVoiceFailure("permission-denied", "請允許麥克風權限才能使用語音搜尋");
    } else if (event.error === "no-speech"){
      // 一直沒人講話，瀏覽器（Android 的辨識服務會比我們的 6 秒逾時更早放棄）也是用 error 事件通知，
      // 不是只有下面 onend 的那條路：要跟那邊一樣提示「沒聽到聲音」，不能說「發生錯誤」，GA 的 reason 也才一致。
      reportVoiceFailure("no-speech", "沒聽到聲音，請再試一次");
    } else {
      reportVoiceFailure("recognition-error", "語音辨識發生錯誤，請再試一次");
    }
  };
  // onresult 已經把狀態切出 "listening" 才會進到比對/收尾（見上面），所以這裡只要還是 "listening"
  // 就代表沒收到任何結果就結束了——不用另外維護一個 voiceResultPending 旗標來記同一件事。
  // recognitionReady = true（經過 RECOGNITION_COOLDOWN_MS 緩衝，見該常數宣告處）不管哪條路徑都要
  // 呼叫到：這是唯一告訴下一次點麥克風「這個 session 真的結束、麥克風資源釋放了」的信號，漏呼叫
  // 會讓下一次點擊被永遠拒絕（一直顯示「請稍候」）。用 setTimeout 單純延後「門何時重新打開」，
  // 不影響這個 onend 本身其餘的同步收尾（訊息、UI 重置）。
  recognition.onend = () => {
    setTimeout(() => { recognitionReady = true; }, RECOGNITION_COOLDOWN_MS);
    if (settled) return; // 已經被 onresult/onerror/取消/逾時處理過，不用再顯示一次訊息
    settled = true;
    if (voiceRecognitionState === "listening"){ resetVoiceUI(); reportVoiceFailure("no-speech", "沒聽到聲音，請再試一次"); }
  };
  try{ recognition.start(); } catch(e){
    console.error(e);
    settled = true;
    recognitionReady = true; // start() 丟例外代表這個 session 根本沒真的開始，不會有 onend 來呼叫它
    resetVoiceUI();
  }
}

// voice-search.js 比對完篩選後呼叫這兩個函式（不要直接呼叫 applyFilterState）：room 若語音沒提到
// 教室類型，voice-search.js 會自己補目前勾選的值，這裡只負責套用＋存＋（送出版）直接呼叫共用的
// performSearch()（見 filterForm 的 submit 監聽器旁邊）——不透過 requestSubmit() 重新進入表單監聽器，
// 這樣 searchTriggerSource 不會被誤判，也不需要任何旗標去猜「這次重入是不是語音觸發的」。
// named：語音明確講到的單一分店／課程／老師（整區全選詞不算，見 voice-search.js 的 matchTranscript），
// 語音等於替使用者勾起來，所以各加一次常用排序次數，跟手動點選 checkbox 一樣；返回篩選頁時 showFilterView()
// 會依這些次數重排，被講到的項目就會排到前面。
function applyVoiceFilters(state, named){
  applyFilterState(state); // 內部已呼叫 updateSubmitState()
  saveAllSelections();
  updateResetButtonState();
  if (named){
    incrementClickCounts("wg_branch_clicks", named.branch);
    incrementClickCounts("wg_course_clicks", named.course);
    incrementClickCounts("wg_teacher_clicks", named.teacher);
  }
}
function submitVoiceSearch(state, named){
  applyVoiceFilters(state, named);
  performSearch("voice");
}
window.applyVoiceFilters = applyVoiceFilters;
window.submitVoiceSearch = submitVoiceSearch;

// 頁面載入時課程/老師清單抓取失敗（伺服器或資料庫異常）跳出的提示 modal。
const serviceErrorModal = document.getElementById("serviceErrorModal");
function showServiceErrorModal(){
  openModal(serviceErrorModal);
}
document.getElementById("serviceErrorOkBtn").addEventListener("click", () => serviceErrorModal.close());

// 課表通知：按灰色鈴鐺彈出的 modal，選課前 30/60/90 分鐘；還沒授權通知時多一句權限說明
// （權限被封鎖時只剩說明、不顯示選項，因為怎麼選都登記不了）。
const notifyPermissionModal = document.getElementById("notifyPermissionModal");
const notifyPermissionText = document.getElementById("notifyPermissionText");
const NOTIFY_PERMISSION_TEXT_NORMAL = "需要允許通知權限。";
const NOTIFY_PERMISSION_TEXT_BLOCKED = "通知權限已被封鎖，<br>請至裝置設定手動開啟通知權限。";
function openReminderModal(bell){
  if (typeof Notification === "undefined"){
    showPillWarning(bell, "此瀏覽器不支援推播通知");
    return;
  }
  pendingReminderBell = bell;
  const permission = Notification.permission;
  document.getElementById("remindLeadField").classList.toggle("hidden", permission === "denied");
  document.getElementById(`remindLead-${readRemindMinutes()}`).checked = true;
  notifyPermissionText.innerHTML = permission === "denied" ? NOTIFY_PERMISSION_TEXT_BLOCKED : NOTIFY_PERMISSION_TEXT_NORMAL;
  notifyPermissionText.classList.toggle("hidden", permission === "granted");
  openModal(notifyPermissionModal);
  if (permission !== "granted") trackEvent("notify_permission_prompt", {});
}
function closeNotifyPermissionModal(){
  notifyPermissionModal.close();
  pendingReminderBell = null;
}
document.getElementById("notifyPermissionCloseBtn").addEventListener("click", closeNotifyPermissionModal);
onModalCancel(notifyPermissionModal, closeNotifyPermissionModal); // Esc／返回手勢也要清掉 pendingReminderBell
document.getElementById("notifyPermissionConfirmBtn").addEventListener("click", async () => {
  const bell = pendingReminderBell;
  const remindMinutes = parseInt(document.querySelector('input[name="remindLead"]:checked').value, 10);
  notifyPermissionModal.close();
  pendingReminderBell = null;
  if (!bell) return;
  if (Notification.permission === "denied"){
    trackEvent("notify_permission_blocked_retry", {});
    return;
  }
  if (Notification.permission !== "granted"){
    const perm = await Notification.requestPermission();
    trackEvent("notify_permission_result", { result: perm });
    if (perm !== "granted") return;
  }
  writeStored(REMIND_MINUTES_KEY, String(remindMinutes));
  await registerReminderForBell(bell, remindMinutes);
});

// 依目前位置篩選分店：第一次按 1km/3km/5km、還沒授權定位時彈出的說明 modal。
const geoPermissionModal = document.getElementById("geoPermissionModal");
const geoPermissionText = document.getElementById("geoPermissionText");
const GEO_PERMISSION_TEXT_NORMAL = "依目前位置篩選分店，<br>需要允許定位權限。";
const GEO_PERMISSION_TEXT_BLOCKED = "定位權限已被封鎖，<br>請至裝置設定手動開啟定位權限。";
let pendingGeoRadiusKm = null;

function closeGeoPermissionModal(){
  geoPermissionModal.close();
  pendingGeoRadiusKm = null;
}
document.getElementById("geoPermissionCloseBtn").addEventListener("click", closeGeoPermissionModal);
onModalCancel(geoPermissionModal, closeGeoPermissionModal); // Esc／返回手勢也要清掉 pendingGeoRadiusKm
document.getElementById("geoPermissionConfirmBtn").addEventListener("click", () => {
  const radiusKm = pendingGeoRadiusKm;
  geoPermissionModal.close();
  pendingGeoRadiusKm = null;
  if (radiusKm) runGeoFilter(radiusKm);
});

async function requestGeoFilter(radiusKm){
  trackEvent("geo_filter_click", { radius_km: radiusKm });
  let state = "prompt";
  try {
    if (navigator.permissions?.query) {
      const status = await navigator.permissions.query({ name: "geolocation" });
      state = status.state;
    }
  } catch (e) { /* Permissions API 不支援，維持 "prompt" 走一般 modal 流程 */ }

  if (state === "granted") {
    runGeoFilter(radiusKm);
    return;
  }
  geoPermissionText.innerHTML = state === "denied" ? GEO_PERMISSION_TEXT_BLOCKED : GEO_PERMISSION_TEXT_NORMAL;
  pendingGeoRadiusKm = radiusKm;
  openModal(geoPermissionModal);
}

// 定位失敗與「附近沒有分店」都要讓使用者看得到，不然會分不出是壞了還是真的沒有。
// 不設 timeout 的話 getCurrentPosition 可能永遠不回呼（沒有任何畫面回饋）；規格上 timeout 不含等使用者回答權限視窗的時間。
const GEO_TIMEOUT_MS = 10000;
const GEO_ERROR_TEXT = {
  1: "未取得定位權限，請至設定開啟", // PERMISSION_DENIED
  3: "定位逾時，請稍後再試",         // TIMEOUT
};
const GEO_ERROR_TEXT_DEFAULT = "無法取得目前位置，請稍後再試"; // POSITION_UNAVAILABLE 與其他
let geoLocating = false; // 定位進行中不再接受新的請求（連點三個距離鈕不會疊出三組結果與提示）
function runGeoFilter(radiusKm){
  if (!navigator.geolocation || geoLocating) return;
  geoLocating = true;
  const anchor = document.querySelector(`.geo-filter-btn[data-radius-km="${radiusKm}"]`);
  // 提示定位用錨點的位置：等定位期間使用者若離開了篩選頁，按鈕是隱藏的、位置全是 0，提示會跑到畫面外，所以隱藏時不顯示。
  const warn = text => { if (anchor && anchor.getClientRects().length > 0) showPillWarning(anchor, text); };
  navigator.geolocation.getCurrentPosition(
    position => {
      geoLocating = false;
      const { latitude, longitude } = position.coords;
      const matchedSlugs = new Set(
        Object.entries(BRANCH_COORDS)
          .filter(([, coord]) => distanceKm(latitude, longitude, coord.lat, coord.lng) <= radiusKm)
          .map(([slug]) => slug)
      );
      document.querySelectorAll('input[name="branch"]').forEach(input => {
        if (matchedSlugs.has(input.value)){
          input.checked = true;
          expandZoneForBranchInput(input);
        }
      });
      saveSelection("branch");
      syncFilterButtons();
      trackEvent("geo_filter_apply", { radius_km: radiusKm, matched_count: matchedSlugs.size });
      if (matchedSlugs.size === 0) warn(`${radiusKm} 公里內沒有分店`);
    },
    error => {
      geoLocating = false;
      trackEvent("geo_filter_error", { radius_km: radiusKm, error_code: error.code });
      warn(GEO_ERROR_TEXT[error.code] || GEO_ERROR_TEXT_DEFAULT);
    },
    { timeout: GEO_TIMEOUT_MS }
  );
}

renderFavorites();

// 分店的縣市 -> World Gym 官方六大分區（分區展開/收合、分區全選按鈕在用）。
const ZONE_MAP = {
  "台北": "台北區", "新北": "台北區", "基隆": "台北區", "宜蘭": "台北區", "花蓮": "台北區",
  "桃園": "桃園區",
  "新竹": "新竹區", "苗栗": "新竹區",
  "台中": "台中區", "彰化": "台中區", "南投": "台中區", "雲林": "台中區",
  "台南": "台南區", "嘉義": "台南區",
  "高雄": "高屏區", "屏東": "高屏區",
};

function distanceKm(lat1, lng1, lat2, lng2){
  const R = 6371;
  const toRad = deg => deg * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.asin(Math.sqrt(a));
}

// 同頁查詢結果：按查詢後不換頁，改成隱藏篩選 pill、顯示結果，按返回再換回來。
const WEEKDAY_LABEL = { today: "今天", tomorrow: "明天", 1: "一", 2: "二", 3: "三", 4: "四", 5: "五", 6: "六", 7: "日" };

// 分店 slug → 畫面上看到的分店名稱（找不到就回 slug）。記錄查詢次數（admin 的長條圖才看得懂）、
// 篩選摘要、最愛的預設名稱都用這一個。
function branchSlugToName(slug){
  return BRANCH_NAMES.get(slug) ?? slug;
}
// 篩選標籤顯示不完時（「等 N 間」、語音原句被截斷），點一下在標籤旁邊跳出完整內容，再點一下收起。
function bindTagTooltip(tag, fullText){
  tag.classList.add("has-tooltip");
  tag.addEventListener("click", (e) => {
    e.stopPropagation();
    if (activeTooltipAnchor === tag){
      hideHoverTooltip();
    } else {
      showHoverTooltip(tag, fullText);
      activeTooltipAnchor = tag;
    }
  });
}
function renderActiveFilters(state){
  const box = document.getElementById("activeFiltersBox");
  const groups = [
    ["day", "fa-calendar-day", "天", 5],
    ["time", "fa-clock", "個時段", 3],
    ["branch", "fa-location-dot", "間", 5],
    ["room", "fa-store", "種", 2],
    ["course", "fa-face-smile", "種", 3],
    ["teacher", "fa-user", "人", 3],
  ];
  const roomLabelMap = { "團體教室": "團體", "飛輪教室": "飛輪" };
  const labelMaps = { day: WEEKDAY_LABEL, room: roomLabelMap, time: TIME_LABEL };
  box.replaceChildren();
  let any = false;
  if (resultVoiceTranscript){
    // 語音查詢：最前面多一顆灰底標籤顯示轉出來的原句（尾端的句號之類標點拿掉）。太長用「…」截斷，
    // 截斷時點一下可看全文（跟下面「等 N 間」的標籤同一個提示框）。下載圖片不要這顆（data-export-exclude）。
    const spoken = resultVoiceTranscript.text.replace(/[\s。.!！?？,，、]+$/, "");
    const tag = document.createElement("span");
    tag.className = "active-filter-tag voice-transcript-tag";
    tag.setAttribute("data-export-exclude", "");
    const iconEl = document.createElement("i");
    iconEl.className = "fa-solid fa-microphone";
    const textEl = document.createElement("span");
    textEl.className = "voice-transcript-text";
    // 聽懂的關鍵字換個顏色（.voice-hit）。範圍已合併、由小到大排序，且不含標點，裁掉尾端標點不影響位置。
    let pos = 0;
    resultVoiceTranscript.spans.forEach(([start, end]) => {
      if (start >= spoken.length) return;
      if (start > pos) textEl.appendChild(document.createTextNode(spoken.slice(pos, start)));
      const hit = document.createElement("span");
      hit.className = "voice-hit";
      hit.textContent = spoken.slice(start, Math.min(end, spoken.length));
      textEl.appendChild(hit);
      pos = Math.min(end, spoken.length);
    });
    if (pos < spoken.length) textEl.appendChild(document.createTextNode(spoken.slice(pos)));
    tag.append(iconEl, textEl);
    box.appendChild(tag);
    if (textEl.scrollWidth > textEl.clientWidth) bindTagTooltip(tag, spoken);
  }
  groups.forEach(([key, icon, unit, maxShown]) => {
    const values = state[key] || [];
    if (values.length === 0) return;
    any = true;
    const labels = key === "branch"
      ? values.map(branchSlugToName)
      : values.map(v => (labelMaps[key] && labelMaps[key][v]) || v);
    const tag = document.createElement("span");
    tag.className = "active-filter-tag";
    const iconEl = document.createElement("i");
    iconEl.className = `fa-solid ${icon}`;
    tag.appendChild(iconEl);
    if (key === "branch"){
      // 分店名稱裡，有 Google Maps 連結（index.html 分店 pill 的 data-map-url）的就顯示成可點的藍字，沒有的維持一般文字。
      values.slice(0, maxShown).forEach((slug, i) => {
        if (i > 0) tag.appendChild(document.createTextNode("、"));
        const mapUrl = BRANCH_MAP_URLS[slug];
        const label = branchSlugToName(slug);
        if (mapUrl){
          const link = document.createElement("a");
          link.className = "branch-map-link";
          link.href = mapUrl;
          link.target = "_blank";
          link.rel = "noopener";
          link.textContent = label;
          tag.appendChild(link);
        } else {
          tag.appendChild(document.createTextNode(label));
        }
      });
      if (values.length > maxShown) tag.appendChild(document.createTextNode(` 等 ${values.length} ${unit}`));
    } else {
      const displayText = labels.length > maxShown
        ? `${labels.slice(0, maxShown).join("、")} 等 ${labels.length} ${unit}`
        : labels.join("、");
      tag.appendChild(document.createTextNode(displayText));
    }
    if (labels.length > maxShown) bindTagTooltip(tag, labels.join("、"));
    box.appendChild(tag);
  });
  if (!any) box.insertAdjacentHTML("beforeend", '<span class="active-filter-tag">未設定篩選條件，顯示全部</span>');
}

// 爬蟲排程每天 03:00/17:00（台灣時間）各跑一次，30 小時等於「今天兩次都沒跑成功」才會示警。
const STALE_DATA_THRESHOLD_HOURS = 30;
function appendStaleNoticeTag(box, oldestScrapedAt){
  if (!oldestScrapedAt) return;
  const ageHours = (Date.now() - new Date(oldestScrapedAt).getTime()) / 3600000;
  if (ageHours <= STALE_DATA_THRESHOLD_HOURS) return;
  // oldestScrapedAt 格式固定為 nowTaiwanIso() 產生的 "YYYY-MM-DDTHH:mm:ss.sss+08:00"，
  // 直接切字串取值，不透過 Date 的 getMonth/getHours（那些回傳裝置當地時區，不是台灣時間）。
  const [datePart, timePart] = oldestScrapedAt.split("T");
  const [, mm, dd] = datePart.split("-");
  const [hh, min] = timePart.split(":");
  const tag = document.createElement("span");
  tag.className = "active-filter-tag";
  tag.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i>${escapeHtml(`資料更新 ${mm}/${dd} ${hh}:${min}`)}`;
  box.appendChild(tag);
}

class QueryTimeoutError extends Error {}
// 伺服器有回應但狀態碼不是 2xx（例如 500），跟「根本連不上／CORS 被擋」的網路錯誤要分開顯示。
class QueryHttpError extends Error {
  constructor(status){ super(`查詢失敗：伺服器回應 ${status}`); this.status = status; }
}
// /queryClasses 回 429（單 IP 短時間查太多次）跟回 401 token_expired（見下方 token 機制）
// 都要跟一般的 HTTP 錯誤分開處理，才知道要顯示「查太頻繁」還是自動換票重試。
class QueryRateLimitedError extends Error {}
class QueryTokenExpiredError extends Error {}
const QUERY_RETRY_AFTER_MS = 3000;
const QUERY_GIVE_UP_AFTER_MS = 6000;
// 3 秒還沒回應就多開一次同樣的請求重試，6 秒內兩次都還沒成功就放棄。
// 放棄時如果已經有明確失敗過的錯誤（HTTP 錯誤、網路／CORS 錯誤），就把那個錯誤丟出去，
// 只有「兩次嘗試都還在等、完全沒收到回應」時才算真的逾時（QueryTimeoutError），
// 這樣呼叫端才能區分「太慢」跟「連不上／伺服器錯誤」，顯示不同的提示訊息。
function withRetryTimeout(queryFactory, retryAfterMs, giveUpAfterMs){
  return new Promise((resolve, reject) => {
    let settled = false;
    let lastError = null;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(retryTimer);
      clearTimeout(giveUpTimer);
      fn(value);
    };
    const attempt = () => {
      queryFactory().then(
        v => finish(resolve, v),
        e => { lastError = e; console.error("查詢嘗試失敗", e); }
      );
    };
    attempt();
    const retryTimer = setTimeout(() => { if (!settled) attempt(); }, retryAfterMs);
    const giveUpTimer = setTimeout(() => finish(reject, lastError || new QueryTimeoutError("查詢逾時")), giveUpAfterMs);
  });
}

// /queryClasses 要帶一個短效 token 才能查（防止非瀏覽器直接爬 API，見 worker/src/index.js
// 的 issueQueryToken/verifyQueryToken），這裡快取起來，快過期或還沒拿過才重新要一張。
let cachedQueryToken = null; // { token, exp } | null
let inFlightTokenPromise = null;
async function fetchFreshQueryToken(signal){
  // 沒帶獨立 AbortSignal 時共用進行中的請求，避免頁面載入預熱與第一次查詢／錄音併發打兩次 /issueToken。
  if (!signal && inFlightTokenPromise) return inFlightTokenPromise;
  const run = (async () => {
    const res = await fetch(`${WORKER_BASE}/issueToken`, signal ? { signal } : undefined);
    // 跟 queryClassesOnce 一樣分開處理：被限流與伺服器錯誤不能顯示成「網路連線異常」。
    if (res.status === 429) throw new QueryRateLimitedError();
    if (!res.ok) throw new QueryHttpError(res.status);
    const { token } = await res.json();
    const payload = JSON.parse(atob(token.split(".")[0].replace(/-/g, "+").replace(/_/g, "/")));
    cachedQueryToken = { token, exp: payload.exp };
    return cachedQueryToken;
  })();
  if (signal) return run;
  inFlightTokenPromise = run;
  try { return await run; }
  finally { if (inFlightTokenPromise === run) inFlightTokenPromise = null; }
}
async function getQueryToken(signal){
  if (cachedQueryToken && cachedQueryToken.exp > Date.now() + 5000) return cachedQueryToken.token;
  return (await fetchFreshQueryToken(signal)).token;
}

async function queryClassesOnce(state){
  const token = await getQueryToken();
  const res = await fetch(`${WORKER_BASE}/queryClasses`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Query-Token": token },
    body: JSON.stringify(state),
  });
  if (res.status === 429) throw new QueryRateLimitedError();
  if (res.status === 401){
    const data = await res.json().catch(() => ({}));
    if (data.error === "token_expired"){
      // 馬上丟掉快取的 token：withRetryTimeout 的下一次重試（3 秒時）才會換新的，
      // 不然要等到放棄的 6 秒才由 runScheduleQuery 清掉重來（裝置時鐘比伺服器慢時，客戶端會以為 token 還沒過期）。
      cachedQueryToken = null;
      throw new QueryTokenExpiredError();
    }
    throw new QueryHttpError(res.status);
  }
  if (!res.ok) throw new QueryHttpError(res.status);
  return res.json();
}

// 查課表：前端只送目前勾選的篩選條件，D1 查詢＋所有篩選＋去重都在後端
// （worker/src/queryClasses.js）做完，這裡只拿最終要顯示的 rows 來渲染。
// token 過期的話清快取重來一次就好（只重試一次，避免萬一一直失敗就無限迴圈）；
// withRetryTimeout 本身是「時間到就再打一次」不是「錯誤發生就馬上重試」，所以 token
// 過期最壞情況要等到 giveUpAfterMs 那次才會浮上來，多花幾秒，但使用者完全不會看到失敗畫面。
async function runScheduleQuery(state, isRetry){
  try{
    return await withRetryTimeout(() => queryClassesOnce(state), QUERY_RETRY_AFTER_MS, QUERY_GIVE_UP_AFTER_MS);
  } catch(err){
    if (err instanceof QueryTokenExpiredError && !isRetry){
      cachedQueryToken = null;
      return runScheduleQuery(state, true);
    }
    throw err;
  }
  // 回傳格式：{ rows, fetchedCount, displayedCount, oldestScrapedAt }
}

// 查詢結果的記憶體快取：同一組條件在 QUERY_CACHE_TTL_MS 內重複查（查詢→返回→再查、點最愛、點老師名字…）
// 直接用上一次的結果，不再打 /queryClasses，也不會用掉每分鐘 20 次的限流額度。
// 只存在這個頁面的 JS 記憶體，不寫 localStorage：重新整理、關掉 PWA 就清空；隔了一段時間再回來
// （即使 localStorage 還原了同一組篩選，不是在來回查詢）超過存活時間，也會真的重新跟伺服器要資料。
// 課表一天只更新兩次（台灣時間 03:00/17:00），5 分鐘內重複查詢看到的資料不會比伺服器舊多少。
const QUERY_CACHE_TTL_MS = 5 * 60 * 1000; // 從「抓回來」那一刻起算，不會因為一直命中而延長
const QUERY_CACHE_MAX_ENTRIES = 20;
const queryResultCache = new Map(); // key → { at, result }；Map 依插入順序，最舊的排最前面
// key 含台灣今天的日期：跨日後「今天起 7 天」的視窗會變，不能沿用前一天的結果。
// 陣列欄位排序後再比對：查詢條件是集合，勾選順序不同不該算不同條件。
function queryCacheKey(queryState){
  const normalized = Object.fromEntries(Object.keys(queryState).sort().map((k) => [k, Array.isArray(queryState[k]) ? queryState[k].toSorted() : queryState[k]]));
  return JSON.stringify([todayIso(), normalized]);
}
async function runScheduleQueryCached(queryState){
  const key = queryCacheKey(queryState);
  const hit = queryResultCache.get(key);
  if (hit && Date.now() - hit.at < QUERY_CACHE_TTL_MS) return hit.result;
  queryResultCache.delete(key); // 過期的順便移掉（沒有就什麼都不做）
  const result = await runScheduleQuery(queryState); // 失敗（逾時、限流、伺服器錯誤）會直接丟出去，不會被存起來
  // 超過上限的結果前端不會顯示（只提示「結果太多」），不存，避免佔記憶體
  if (result.displayedCount <= RESULT_COUNT_WARN_LIMIT){
    queryResultCache.set(key, { at: Date.now(), result });
    while (queryResultCache.size > QUERY_CACHE_MAX_ENTRIES) queryResultCache.delete(queryResultCache.keys().next().value);
  }
  return result;
}

let lastResultRows = [];
let TEACHER_NAMES = [];
// 老師有上千位，但 #teacherWrap 預設收合在 160px（只看得到前 ~20 位）：初次渲染只先掛前 TEACHER_INITIAL_RENDER_LIMIT 位
// （必含已勾選／還原目標，80 顆在桌機也已遠超 160px，視覺跟全渲染一模一樣），省下 2,700+ 首屏 DOM 節點；
// 點「展開全部」分幀補齊其餘節點並同步更新 gridPillsCache；搜尋／套用最愛／點老師／語音比對時只按需補命中的項目。
const TEACHER_INITIAL_RENDER_LIMIT = 80;
const TEACHER_EXPAND_FIRST_BATCH = 160;
const TEACHER_EXPAND_FRAME_BATCH = 200;
let pendingTeacherNames = [];
let renderedTeacherSet = new Set();
let teacherChunkRaf = 0;
function cancelTeacherChunkedRender(){
  if (teacherChunkRaf){
    cancelAnimationFrame(teacherChunkRaf);
    teacherChunkRaf = 0;
  }
}
// voice-search.js 的課程/老師詞彙要等 /filterOptions 落地（成功或失敗都算，見 init() 的 finally）才能讀，
// 這個 promise 讓它知道何時可以安全讀取 courseGrid／TEACHER_NAMES，最壞情況 6 秒內一定會 resolve
// （見 QUERY_GIVE_UP_AFTER_MS）。
const { promise: filterOptionsSettledPromise, resolve: resolveFilterOptionsSettled } = Promise.withResolvers(); // 舊瀏覽器的備援在 common.js
function renderTeacherGrid(initialWanted = []){
  cancelTeacherChunkedRender();
  const checked = new Set(checkedValues("teacher"));
  const wanted = new Set([...checked, ...(Array.isArray(initialWanted) ? initialWanted : [])]);
  const sorted = sortByClickCount(TEACHER_NAMES, "wg_teacher_clicks");
  const initial = [];
  const rest = [];
  for (let i = 0; i < sorted.length; i++){
    const n = sorted[i];
    if (i < TEACHER_INITIAL_RENDER_LIMIT || wanted.has(n)) initial.push(n);
    else rest.push(n);
  }
  pendingTeacherNames = rest;
  renderedTeacherSet = new Set(initial);
  renderGrid("teacherGrid", "teacher", initial.map(n => ({ value: n, label: n, checked: checked.has(n) })));
}
function appendTeacherPills(names){
  const grid = document.getElementById("teacherGrid");
  const cachedPills = gridPillsCache.get("teacherGrid");
  const fragment = document.createDocumentFragment();
  for (const n of names){
    renderedTeacherSet.add(n);
    const pill = makePill("teacher", n, n, false);
    if (voiceRecordingLocked) pill.querySelector("input").disabled = true;
    if (cachedPills) cachedPills.push(pill);
    fragment.appendChild(pill);
  }
  grid.appendChild(fragment);
}
function ensureTeacherPillsFor(names){
  if (!pendingTeacherNames.length || !Array.isArray(names) || !names.length) return;
  const needed = new Set(names.filter(n => !renderedTeacherSet.has(n)));
  if (!needed.size) return;
  const toAdd = [];
  const remaining = [];
  for (const n of pendingTeacherNames){
    if (needed.has(n)) toAdd.push(n);
    else remaining.push(n);
  }
  if (!toAdd.length) return;
  pendingTeacherNames = remaining;
  appendTeacherPills(toAdd);
}
function ensureAllTeacherPillsChunked(wrap){
  cancelTeacherChunkedRender();
  const pump = (size) => {
    teacherChunkRaf = 0;
    if (!wrap?.classList.contains("expanded")) return;
    if (pendingTeacherNames.length){
      appendTeacherPills(pendingTeacherNames.splice(0, size));
    }
    if (pendingTeacherNames.length){
      teacherChunkRaf = requestAnimationFrame(() => pump(TEACHER_EXPAND_FRAME_BATCH));
    } else if (!COLLAPSIBLE_USES_CSS_SIZE){
      wrap.style.maxHeight = wrap.scrollHeight + "px";
    }
  };
  pump(TEACHER_EXPAND_FIRST_BATCH);
}
// 從結果頁按「返回」時只需要依最新點擊次數重新排序既有的老師 pill，不用整個砍掉重建 DOM
// （這裡曾經每次都呼叫 renderTeacherGrid() 整個重建，Cloudflare Web Analytics 抓到 #backBtn 的
// INP 卡在 250ms 左右、#mainFormSheet 也跟著有 CLS，兩個問題都是同一個重建動作造成的）。
function reorderTeacherGrid(){
  reorderPillsByClicks(document.getElementById("teacherGrid"), "wg_teacher_clicks");
}
// 返回篩選頁時，分店（各分區內）、課程、老師三組都依最新的常用次數重排：手動點選與語音勾選都會加次數，
// 被查過的項目返回後排到前面。只搬動既有節點，順序沒變就不搬。
function reorderFilterGrids(){
  reorderBranchGrids();
  reorderPillsByClicks(document.getElementById("courseGrid"), "wg_course_clicks");
  reorderTeacherGrid();
}
// 返回篩選頁時把課程／老師已展開的區塊收合：展開時 inline max-height 是當下 scrollHeight 的快照，上面重排後換行位置會變、
// 總高度可能多一列（實測老師區重排 6 次有 4 次多 37px，最後一列被切掉），快照就過期了；收合會清掉它。
// 例外：搜尋框有字時維持展開（搜尋會自動展開），只清掉過期的快照、改用 .expanded 的 CSS 3000px（過濾後的清單遠比這短）。
function collapseFilterSections(){
  document.querySelectorAll(".more-btn").forEach(btn => {
    const wrap = document.getElementById(btn.dataset.target);
    if (!wrap.classList.contains("expanded")) return;
    if (wrap.id === "teacherWrap") cancelTeacherChunkedRender();
    const search = document.querySelector(`.section-search[data-collapsible="${wrap.id}"]`);
    if (search && search.value.trim() !== "") wrap.style.maxHeight = "";
    else setSectionExpanded(wrap, btn, false);
  });
}
// 縮課日：國定假日（含補假）當天，分店改用假日課表，開課時間大多落在整點或 30 分（平常的平日是每堂隔 10 分鐘，
// 例如 08:40、09:50）。官方資料沒有任何標記，開課時間也不是可靠的條件（10/26 實測有 16 間分店、33 堂課
// 在 :10／:20／:40／:50 開始，例如長春 09:40 的瑜伽球，但整天仍是假日課表），所以只靠人工維護的日期：
// 那天所有分店的所有課都算縮課。連假裡的週六日若也縮課，要一起列進來，才會跟著標紅。
// 每次有新的補假就把日期加進來；過期的日期留著無害，不用刪。
const REDUCED_SCHEDULE_DATES = new Set([
  "2026-10-24", "2026-10-25", "2026-10-26", // 光復節連假（週六、週日、補假週一）
]);
function isReducedScheduleClass(c){
  return REDUCED_SCHEDULE_DATES.has(c.date);
}
// "0910"（或 "09:10"）→ "9點10分"、"1300" → "13點整"：給螢幕閱讀器念的時間（見 renderScheduleResults）。
function spokenTime(startTime){
  const digits = startTime.replace(":", "");
  const h = Number(digits.slice(0, -2));
  const m = Number(digits.slice(-2));
  return `${h}點${m === 0 ? "整" : m + "分"}`;
}
function renderScheduleResults(rows, onlyTeacher){
  const area = document.getElementById("resultArea");
  lastResultRows = rows;
  // 結果標題是給螢幕閱讀器的（visually-hidden）：宣告筆數，查詢成功後焦點會移到這裡（focusResultHeading）。
  document.getElementById("resultHeading").textContent = rows.length ? `查詢結果，共 ${rows.length} 筆` : "沒有符合條件的課程";
  if (rows.length === 0){
    area.removeAttribute("role"); // 空狀態的提示不是清單項目，不能掛在 role=list 底下
    area.removeAttribute("aria-label");
    area.innerHTML = '<div class="empty-hint">沒有符合條件的課程，換個篩選條件試試看。</div>';
    return;
  }
  // 每一列是一句完整的話（分店 星期 時間 課名 老師），不是欄位分明的表格，所以用清單語意（朗讀時會報「第幾項，共幾項」）。
  area.setAttribute("role", "list");
  area.setAttribute("aria-label", "課表");
  const fragment = document.createDocumentFragment();
  const pwaInstalled = isPWAInstalled();
  rows.forEach(row => {
    const { c } = row;
    const line = document.createElement("div");
    line.setAttribute("role", "listitem");
    line.className = "result-row" + (row.flagged ? " flagged" : ""); // flagged（代課）目前沒有專屬樣式，只是留作辨識用的 class
    const content = document.createElement("span");
    content.className = "result-row-content";
    if (row.flagged){
      const icon = document.createElement("i");
      icon.className = "fa-solid fa-triangle-exclamation result-flag-icon";
      content.appendChild(icon);
      content.appendChild(document.createTextNode(`${c.date.slice(5).replace("-", "/")} `));
    }
    content.appendChild(document.createTextNode(`${c.branchName} `));
    const weekdayText = `週${WEEKDAY_LABEL[c.dayOfWeek]}`;
    if (isReducedScheduleClass(c)){
      const weekday = document.createElement("span");
      weekday.className = "result-reduced-weekday"; // 縮課日的課：星期兩個字變紅
      weekday.textContent = weekdayText;
      content.appendChild(weekday);
    } else {
      content.appendChild(document.createTextNode(weekdayText));
    }
    content.appendChild(document.createTextNode(" "));
    appendTimeWithSpoken(content, c.startTime.replace(":", ""));
    content.appendChild(document.createTextNode(` ${c.className} `));
    if (c.teacherName === onlyTeacher){
      content.appendChild(document.createTextNode(c.teacherName));
    } else {
      const teacherLink = document.createElement("span");
      teacherLink.className = "teacher-link";
      teacherLink.setAttribute("role", "button");
      teacherLink.tabIndex = 0;
      teacherLink.setAttribute("aria-label", `查詢 ${c.teacherName} 的課表`);
      teacherLink.textContent = c.teacherName;
      teacherLink.dataset.teacher = c.teacherName;
      content.appendChild(teacherLink);
    }
    line.appendChild(content);
    if (pwaInstalled){
      const bell = document.createElement("i");
      const classDate = row.flagged ? c.date : "";
      const existing = findRegisteredReminder({
        branchSlug: c.branchSlug, dayOfWeek: c.dayOfWeek, startTime: c.startTime,
        className: c.className, teacherName: c.teacherName, classDate, rowDate: c.date,
      });
      bell.className = "fa-solid bell-icon" + (existing ? " fa-bell-slash armed" : " fa-bell");
      bell.setAttribute("role", "button");
      bell.tabIndex = 0;
      setBellLabel(bell, !!existing);
      bell.dataset.exportExclude = ""; // 下載圖片時排除（見 downloadImageBtn 的 ignoreElements）
      bell.dataset.branchSlug = c.branchSlug;
      bell.dataset.branchName = c.branchName;
      bell.dataset.className = c.className;
      bell.dataset.teacherName = c.teacherName;
      bell.dataset.roomName = c.roomName;
      bell.dataset.dayOfWeek = c.dayOfWeek;
      bell.dataset.startTime = c.startTime;
      bell.dataset.rowDate = c.date;
      if (classDate) bell.dataset.classDate = classDate;
      if (existing) bell.dataset.reminderId = existing.id;
      line.appendChild(bell);
      setResultRowNotifyLine(bell, existing);
    }
    fragment.appendChild(line);
  });
  area.replaceChildren(fragment);
}
// 老師名字與鈴鐺是 role=button 的 span／i：原生 <button> 會自己處理 Enter／Space，它們要自己補，直接轉成 click 走同一份處理。
function bindKeyboardClick(container, selector){
  container.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const target = e.target.closest?.(selector);
    if (!target || target !== e.target) return;
    e.preventDefault(); // Space 預設會捲動頁面
    target.click();
  });
}
bindKeyboardClick(document.getElementById("resultArea"), ".teacher-link, .bell-icon");
bindKeyboardClick(document.getElementById("reminderGrid"), ".reminder-cancel-bell");
document.getElementById("resultArea").addEventListener("click", async (e) => {
  const bell = e.target.closest(".bell-icon");
  if (bell){
    handleBellClick(bell);
    return;
  }
  const teacherLink = e.target.closest(".teacher-link");
  // 已經有一位老師的查詢在跑就忽略（不只是同一位）：連點兩位老師會同時送出兩個查詢。
  if (!teacherLink || document.querySelector("#resultArea .teacher-link.busy")) return;
  const teacherName = teacherLink.dataset.teacher;
  applyFilterState({ teacher: [teacherName] });
  trackTeacherEventOncePerSession("filter_by_teacher", teacherName);
  incrementClickCount("wg_teacher_clicks", teacherName);
  // applyFilterState 會把「所有」篩選組重設成只剩這位老師，所以每一組都要存（見 saveAllSelections）。
  saveAllSelections();
  updateResetButtonState();
  // 正常不會發生（選了老師後 hasTeacherSelected() 一定是 true），只防老師資料跟目前清單對不上的冷門情況；
  // 保留這層檢查才能在那種情況下維持原本「安靜地什麼都不做」，不會變成在隱藏的 submitBtn 上彈提示。
  if (!isSearchValid()) return;
  // 這裡不用 requestSubmit：結果頁時 filterForm 是 hidden 的，submitBtn 的 spin 圖示使用者看不到，
  // 改成讓結果頁本來就看得到的返回按鈕轉圈，查詢完換出第二層結果後再變回箭頭。改走共用的 performSearch()
  // （不要直接呼叫 runSearchAndShowResults()）：這樣連續點同一位老師也會觸發連續查詢提醒 modal，
  // 不會因為是從結果頁點進來的就繞過這層保護——跟手動按查詢鈕、套用最愛、語音共用同一套。
  teacherLink.classList.add("busy");
  const backBtnIcon = document.querySelector("#backBtn i");
  backBtnIcon.className = "fa-solid fa-spinner fa-spin";
  await performSearch("teacher_link");
  teacherLink.classList.remove("busy");
  backBtnIcon.className = "fa-solid fa-arrow-left";
});

function showResultView(){
  setHidden(["filterForm", "favoriteSheet", "quickLinksSheet"], true);
  fadeInView(document.getElementById("resultView"));
  setCopyMenuOpen(false); // 上一次離開時選單可能還開著
  updateFavoriteHeart();
  setHidden(["backBtnWrap"], false);
  window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
}
// 結果畫面出現後把焦點移到（看不見的）結果標題：螢幕閱讀器會讀出「查詢結果，共 N 筆」，鍵盤焦點也不會留在
// 剛被隱藏的篩選表單或被重繪掉的老師連結上。preventScroll：捲動由 showResultView 的 scrollTo 負責。
// 自動查詢（分享網址、分店頁）發生在載入遮罩還蓋著時，這時不搶焦點，等使用者自己操作。
function focusResultHeading(){
  if (document.getElementById("loadingOverlay")) return;
  document.getElementById("resultHeading").focus({ preventScroll: true });
}
// 把這些 id 的元素一次顯示（hidden=false）或隱藏（hidden=true），各個畫面（篩選、結果、通知）切換時用。
function setHidden(ids, hidden){
  ids.forEach(id => document.getElementById(id).classList.toggle("hidden", hidden));
}
function fadeInView(el){
  el.classList.remove("hidden");
  el.classList.add("view-fade-in");
  void el.offsetHeight; // 強制 reflow，讓 opacity:0 先套用再拿掉 class 觸發 transition
  el.classList.remove("view-fade-in");
}
// 留言：底部按鈕列的信封鈕開 #mailModal（原生 dialog）。關閉視窗不清草稿（信封鈕會多一個白點提示），送出成功或離開通知頁才清。
const mailModal = document.getElementById("mailModal");
const mailOpenBtn = document.getElementById("mailOpenBtn");
const mailInput = document.getElementById("mailContent");
const mailSendBtn = document.getElementById("mailSendBtn");
const mailSentOverlay = document.getElementById("mailSentOverlay");
const MAIL_SENT_CLOSE_MS = 1400; // 顯示「意見已送出」多久後自動關閉視窗
let mailCloseTimer = 0;
function syncMailState(){
  mailOpenBtn.classList.toggle("has-draft", !mailInput.disabled && mailInput.value.trim() !== "");
}
function resetMail(){
  clearTimeout(mailCloseTimer);
  mailInput.value = "";
  mailInput.disabled = false;
  mailSendBtn.disabled = false;
  mailSentOverlay.classList.add("hidden");
  syncMailState();
}
mailOpenBtn.addEventListener("click", () => {
  openModal(mailModal);
  mailInput.focus(); // 同一個點擊手勢內 focus，iOS 才會叫出鍵盤
});
document.getElementById("mailModalCloseBtn").addEventListener("click", () => mailModal.close());
mailModal.addEventListener("close", () => { if (mailInput.disabled) resetMail(); }); // Esc、返回手勢、× 都會走到這裡；送出成功後才關的視窗一併清掉狀態
mailInput.addEventListener("input", syncMailState);
function showMailView(){
  trackEvent("open_reminder_list", {});
  setHidden(["mainFormSheet", "favoriteSheet"], true);
  fadeInView(document.getElementById("reminderView"));
  setHidden(["searchTrendSheet", "branchStatsSheet", "courseStatsSheet", "teacherStatsSheet", "favoriteStatsSheet", "voiceStatsSheet", "quickLinksSheet", "mailBackBtnWrap"], false);
  renderReminderList();
  window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
}
function showFilterView(){
  setHidden(["resultView", "backBtnWrap", "reminderView", "searchTrendSheet", "branchStatsSheet", "courseStatsSheet", "teacherStatsSheet", "favoriteStatsSheet", "voiceStatsSheet", "quickLinksSheet", "mailBackBtnWrap"], true);
  resetMail();
  // reorderFilterGrids() 用 appendChild 重排分店／課程／老師 grid 裡寬度不一的 pill（flex-wrap），
  // 排序結果會改變換行位置、進而改變 grid 高度；一定要趁 mainFormSheet 還是 display:none
  // 時排完，翻牌後才不會又造成一次 Cloudflare Web Analytics 抓到的 #mainFormSheet CLS。
  reorderFilterGrids();
  collapseFilterSections();
  // favoriteSheet 在 DOM 順序上排在 mainFormSheet 前面，
  // 要先讓它們恢復顯示、版面高度定案，mainFormSheet 才不會在自己淡入之後又被
  // 前面冒出來的 favoriteSheet 推擠位置，造成 Cloudflare Web Analytics 抓到的
  // #mainFormSheet CLS（mainFormSheet 本身沒有淡入效果，CSS 只對 filterForm 那層
  // 做 opacity 動畫，所以這裡直接切 hidden 就好，不用呼叫 fadeInView 多強制一次 reflow）。
  setHidden(["favoriteSheet", "mainFormSheet"], false);
  fadeInView(document.getElementById("filterForm"));
  history.replaceState(null, "", location.pathname);
  // 返回鍵（和通知頁的返回鍵）剛被隱藏，焦點會掉回頁面最上面但沒人知道在哪：移到頁首標題，朗讀會從頭開始，Tab 一下就進篩選區。
  document.getElementById("pageTitle").focus({ preventScroll: true });
}
document.getElementById("notifyBtn").addEventListener("click", showMailView);
document.getElementById("mailBackBtn").addEventListener("click", showFilterView);
mailSendBtn.addEventListener("click", async () => {
  const content = mailInput.value.trim();
  if (!content){
    showPillWarning(mailSendBtn, "請先輸入內容");
    return;
  }
  mailSendBtn.disabled = true;
  try{
    const res = await postJson("/sendMessageToAuthor", { content });
    if (!res.ok){
      const err = new Error(`sendMessageToAuthor failed: ${res.status}`);
      // 全站每日留言上限（worker 的 MESSAGE_DAILY_LIMIT）用完：跟一般失敗分開說，「請稍後再試」在這裡沒用，要等到明天。
      if (res.status === 429){
        const data = await res.json().catch(() => null);
        err.dailyLimit = !!data && data.error === "message_daily_limit";
      }
      throw err;
    }
    trackEvent("send_message", {});
    if (!mailModal.open){ resetMail(); return; } // 等回應的途中視窗已關（或離開通知頁）：訊息已送出，但不要在關著的視窗留下「已送出」狀態
    mailInput.disabled = true; // 輸入框鎖住就代表這次已送出（resetMail 才會解開）
    mailSentOverlay.classList.remove("hidden");
    syncMailState();
    mailCloseTimer = setTimeout(() => mailModal.close(), MAIL_SENT_CLOSE_MS);
  } catch(e){
    console.error(e);
    showPillWarning(mailSendBtn, e && e.dailyLimit ? "今天的留言額度已滿，請明天再試" : "送出失敗，請稍後再試");
    mailSendBtn.disabled = false;
  }
});

// 抽成獨立函式，讓「使用者按送出」跟「帶網址參數自動查詢」共用同一段邏輯 —
// 後者需要在畫面切到結果視圖之前都不能露出篩選畫面，見 init() 裡的呼叫方式。
let searchRunSeq = 0; // 第幾次查詢；同時有兩個查詢在跑時，只有最後送出的那個可以動畫面（見 runSearchAndShowResults）
async function runSearchAndShowResults(state){
  const submitBtn = document.getElementById("scheduleSubmitBtn");
  const submitIcon = submitBtn.querySelector("i");
  // 從結果頁點老師名字觸發的查詢，查詢鈕在被隱藏的篩選表單裡：位置會算成 0，提示框會被定位到畫面外、使用者看不到。
  // 這時改掛在看得到的返回鍵上。
  const warnAnchor = submitBtn.closest(".hidden") ? document.getElementById("backBtn") : submitBtn;
  const triggerSource = searchTriggerSource; // 查詢進行中全域的 searchTriggerSource 可能被下一次查詢改掉，先記下這一次的
  const seq = ++searchRunSeq;
  // 這次的結果已經過時就不能碰畫面：有更新的查詢在跑（連點兩位老師、查詢中又點最愛），或使用者在等待期間離開了
  // 查詢畫面（按了「⋮」進通知頁——這時結果頁在被隱藏的 #mainFormSheet 裡，硬叫出返回鍵只會疊在通知頁上）。
  const isObsolete = () => seq !== searchRunSeq || document.getElementById("mainFormSheet").classList.contains("hidden");
  submitBtn.disabled = true;
  submitBtn.classList.add("busy");
  submitIcon.className = "fa-solid fa-spinner fa-spin";
  // state 本身保留 "today"/"tomorrow" 原始值（分享網址、篩選摘要都要看得到相對值）；
  // 送給後端查詢時才 resolve：明確星期幾送 day（1-7 數字），"今天"/"明天" 送 exactDates（實際日期）。
  const queryState = resolveQueryState(state);
  try{
    const { rows, displayedCount, oldestScrapedAt } = await runScheduleQueryCached(queryState);
    logSearchEvent(displayedCount); // 查詢確實送出過，過時的結果也照記
    if (isObsolete()) return false;
    if (displayedCount === 0){
      showPillWarning(warnAnchor, "查無符合條件的課程，請調整篩選條件");
    } else if (displayedCount > RESULT_COUNT_WARN_LIMIT){
      showPillWarning(warnAnchor, "結果太多，請調整篩選條件");
    } else {
      trackEvent("search_schedule", {
        branch_count: state.branch.length,
        has_teacher: state.teacher.length > 0,
        has_course: state.course.length > 0,
        day_count: state.day.length,
        trigger_source: triggerSource,
      });
      if (triggerSource !== "favorite"){
        logSearchEvents(state.teacher, state.course, (state.branch || []).map(branchSlugToName));
      }
      showResultView();
      history.replaceState(null, "", buildShareUrl(state));
      renderActiveFilters(state);
      appendStaleNoticeTag(document.getElementById("activeFiltersBox"), oldestScrapedAt);
      renderScheduleResults(rows, state.teacher.length === 1 ? state.teacher[0] : null);
      focusResultHeading();
      document.getElementById("ssr-schedule")?.remove(); // 前端已成功渲染可見課表，清掉保底保留的 SSR 區塊避免重複
      return true;
    }
    return false;
  } catch(err){
    console.error(err);
    if (isObsolete()) return false;
    let message;
    if (err instanceof QueryTimeoutError){
      message = "查詢逾時，請重新整理 😭";
    } else if (err instanceof QueryRateLimitedError){
      message = "查詢太頻繁了，請稍等一下再試一次";
    } else if (err instanceof QueryHttpError){
      message = "伺服器發生錯誤，請稍後再試一次 😭";
    } else {
      message = "網路連線異常，請確認網路連線後再試一次。";
    }
    showPillWarning(warnAnchor, message);
    return false;
  } finally {
    // 有更新的查詢在跑時，查詢鈕的忙碌狀態歸它管，等它結束時再恢復。
    if (seq === searchRunSeq){
      submitBtn.classList.remove("busy");
      submitBtn.disabled = false;
      updateSubmitState(); // 會透過 refreshSubmitIcon() 設回正確圖示（含麥克風條件）
    }
  }
}
// 同一個篩選條件連續手動查詢滿 5 次就跳 modal 提醒 30 分鐘去重規則，避免使用者一直查/返回白耗 D1 讀取量。
const repeatQueryModal = document.getElementById("repeatQueryModal");
function showRepeatQueryModal(){
  openModal(repeatQueryModal);
}
document.getElementById("repeatQueryOkBtn").addEventListener("click", () => repeatQueryModal.close());
const REPEAT_QUERY_MODAL_THRESHOLD = 5;
let lastManualQueryKey = null;
let sameFilterQueryStreak = 0;

// 共用邏輯（驗證、連續查詢提醒、真正送出）：手動按查詢鈕、套用最愛、語音都呼叫這個函式，
// 用明確的 triggerSource 參數，不靠 requestSubmit() 重新進入表單監聽器再用旗標或事件屬性去猜
// 這次查詢是誰觸發的——曾經試過 e.isTrusted，但實測 requestSubmit() 觸發的 submit 事件
// isTrusted 也是 true（瀏覽器原生 API 呼叫，不是純手刻的 Event），分不出來，所以用直接呼叫。
async function performSearch(triggerSource){
  if (!isSearchValid()){
    showPillWarning(document.getElementById("scheduleSubmitBtn"), "請先選擇一些分店或老師");
    return;
  }
  searchTriggerSource = triggerSource;
  resultVoiceTranscript = triggerSource === "voice" ? pendingVoiceTranscript : null;
  pendingVoiceTranscript = null;
  const state = currentFilterState();
  const filterKey = JSON.stringify(state);
  if (filterKey === lastManualQueryKey){
    sameFilterQueryStreak++;
  } else {
    lastManualQueryKey = filterKey;
    sameFilterQueryStreak = 1;
  }
  if (sameFilterQueryStreak >= REPEAT_QUERY_MODAL_THRESHOLD){
    sameFilterQueryStreak = 0;
    showRepeatQueryModal();
  }
  await runSearchAndShowResults(state);
}

document.getElementById("filterForm").addEventListener("submit", (e) => {
  e.preventDefault();
  if (voiceRecognitionState === "listening"){
    stopVoiceSearchManually();
    return;
  }
  // 語音搜尋進行中（等權限視窗 "starting"／比對與上傳辨識 "processing"）再點查詢鈕不能當成手動查詢：
  // 篩選頁此時是鎖住、空的，會跳出「請先選擇一些分店或老師」；iOS 的上傳辨識還會持續一兩秒。所有平台都一樣。
  // "listening" 已經在上面處理成「提前結束」。
  if (voiceRecognitionState !== "idle") return;
  if (micEligible()){
    startVoiceSearch();
    return;
  }
  performSearch("manual");
});
document.getElementById("backBtn").addEventListener("click", showFilterView);

// 複製文字到剪貼簿，成功/失敗都在按鈕上方顯示提示。
function copyTextWithToast(text, btn, successMessage, { iconClass, onSuccess } = {}){
  // navigator.clipboard 不存在（舊的 WebView、非安全環境）時 writeText 會「同步」丟 TypeError，接不到 .catch，
  // 使用者什麼提示都看不到；包進 try 轉成失敗的 Promise，才會走下面的失敗提示。
  // 不能改成 Promise.resolve().then(() => writeText()) 延後呼叫：iOS Safari 要求剪貼簿寫入發生在點擊的同步呼叫鏈裡。
  let write;
  try { write = navigator.clipboard.writeText(text); }
  catch(e){ write = Promise.reject(e); }
  write
    .then(() => {
      showPillWarning(btn, successMessage, iconClass);
      onSuccess?.();
    })
    .catch((err) => {
      console.error(err);
      showPillWarning(btn, "複製失敗，請手動選取");
    });
}
function formatResultBody({ c }){
  return `${c.branchName} 週${WEEKDAY_LABEL[c.dayOfWeek]} ${c.startTime} ${c.className} ${c.teacherName}`;
}
function formatResultLine(row){
  const prefix = row.flagged ? `⚠ ${row.c.date.slice(5).replace("-", "/")} ` : "";
  return prefix + formatResultBody(row);
}
// 結果頁底部右邊的複製鈕：點開往上長出「複製文字」「複製連結」「下載圖片」三顆純圖示按鈕（style.css 的 .copy-menu）。
// 點選單以外的地方、按 Esc、選了其中一個都會收起來；提示掛在主鈕上，因為選項收起後就看不到了。
const copyMenu = document.getElementById("copyMenu");
const copyMenuBtn = document.getElementById("copyMenuBtn");
function setCopyMenuOpen(open){
  if (copyMenu.classList.contains("open") === open) return;
  copyMenu.classList.toggle("open", open);
  copyMenuBtn.setAttribute("aria-expanded", String(open));
  copyMenuBtn.setAttribute("aria-label", open ? "收起" : "複製或分享");
  copyMenuBtn.querySelector("i").className = open ? "fa-solid fa-xmark" : "fa-solid fa-share-nodes";
  if (open) trackEvent("open_copy_menu", {});
}
copyMenuBtn.addEventListener("click", () => setCopyMenuOpen(!copyMenu.classList.contains("open")));
document.addEventListener("click", (e) => {
  if (!copyMenu.contains(e.target)) setCopyMenuOpen(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") setCopyMenuOpen(false);
});
document.getElementById("copyResultsBtn").addEventListener("click", () => {
  const text = lastResultRows.map(formatResultLine).join("\n");
  trackEvent("copy_results", { result_count: lastResultRows.length });
  setCopyMenuOpen(false);
  copyTextWithToast(text, copyMenuBtn, "已複製課程文字到剪貼簿");
});
document.getElementById("shareUrlBtn").addEventListener("click", () => {
  trackEvent("share_url", {});
  setCopyMenuOpen(false);
  copyTextWithToast(location.href, copyMenuBtn, "已複製網址到剪貼簿");
});
// 下載圖片：只有點了才載入 html2canvas（vendor 檔，體積不小，不跟著 script.js 一開始就載入）。
// 截圖目標是 #resultArea（只有課程列，不含標題與白卡）：底色用頁面的米色（body 背景色），四周留 15px。
// ignoreElements 排除的不是逐一列舉的元素，而是兩種通用判斷：①用 .visually-hidden（clip:rect() 技巧）藏起來的文字
// （html2canvas 不支援 clip，會露出來，例如頁尾 SEO 文字、標題裡給讀屏器看的全名），不管站上哪裡用到這個技巧都一併擋掉；
// ②標了 data-export-exclude 的元素，這是刻意不想出現在分享圖片裡的產品決策（PWA 小鈴鐺、廣告橫幅，見 index.html 與
// renderResults() 加這個屬性的地方），跟「是不是隱藏」無關。以後要再排除新東西，照這兩種分類標記就好，不用回來改這支函式。
// html2canvas 畫不出模糊的 box-shadow（.sheet 的陰影會變成一整排由淺到深的色塊，像鬼影一樣）：onclone 把截圖當下
// 那份複製 DOM 裡所有 .sheet 的陰影都拿掉再畫（不是只挑 #mainFormSheet，避免以後有別的 .sheet 剛好也沒被隱藏時重演一次），
// 真正畫面上的卡片陰影完全不受影響；同一個 onclone 也把複製 DOM 的 body min-height 設成 0——body 有 min-height:100vh，
// 撐開模擬視窗高度會連帶把 flex 子層 .page 一起撐高，留下課程不多時的大片空白。
// 圖片寬度固定成手機寬度（不管桌機還是手機下載都一樣窄，適合直接分享）：用 html2canvas 的 windowWidth 讓它在內部的
// 複製視窗裡用這個寬度重新排版（會套用 style.css 的 @media (max-width:480px) 手機版樣式），不是單純裁切／縮放桌機版的
// 排版，而且只影響截圖當下那份複製視窗，不會讓使用者畫面跟著變窄。scale 鎖 2：圖片只會用這個固定寬度分享，不需要吃滿
// 手機或 Retina 螢幕的 devicePixelRatio（常見到 2～3），不然像素數會暴增好幾倍、拖慢產圖與編碼。
// 截圖期間用 pointer-events:none 鎖住 .page 本身（不是只鎖 downloadImageBtn／backBtn 兩顆按鈕）：結果列表裡的
// 老師名字、PWA 小鈴鐺都是可以點的，點了會改動 .page 的內容，一樣可能截到跟使用者點擊當下不一樣的畫面。
// iOS（含 iPadOS）的 <a download> 不會真的觸發存檔，所以 isIOS() 為真時改開 #downloadImagePreviewModal
// 顯示圖片，請使用者自己長按儲存；其他瀏覽器維持原本 <a download> 的做法。
const DOWNLOAD_IMAGE_PADDING = 15; // 圖片裡課程列四周的留白（px）
const DOWNLOAD_IMAGE_WIDTH = 420; // 略窄於 style.css 的 @media (max-width:480px) 斷點，確保觸發手機版樣式
// 與 fa-triangle-exclamation 同形的內嵌 SVG（Font Awesome Free 6，CC BY 4.0）。html2canvas 把 SVG 轉成圖片再畫，
// 圖片裡讀不到外面的 currentColor 與 em，所以顏色與尺寸要由呼叫端用實際算出來的值（px、色碼）明確帶入。
// 間距要用 margin、而且不能帶 .result-flag-icon（它有 padding-right）：padding 會被算進圖片框、把三角形擠扁。
function flagIconSvg(color, sizePx, paddingRight){
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${sizePx}" height="${sizePx}" style="vertical-align:-0.125em;margin-right:${paddingRight}"><path fill="${color}" d="M256 32c14.2 0 27.3 7.5 34.5 19.8l216 368c7.3 12.4 7.5 27.7 .3 40.1S486.4 480 472 480H40c-14.4 0-27.7-7.7-34.8-20.1s-7-27.8 .3-40.1l216-368C228.7 39.5 241.8 32 256 32zm0 128c-13.3 0-24 10.7-24 24V296c0 13.3 10.7 24 24 24s24-10.7 24-24V184c0-13.3-10.7-24-24-24zm32 224a32 32 0 1 0 -64 0 32 32 0 1 0 64 0z"/></svg>`;
}
// 共用的 vendor script 延遲載入：checkLoaded 判斷是否已經有全域變數代表載入完成；回傳的函式記住載入中的
// promise，重複呼叫不會重複注入 <script>。失敗要清掉快取的 promise（不清掉的話失敗一次就永久卡死，要重新
// 整理頁面才會好），也要把失敗的 <script> 節點從 DOM 移除，不留下孤兒節點。
function createVendorScriptLoader(src, checkLoaded, onReady){
  let promise = null;
  return function load(){
    if (checkLoaded()) return Promise.resolve();
    if (!promise){
      promise = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = src;
        script.onload = () => {
          // <script> 的 load 事件在腳本中途拋出例外時一樣會觸發（只有真的網路載入失敗才會走 onerror），
          // 所以 onload 不能直接當成「載入成功」：一定要連 checkLoaded() 也通過才算數，不然腳本如果
          // 在跑到設定好 checkLoaded() 要看的那個全域變數之前就出錯，這個 promise 會被誤判成功、
          // 永久快取住，之後永遠不會再重試載入。
          if (!checkLoaded()){
            script.remove();
            promise = null;
            reject(new Error(`${src} 載入後未通過 checkLoaded`));
            return;
          }
          onReady?.();
          resolve();
        };
        script.onerror = () => {
          script.remove();
          promise = null;
          reject(new Error(`${src} 載入失敗`));
        };
        document.body.appendChild(script);
      });
    }
    return promise;
  };
}
const loadHtml2Canvas = createVendorScriptLoader("vendor/html2canvas.min.js?v=1", () => !!window.html2canvas);
// iOS Safari（含 iPadOS）的 <a download> 不會真的觸發「儲存檔案」，點了只會開啟圖片或完全沒反應；
// 這類瀏覽器改成開一個預覽視窗顯示圖片，請使用者自己長按儲存到相簿，這是 iOS 公認的繞過做法。
// （isIOS() 定義在檔案上方「語音搜尋」區塊的開頭：語音雙軌也用同一個判斷。）
const downloadImagePreviewModal = document.getElementById("downloadImagePreviewModal");
const downloadImagePreviewImg = document.getElementById("downloadImagePreviewImg");
let downloadImagePreviewUrl = null; // 預覽視窗目前顯示的 blob URL，關閉時才 revoke（使用者長按儲存可能要花一點時間，不能跟一般下載一樣 1 秒後就收回）
function closeDownloadImagePreview(){
  downloadImagePreviewModal.close();
  if (downloadImagePreviewUrl){ URL.revokeObjectURL(downloadImagePreviewUrl); downloadImagePreviewUrl = null; }
}
document.getElementById("downloadImagePreviewCloseBtn").addEventListener("click", closeDownloadImagePreview);
onModalCancel(downloadImagePreviewModal, closeDownloadImagePreview); // Esc／返回手勢也要 revoke blob URL
// 下載圖片每個階段都加逾時：任何一步卡住（iPhone 上曾經一直轉）就丟出帶階段名稱的錯誤，不會永遠轉圈圈；
// 階段名稱會顯示在失敗提示裡，使用者回報時才知道是卡在哪一步。
function withTimeout(promise, ms, stage){
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`${stage} 逾時`), { stage })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
const downloadImageBtn = document.getElementById("downloadImageBtn");
const downloadImageBackBtn = document.getElementById("backBtn");
downloadImageBtn.addEventListener("click", async () => {
  trackEvent("download_image", { result_count: lastResultRows.length });
  const icon = downloadImageBtn.querySelector("i");
  const pageEl = document.querySelector(".page");
  downloadImageBtn.disabled = true;
  downloadImageBackBtn.disabled = true; // 載入/截圖期間鎖住返回鈕，避免中途切回篩選頁、截到錯誤的畫面
  pageEl.style.pointerEvents = "none"; // 同時鎖住結果列表裡可以點的東西（老師名字、小鈴鐺），避免點了改動內容、截到跟點擊當下不一樣的畫面
  icon.className = "fa-solid fa-spinner fa-spin";
  await new Promise((r) => setTimeout(r, 0)); // 讓瀏覽器先畫出轉圈圈：html2canvas 跑在主執行緒，直接接著做可能完全沒機會重繪
  try {
    await withTimeout(loadHtml2Canvas(), 10000, "載入");
    // 確保頁面字型（Nunito）已經就緒，避免截圖當下才觸發字型載入拖慢速度；只等 2 秒，等不到就直接截（不當成失敗）
    await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2000))]);
    // iOS Safari 已知的 html2canvas 問題：複製文件之後它會等「文件裡每一張圖」載入完成（沒有逾時），而 loading="lazy"
    // 又藏在隱藏區塊裡的圖（這裡是通知頁的 QR code）在 Safari 永遠不會載入，截圖就永遠卡住。html2canvas 在 WebKit 上是
    // 先等圖片、之後才呼叫 onclone，所以不能在 onclone 裡改複製出來的 DOM，要在截圖前先把真實頁面上的圖改成 eager
    // 並等它載入（QR code 很小，改成 eager 的流量可以忽略）。
    const lazyImgs = [...document.querySelectorAll('img[loading="lazy"]')];
    lazyImgs.forEach((img) => { img.loading = "eager"; });
    await Promise.race([
      Promise.all(lazyImgs.map((img) => img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))),
      new Promise((r) => setTimeout(r, 3000)),
    ]);
    // 只截課程列（#resultArea）：不含標題、色條、篩選標籤與白卡；底色用 body 目前的背景色（淺色是米色 --bg、
    // 深色是對應的深色），課程列四周的留白由 onclone 給複製出來的 #resultArea 加 padding（見下）。
    const bodyStyle = getComputedStyle(document.body);
    const canvas = await withTimeout(window.html2canvas(document.getElementById("resultArea"), {
      backgroundColor: bodyStyle.backgroundColor,
      scale: Math.min(window.devicePixelRatio || 1, 2),
      imageTimeout: 3000, // 預設 15 秒，截圖內容裡沒有真的圖片要等，萬一卡住也不要讓使用者等那麼久
      ignoreElements: (el) => el.classList?.contains("visually-hidden") || el.hasAttribute?.("data-export-exclude"),
      onclone: (clonedDoc) => {
        // 課程列四周留白：加在複製出來的 #resultArea 上（border-box，圖片寬度不變、課程列各縮 DOWNLOAD_IMAGE_PADDING），
        // 這樣圖片邊緣不會緊貼著課程列；真正畫面上的結果區完全不受影響。
        const area = clonedDoc.getElementById("resultArea");
        area.style.boxSizing = "border-box";
        area.style.padding = `${DOWNLOAD_IMAGE_PADDING}px`;
        clonedDoc.querySelectorAll(".sheet").forEach((el) => { el.style.boxShadow = "none"; });
        clonedDoc.body.style.minHeight = "0";
        // 老師名字平常是可以點的連結、用橘色提示；下載圖片不需要「可以點」的視覺提示，改成跟其他文字一樣的顏色（--ink，跟著目前主題）。
        clonedDoc.querySelectorAll(".teacher-link").forEach((el) => { el.style.color = bodyStyle.color; });
        // 代課列的警示圖示是 Font Awesome 字型：html2canvas 在另開的複製視窗裡畫，那邊的字型偶爾還沒就緒（桌機 Chrome
        // 會變成黃色方框，iOS 沒事），所以截圖時換成內嵌 SVG，不依賴字型載入。
        const flagIcon = document.querySelector("#resultArea .result-flag-icon");
        if (flagIcon){
          const flagStyle = getComputedStyle(flagIcon);
          const svg = flagIconSvg(flagStyle.color, parseFloat(flagStyle.fontSize) || 16, flagStyle.paddingRight);
          clonedDoc.querySelectorAll(".result-flag-icon").forEach((el) => { el.outerHTML = svg; });
        }
      },
      windowWidth: DOWNLOAD_IMAGE_WIDTH,
    }), 20000, "截圖");
    await withTimeout(new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (!blob){ reject(Object.assign(new Error("toBlob failed"), { stage: "轉檔" })); return; }
        const url = URL.createObjectURL(blob);
        if (isIOS()){
          downloadImagePreviewUrl = url;
          downloadImagePreviewImg.src = url;
          openModal(downloadImagePreviewModal);
        } else {
          const link = document.createElement("a");
          link.href = url;
          link.download = `WG課表_${todayIso()}.png`;
          document.body.appendChild(link); // 有些瀏覽器對沒掛進文件的 <a> 觸發 click() 不保證會下載
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        resolve();
      }, "image/png");
    }), 10000, "轉檔");
  } catch (err){
    console.error("下載圖片失敗", err);
    showPillWarning(copyMenuBtn, `圖片產生失敗${err.stage ? `（${err.stage}）` : ""}，請稍後再試`);
  } finally {
    downloadImageBtn.disabled = false;
    downloadImageBackBtn.disabled = false;
    pageEl.style.pointerEvents = "";
    icon.className = "fa-solid fa-image";
    setCopyMenuOpen(false);
  }
});

// 彩蛋：聖誕節（下雪與其他聖誕彩蛋共用同一段日期 XMAS_*）：
//   【下雪】vendor/pure-snow.js／.css（改過的 pure-snow，見檔頭說明），只在期間內才動態載入，平常不下載；
//      數量由 #snow 的 data-count 決定（桌機 SNOW_COUNT_DESKTOP、手機 SNOW_COUNT_MOBILE）；開了「減少動態效果」就不下。
//   a. 分頁標題的 💪 換成 🎄（只留一個 emoji）。 b. 標題「課表查詢」改紅綠斜紋（<html> 加 xmas，style.css 的 html.xmas）。
//   c. 查詢鈕的放大鏡換成樹（fa-tree）。 d. 最愛選色視窗第一格放「紅綠斜紋」限時色票、最後一格的青色藏起來（html.xmas 切換，見 docs/easter-eggs.md）。
// 期間 2026-12-21 ~ 12-26，結束日是「不含當天」：12/26 當天還有、12/27 零點起不再出現。
// 網址加 ?xmas=1 可以在期間外預覽全部（含下雪），加 ?snow=1 只預覽下雪（本機測試用）。
// 過期之後這整段（含 vendor/pure-snow.*、html.xmas、聖誕色票的切換規則）可以刪；已存成紅綠斜紋的最愛照樣顯示（晶片樣式是永久的）。
const XMAS_START_DATE = "2026-12-21";
const XMAS_END_DATE = "2026-12-27";
const SNOW_COUNT_DESKTOP = 60;
const SNOW_COUNT_MOBILE = 30;
const xmasParams = new URLSearchParams(location.search);
const xmasActive = xmasParams.get("xmas") === "1"
  || (todayIso() >= XMAS_START_DATE && todayIso() < XMAS_END_DATE);
const snowActive = xmasActive || xmasParams.get("snow") === "1"; // 下雪的期間跟聖誕彩蛋一樣，所以跟著 xmasActive
if (xmasActive){
  refreshSubmitIcon(); // 單一決定點在 computeSubmitIconClass()，這裡不另外手動設 className
  document.documentElement.classList.add("xmas"); // 標題漸層與聖誕色票（style.css）；載入遮罩還蓋著，看不到換樣子的瞬間
  document.title = "🎄 " + document.title.replace(/^💪\s*/, ""); // 分店頁的標題沒有 💪，一樣在前面補 🎄
}
function startSnow(){
  if (!snowActive || prefersReducedMotion()) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "vendor/pure-snow.css?v=2";
  document.head.appendChild(link);
  const snow = document.createElement("div");
  snow.id = "snow";
  snow.setAttribute("aria-hidden", "true");
  snow.dataset.count = String(window.innerWidth < 600 ? SNOW_COUNT_MOBILE : SNOW_COUNT_DESKTOP);
  document.body.appendChild(snow);
  const script = document.createElement("script");
  script.src = "vendor/pure-snow.js?v=2";
  script.onload = () => window.createSnow();
  document.head.appendChild(script);
}

// 彩蛋：跨年煙火：2026-12-31 00:00 ~ 2027-01-01 02:00（台灣時間，結束時間「不含」那一分鐘）。
// 流程（init() 收載入遮罩前後）：載入畫面（四塊色塊）還蓋著時，淺色模式的使用者先由白漸變成黑（暫時的深色，不寫 wg_theme）→
// 收遮罩 → 放一輪煙火（全螢幕透明 canvas、點擊穿透）→ 放完由黑漸變回白 → 彩蛋結束，不會一直放。深色模式的使用者不換色、直接放。
// 煙火程式在 newyear-fireworks.js，只在期間內才動態載入，平常不下載；開了「減少動態效果」就整個不做（連換色也不換）。
// 只在載入時放一次，頁面一直開著不會重播；網址加 ?newyear=1 可以在期間外預覽（本機測試用）。
// 過期之後這段、newyear-fireworks.js、_headers 裡的快取規則與 common.js 的 taipeiNowStamp() 可以整段刪
// （style.css 的 --theme-fade 變數預設 .3s，留著不影響平常的主題切換）。
const NEWYEAR_START = "2026-12-31 00:00";
const NEWYEAR_END = "2027-01-01 02:00";
const NEWYEAR_FADE_MS = 1200; // 白↔黑漸變的秒數
// 煙火程式最多等這麼久：這一步發生在載入遮罩還蓋著的時候（init() 收遮罩之前），沒有上限的話，跨年夜網路擁塞、
// newyear-fireworks.js 卡住，整個網站就一直停在載入畫面；只是裝飾，等不到就放棄、照常收遮罩。
const NEWYEAR_LOAD_TIMEOUT_MS = 3000;
const newYearActive = xmasParams.get("newyear") === "1"
  || (taipeiNowStamp() >= NEWYEAR_START && taipeiNowStamp() < NEWYEAR_END);
const loadNewYearFireworks = createVendorScriptLoader("newyear-fireworks.js?v=7", () => !!window.WGFireworks);
let newYearTempDark = false; // 目前的深色是不是我們暫時切的
// 淺色↔深色漸變：沿用主題切換的 theme-switching（style.css），只是把淡入淡出的秒數用 --theme-fade 拉長；
// 全站顏色（含還蓋著的載入遮罩底色與那四塊色塊）一起變，所以看起來是整個畫面由白變黑。
function newYearFadeTheme(toDark){
  return new Promise((resolve) => {
    const root = document.documentElement;
    root.style.setProperty("--theme-fade", `${NEWYEAR_FADE_MS}ms`);
    root.classList.add("theme-switching");
    if (toDark) root.setAttribute("data-theme", "dark");
    else root.removeAttribute("data-theme");
    renderThemeToggle();
    retintCharts();
    setTimeout(() => {
      root.classList.remove("theme-switching");
      root.style.removeProperty("--theme-fade");
      resolve();
    }, NEWYEAR_FADE_MS + 100);
  });
}
// 載入遮罩還蓋著時呼叫（收遮罩之前）：先載好煙火程式、需要的話把淺色漸變成深色；回傳 true 代表遮罩收掉後可以放煙火。
// 程式載入失敗就什麼都不動（不換色、不放）。
async function newYearPrepare(){
  if (!newYearActive || prefersReducedMotion()) return false;
  try {
    await withTimeout(loadNewYearFireworks(), NEWYEAR_LOAD_TIMEOUT_MS, "載入煙火");
    if (!isDarkTheme()){
      await newYearFadeTheme(true);
      newYearTempDark = true;
    }
    return true;
  } catch(e){
    console.error("彩蛋啟動失敗", e);
    return false;
  }
}
function startNewYearFireworks(){
  window.WGFireworks.start({
    small: window.innerWidth < 600,
    onDone: () => {
      // 只換回「我們自己暫時切的深色」；放煙火期間使用者手動切過主題（wg_theme 已是 dark、或已經切回淺色）就不動。
      if (newYearTempDark && isDarkTheme() && readStored(THEME_STORAGE_KEY) !== "dark") newYearFadeTheme(false);
      newYearTempDark = false;
    },
  });
}

// /filterOptions 本機快取（SWR）：課表一天只更新兩次，回訪者直接從 localStorage 同步畫完並收遮罩（0ms 等網路），
// 背景仍會打一次 /filterOptions（重用 preload 與 5 分鐘邊緣快取）並把新版寫回快取給下次開頁用，當次不動 DOM（零畫面跳動）。
// 若網址分享參數帶了快取裡沒有的新課程／老師，則退回等即時請求，避免漏勾。
const FILTER_OPTIONS_CACHE_KEY = "wg_cache_filter_options";
const FILTER_OPTIONS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
function readCachedFilterOptions(){
  const cached = readStoredJson(FILTER_OPTIONS_CACHE_KEY, null);
  if (!cached || typeof cached.at !== "number") return null;
  if (Date.now() - cached.at >= FILTER_OPTIONS_CACHE_TTL_MS) return null;
  if (!Array.isArray(cached.classNames) || !Array.isArray(cached.teacherNames)) return null;
  if (cached.classNames.length === 0 && cached.teacherNames.length === 0) return null;
  return { classNames: cached.classNames, teacherNames: cached.teacherNames };
}
function saveCachedFilterOptions(data){
  if (!Array.isArray(data?.classNames) || !Array.isArray(data?.teacherNames)) return;
  if (data.classNames.length === 0 && data.teacherNames.length === 0) return;
  writeStoredJson(FILTER_OPTIONS_CACHE_KEY, { at: Date.now(), classNames: data.classNames, teacherNames: data.teacherNames });
}
function cacheCoversUrlFilterOptions(cached, urlState){
  if (!urlState) return true;
  if (urlState.course && urlState.course.some((c) => !cached.classNames.includes(c))) return false;
  if (urlState.teacher && urlState.teacher.some((t) => !cached.teacherNames.includes(t))) return false;
  return true;
}

async function init(){
  // 已登記的通知（已裝 PWA 且已授權通知才會真的打 API）只有「畫查詢結果的鈴鐺」要用，不必擋在最前面：
  // 這裡先讓它在背景跑，跟 /filterOptions、token 預熱同時進行，到要查詢結果、收掉載入遮罩之前才等它（見 finally）。
  // 它內部自己 try/catch，不會 reject。
  const preloadRemindersPromise = preloadRegisteredReminders();
  preloadRemindersPromise.then(syncResultBellsToRegistered); // 晚到（超過下面的等待上限）時，補上已畫出來的鈴鐺狀態；先到的話沒有鈴鐺可補，什麼都不做
  const urlState = getUrlFilterState();
  // 星期/時段/教室類型的選項是固定的，已經寫死在 index.html（同分店清單那次的做法），
  // 不用再用 JS 重新產生 pill，避免頁面剛載入、JS 還沒跑完時 fieldset 是空的造成 CLS。
  restoreFilterGroups(urlState, ["day", "time"]);

  if (urlState) applyStateToInputs(urlState, ["room"]);
  else if (readStored(selectionKey("room"))) applySavedSelection("room");
  else {
    const defaultRoomInput = document.querySelector('input[name="room"][value="團體教室"]');
    if (defaultRoomInput) defaultRoomInput.checked = true;
  }
  // 分店資料已經寫死在 index.html，只剩 /filterOptions 需要資料：
  // 回訪命中本機快取就直接同步渲染，背景靜默刷新給下次開頁；首次造訪（或網址含新項目）才在遮罩內等即時回應。
  // fetchJson 會檢查 HTTP 狀態：被限流（429）或伺服器錯誤時，回應本身也是 JSON（{"error":...}），
  // 直接 r.json() 會被當成成功，課程與老師清單就變成空的、沒有任何錯誤提示。
  // 回訪背景刷新不帶 cache:"no-cache"，才能重用 <link rel="preload" as="fetch" href="/api/filterOptions" crossorigin>
  // 回應（避免雙重下載與 unused preload 警告）；邊緣與瀏覽器快取最久僅 5 分鐘，對一天更新兩次的課表已足夠新鮮。
  const cachedFilterOptions = readCachedFilterOptions();
  const useCachedFilterOptions = !!cachedFilterOptions && cacheCoversUrlFilterOptions(cachedFilterOptions, urlState);
  const filterOptionsPromise = useCachedFilterOptions
    ? fetchJson(`${WORKER_BASE}/filterOptions`).then(saveCachedFilterOptions).catch(() => {})
    : withRetryTimeout(() => fetchJson(`${WORKER_BASE}/filterOptions`), QUERY_RETRY_AFTER_MS, QUERY_GIVE_UP_AFTER_MS);
  // 頁面載入就先預熱一張查詢用的 token，大部分情況使用者按查詢時早就備好了，不用多等。
  fetchFreshQueryToken().catch(e => console.error("issueToken 預熱失敗", e));

  try{
    initBranchGrid();
    if (urlState && urlState.branch) urlState.branch = urlState.branch.map(v => BRANCH_URL_DECODE[v] || v);
    restoreFilterGroups(urlState, ["branch"]);
    updateSubmitState();
  } catch(e){
    console.error(e);
    document.getElementById("branchGrid").innerHTML = '<div class="empty-hint">分店清單讀取失敗，請重新整理頁面再試一次。</div>';
  }
  try{
    const filterData = useCachedFilterOptions ? cachedFilterOptions : await filterOptionsPromise;
    if (!useCachedFilterOptions) saveCachedFilterOptions(filterData);
    TEACHER_NAMES = filterData.teacherNames || [];
    renderGrid("courseGrid", "course", sortByClickCount(filterData.classNames || [], "wg_course_clicks").map(n => ({ value: n, label: n })));
    const initialWantedTeachers = (urlState ? urlState.teacher : readStoredJson(selectionKey("teacher"), null)?.teacher) || [];
    renderTeacherGrid(initialWantedTeachers);
    restoreFilterGroups(urlState, ["course", "teacher"]);
    updateSubmitState();
  } catch(e){
    console.error(e);
    document.getElementById("courseGrid").innerHTML = '<div class="empty-hint">課程清單讀取失敗，請重新整理頁面再試一次。</div>';
    document.getElementById("teacherGrid").innerHTML = '<div class="empty-hint">老師清單讀取失敗，請重新整理頁面再試一次。</div>';
    showServiceErrorModal();
  } finally {
    updateResetButtonState();
    resolveFilterOptionsSettled(); // 語音搜尋模組判斷課程/老師清單是否已經確定就緒（成功或失敗都算）用
    // 帶網址參數進來時，遮罩要一路蓋到查詢結果準備好才收掉，
    // 不然中間會先露出篩選畫面再跳到結果畫面（分享網址的使用情境最容易看到這個閃爍）。
    // 一般首頁進來停在篩選畫面，沒有結果列鈴鐺，不需把載入遮罩卡在等 Service Worker 與 /myReminders
    // （晚到時上面掛的 .then(syncResultBellsToRegistered) 仍會補上）；只有帶分享網址自動查詢時才先等它（上限 QUERY_GIVE_UP_AFTER_MS）。
    // 網址只帶星期/時段/課程、沒帶分店或老師的話，isSearchValid() 會是 false，
    // 停在篩選畫面讓使用者自己選分店或老師，不會自動送出查詢。
    let autoSearchRendered = false;
    if (urlState && isSearchValid()){
      await Promise.race([preloadRemindersPromise, new Promise((resolve) => setTimeout(resolve, QUERY_GIVE_UP_AFTER_MS))]);
      searchTriggerSource = "shared_url";
      autoSearchRendered = await runSearchAndShowResults(currentFilterState());
    }
    // 首次造訪無廣告快取時，在收遮罩前最多等 ADS_COLD_WAIT_MS（150ms）：
    // 命中邊緣快取通常 <50ms 就能在遮罩下畫完（零 CLS）；逾時就關掉當次渲染視窗，只存快取給下次開頁，絕不中途插入頂部。
    if (adsColdFetchPromise){
      await Promise.race([adsColdFetchPromise, new Promise((resolve) => setTimeout(resolve, ADS_COLD_WAIT_MS))]);
      adsColdWindowClosed = true;
    }
    // 跨年煙火：遮罩還蓋著時先（淺色模式）由白漸變成黑，變完才收遮罩（一般日子這行是立刻 false）。
    const newYearReady = await newYearPrepare();
    const overlay = document.getElementById("loadingOverlay");
    if (overlay){
      // 分店頁自動查詢若因 429／逾時失敗，把伺服器端注入的 #ssr-schedule（仍帶 .visually-hidden，不影響視覺）
      // 移出遮罩保留在頁面中，避免收遮罩時把課表整塊刪光變空頁。
      if (!autoSearchRendered){
        const ssrSchedule = overlay.querySelector("#ssr-schedule");
        if (ssrSchedule) document.querySelector(".page")?.appendChild(ssrSchedule);
      }
      overlay.classList.add("fade-out");
      setTimeout(() => overlay.remove(), cssDurationMs("--dur-base", 200)); // 等 #loadingOverlay.fade-out 的淡出跑完
    }
    try { startSnow(); } catch(e){ console.error("彩蛋啟動失敗", e); } // 只是裝飾，出錯就算了
    if (newYearReady){
      try { startNewYearFireworks(); } catch(e){ console.error("彩蛋啟動失敗", e); }
    }
  }
}
init();

// 分頁從背景切回前景時，如果查詢 token 快過期或已經過期，就先在背景換一張新的，
// 降低使用者真的按下查詢時撞到 token 過期、需要多等一次重試的機率（不是正確性必要條件，
// 真的沒趕上換新的話 runScheduleQuery 裡的過期重試機制還是會處理，只是會慢一點）。
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (!cachedQueryToken || cachedQueryToken.exp <= Date.now() + 60000){
    fetchFreshQueryToken().catch(e => console.error("visibilitychange token 刷新失敗", e));
  }
});

// 首頁的公開排行報表（分店查詢排行、課程查詢排行）：資料來自不需管理密鑰的公開端點，
// Chart.js 體積不小，等區塊真的進入畫面才動態載入，避免拖慢首屏。
const loadChartJs = createVendorScriptLoader(
  "vendor/chart.umd.min.js?v=1",
  () => !!window.Chart,
  () => { window.Chart.defaults.font.family = '"Nunito",sans-serif'; } // Chart.js 預設用 Helvetica/Arial，不會吃頁面的 CSS 字型，這裡統一成全站字型（同 style.css 的 --font-ui）
);

// 區塊（距離畫面 200px 以內）第一次進入畫面才呼叫 load，之後不再觀察——Chart.js 與統計資料等真的要看到才載入。
function loadWhenVisible(el, load){
  const observer = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)){
      observer.disconnect();
      load();
    }
  }, { rootMargin: "200px" });
  observer.observe(el);
}

function setupPublicRankingStats({ wrapId, yearSelectId, monthSelectId, endpoint, itemsKey, barColor, ariaLabel, maxItems }){
  const wrapEl = document.getElementById(wrapId);
  const yearSelect = document.getElementById(yearSelectId);
  const monthSelect = document.getElementById(monthSelectId);
  if (!wrapEl || !yearSelect || !monthSelect) return;
  enhanceCustomSelect(yearSelect);
  enhanceCustomSelect(monthSelect);

  const ROW_H = 28, MIN_H = 60;
  let chartInstance = null;

  function renderChart(items){
    if (chartInstance){ chartInstance.destroy(); chartInstance = null; }
    if (!items.length){
      wrapEl.style.height = "";
      wrapEl.textContent = "這個月沒有查詢紀錄";
      return;
    }
    wrapEl.style.height = `${Math.max(MIN_H, items.length * ROW_H)}px`;
    wrapEl.innerHTML = "<canvas></canvas>";
    const canvas = wrapEl.querySelector("canvas");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", ariaLabel);
    chartInstance = new Chart(canvas, {
      type: "bar",
      data: {
        labels: items.map((t) => t.name),
        datasets: [{ data: items.map((t) => t.count), backgroundColor: barColor, borderRadius: 4, barThickness: ROW_H * 0.55 }],
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 1600 },
        plugins: {
          legend: { display: false },
          tooltip: { ...CHART_TOOLTIP_STYLE },
        },
        scales: {
          x: { beginAtZero: true, grid: { color: () => chartTheme().line }, ticks: { color: () => chartTheme().sub, font: { size: 10 }, precision: 0 } },
          y: { grid: { display: false }, ticks: { color: () => chartTheme().ink, font: { size: 12, weight: "600" } } },
        },
      },
    });
  }

  function populateMonthOptions(selected){
    const options = Array.from({ length: 12 }, (_, i) => {
      return { value: pad2(i + 1), html: `${i + 1} 月` };
    });
    monthSelect.setOptions(options, selected);
  }

  let loadSeq = 0; // 快速切換年／月時，較早送出的請求可能較晚回來，只有最後一次的回應可以畫圖
  async function load(){
    const seq = ++loadSeq;
    // 預設年月用台灣現在（不是裝置時區，也不是 UTC），跟 Worker 沒帶參數時的預設一致
    const [nowYear, nowMonth] = currentMonthKey().split("-");
    const year = yearSelect.value || nowYear;
    const month = monthSelect.value || nowMonth;
    try{
      // Chart.js 的載入與資料請求互不依賴，同時進行（以前是載完 Chart.js 才發請求，總等待變成兩者相加）。
      const [, data] = await Promise.all([
        loadChartJs(),
        fetchJson(`${WORKER_BASE}/${endpoint}?year=${encodeURIComponent(year)}&month=${encodeURIComponent(month)}`),
      ]);
      if (seq !== loadSeq) return;
      const years = Array.isArray(data.years) && data.years.length ? data.years : [nowYear];
      if (!yearSelect.value){
        const yearOptions = years.map((y) => ({ value: y, html: escapeHtml(`${y} 年`) }));
        const selectedYear = years.includes(year) ? year : years[0];
        yearSelect.setOptions(yearOptions, selectedYear);
        populateMonthOptions(month);
        if (yearSelect.value !== year){
          load();
          return;
        }
      }
      const items = Array.isArray(data[itemsKey]) ? data[itemsKey] : [];
      renderChart(maxItems ? items.slice(0, maxItems) : items);
    } catch(e){
      console.error(e);
      if (seq !== loadSeq) return;
      wrapEl.textContent = "載入失敗，請稍後再試";
    }
  }

  yearSelect.addEventListener("change", load);
  monthSelect.addEventListener("change", load);
  window.addEventListener("resize", () => { if (chartInstance) chartInstance.resize(); });

  loadWhenVisible(wrapEl, load);
}

// 首頁「查詢量趨勢」：近 12 個月查詢次數 / 結果數雙折線圖，資料來自公開端點 /publicSearchStats。
(function setupSearchTrend(){
  const wrapEl = document.getElementById("searchTrendWrap");
  if (!wrapEl) return;

  let chartInstance = null;

  function buildWindow(monthly, monthlyResults, endMonth){
    return buildMonthWindow(CHART_MONTHS, endMonth, (m) => ({ count: monthly[m] || 0, resultCount: monthlyResults[m] || 0 }));
  }

  async function load(){
    try{
      const [, data] = await Promise.all([loadChartJs(), fetchJson(`${WORKER_BASE}/publicSearchStats`)]);
      const chartData = buildWindow(data.monthly || {}, data.monthlyResults || {}, currentMonthKey());
      wrapEl.innerHTML = "<canvas></canvas>";
      const canvas = wrapEl.querySelector("canvas");
      // 不給 aspectRatio（不維持固定寬高比）：原本 560/210 是照桌機寬度抓的，手機版容器變窄，
      // 算出來的圖表高度會比 .branch-stats-wrap 的 min-height:200px 矮一截，下面就會留白；
      // 改成直接撐滿容器本身的高度（由 CSS min-height 決定，不是這裡動態設定，才不會又造成 CLS）。
      chartInstance = createLineChart(canvas, {
        data: chartData,
        series: [
          { key: "count", label: "查詢次數", color: "#2a78d6" },
          { key: "resultCount", label: "結果數", color: "#eb6834" },
        ],
        ariaLabel: `近 ${CHART_MONTHS} 個月查詢次數與查詢結果數趨勢`,
      });
    } catch(e){
      console.error(e);
      wrapEl.textContent = "載入失敗，請稍後再試";
    }
  }

  window.addEventListener("resize", () => { if (chartInstance) chartInstance.resize(); });

  loadWhenVisible(wrapEl, load);
})();

setupPublicRankingStats({
  wrapId: "branchStatsWrap", yearSelectId: "branchStatsYear", monthSelectId: "branchStatsMonth",
  endpoint: "publicBranchStats", itemsKey: "branches", barColor: "#4a90d9", ariaLabel: "分店查詢次數排行", maxItems: 10,
});
setupPublicRankingStats({
  wrapId: "courseStatsWrap", yearSelectId: "courseStatsYear", monthSelectId: "courseStatsMonth",
  endpoint: "publicCourseStats", itemsKey: "courses", barColor: "#8a6fb3", ariaLabel: "課程查詢次數排行", maxItems: 10,
});
setupPublicRankingStats({
  wrapId: "teacherStatsWrap", yearSelectId: "teacherStatsYear", monthSelectId: "teacherStatsMonth",
  endpoint: "publicTeacherStats", itemsKey: "teachers", barColor: "#c9922e", ariaLabel: "老師查詢次數排行",
});

// 首頁「最愛／提醒／語音」三張趨勢報表（資料來自 /publicFavoriteStats、/publicReminderStats、/publicVoiceStats，
// 只有彙總數字、不含個資，所以公開）：區塊進入畫面才載入，共用同一套載入與失敗處理，各自的 render 負責畫摘要數字與圖表並回傳圖表實例。
function setupPublicTrendCard({ wrapId, summaryId, endpoint, render }){
  const wrapEl = document.getElementById(wrapId);
  const summaryEl = document.getElementById(summaryId);
  if (!wrapEl || !summaryEl) return;
  let chartInstance = null;
  async function load(){
    try{
      const [, data] = await Promise.all([loadChartJs(), fetchJson(`${WORKER_BASE}/${endpoint}`)]);
      if (chartInstance){ chartInstance.destroy(); chartInstance = null; }
      wrapEl.innerHTML = "<canvas></canvas>";
      chartInstance = render(data, wrapEl.querySelector("canvas"), summaryEl);
    } catch(e){
      console.error(e);
      summaryEl.textContent = "";
      wrapEl.textContent = "載入失敗，請稍後再試";
    }
  }
  window.addEventListener("resize", () => { if (chartInstance) chartInstance.resize(); });
  loadWhenVisible(wrapEl, load);
}
// 面板上方「一個大數字加說明」的小卡。
function statItemHtml(num, label){
  return `<div class="stats-item"><div class="stats-num">${num}</div><div class="stats-label">${label}</div></div>`;
}

setupPublicTrendCard({
  wrapId: "favoriteStatsWrap", summaryId: "favoriteStatsSummary", endpoint: "publicFavoriteStats",
  render(data, canvas, summaryEl){
    summaryEl.innerHTML = statItemHtml(data.totalAdders || 0, "累積建立人數") + statItemHtml(data.totalApplies || 0, "累積使用次數");
    const adders = data.monthlyAdders || {}, applies = data.monthlyApplies || {};
    return createLineChart(canvas, {
      data: buildMonthWindow(CHART_MONTHS, currentMonthKey(), (m) => ({ adders: adders[m] || 0, applies: applies[m] || 0 })),
      series: [
        { key: "adders", label: "建立人數", color: "#2a78d6" },
        { key: "applies", label: "使用次數", color: "#eb6834" },
      ],
      ariaLabel: `近 ${CHART_MONTHS} 個月最愛建立人數與使用次數趨勢`,
    });
  },
});

setupPublicTrendCard({
  wrapId: "reminderStatsWrap", summaryId: "reminderStatsSummary", endpoint: "publicReminderStats",
  render(data, canvas, summaryEl){
    summaryEl.innerHTML = statItemHtml(data.total || 0, "累積登記次數");
    const byMonth = {};
    for (const row of data.monthly || []) byMonth[row.month] = row.count;
    return createLineChart(canvas, {
      data: buildMonthWindow(CHART_MONTHS, currentMonthKey(), (m) => ({ count: byMonth[m] || 0 })), // 沒紀錄的月份補 0，不會因為沒資料整張空著
      series: [{ key: "count", label: "登記次數", color: "#3fae8f" }],
      ariaLabel: `近 ${CHART_MONTHS} 個月提醒登記次數趨勢`,
    });
  },
});

// 語音：順序就是表格的列順序，key 要跟 worker 的 recordVoiceOutcome() 寫入的 outcome 一致。
const VOICE_OUTCOMES = [
  { key: "ok", label: "成功轉出文字" },
  { key: "empty", label: "沒有內容（靜音）" },
  { key: "ai_error", label: "Workers AI 出錯" },
  { key: "too_large", label: "音檔過大" },
  { key: "too_small", label: "音檔過小" },
  { key: "daily_limit", label: "撞到每日上限" },
];
// 真的送進 Workers AI 的結果：只有這些才有意義的音檔大小與耗時，也是計入每日額度的那些。
const VOICE_AI_OUTCOMES = ["ok", "empty", "ai_error"];
// 由舊到新的每日視窗（以 endDay 為最右邊），沒紀錄的日期補 0。month 欄位放日期（YYYY-MM-DD）：createLineChart 的資料格式叫 month。
function buildVoiceDayWindow(rows, endDay, days){
  const byDay = {};
  for (const r of rows) (byDay[r.day] ||= {})[r.outcome] = r;
  const entries = [];
  for (let i = days - 1; i >= 0; i--){
    const day = addDaysIso(endDay, -i);
    const outcomes = byDay[day] || {};
    const count = (key) => outcomes[key]?.cnt || 0;
    const total = VOICE_OUTCOMES.reduce((sum, o) => sum + count(o.key), 0);
    entries.push({ month: day, ok: count("ok"), other: total - count("ok"), total, count });
  }
  return entries;
}
setupPublicTrendCard({
  wrapId: "voiceStatsWrap", summaryId: "voiceStatsSummary", endpoint: "publicVoiceStats",
  render(data, canvas, summaryEl){
    const days = data.days || 30;
    const entries = buildVoiceDayWindow(data.rows || [], data.today, days);
    const last7 = entries.slice(-7);
    const todayEntry = entries[entries.length - 1];
    const sum = (list, pick) => list.reduce((total, d) => total + pick(d), 0);
    const total7 = sum(last7, (d) => d.total);
    const ok7 = sum(last7, (d) => d.ok);
    // 平均音檔大小與 Whisper 耗時：只算真的送進 Workers AI 的請求（被擋下的請求位元組不準、也沒有耗時），用整個視窗讓樣本多一點。
    let aiCnt = 0, aiBytes = 0, aiMs = 0;
    for (const r of data.rows || []){
      if (!VOICE_AI_OUTCOMES.includes(r.outcome)) continue;
      aiCnt += r.cnt; aiBytes += r.bytesSum; aiMs += r.msSum;
    }
    const todayAi = VOICE_AI_OUTCOMES.reduce((s, k) => s + todayEntry.count(k), 0);
    summaryEl.innerHTML = [
      statItemHtml(todayEntry.total, "今日請求"),
      statItemHtml(total7, "近 7 天請求"),
      statItemHtml(total7 ? `${Math.round((ok7 / total7) * 100)}%` : "—", "近 7 天成功率"),
      statItemHtml(aiCnt ? `${(aiBytes / aiCnt / 1024).toFixed(0)} KB` : "—", `平均音檔（近 ${days} 天）`),
      statItemHtml(aiCnt ? `${(aiMs / aiCnt / 1000).toFixed(1)} 秒` : "—", `平均耗時（近 ${days} 天）`),
      statItemHtml(`${todayAi}／${data.dailyLimit}`, "今日額度"),
    ].join("");
    const rowHtml = (label, today, week, month) => `<tr><td>${label}</td><td>${today}</td><td>${week}</td><td>${month}</td></tr>`;
    const rows = VOICE_OUTCOMES.map(({ key, label }) => rowHtml(
      label, todayEntry.count(key), sum(last7, (d) => d.count(key)), sum(entries, (d) => d.count(key)),
    )).join("");
    document.getElementById("voiceStatsTableWrap").innerHTML = `
      <table class="access-log-table">
        <thead><tr><th>結果</th><th>今日</th><th>近 7 天</th><th>近 ${days} 天</th></tr></thead>
        <tbody>${rows}${rowHtml("<b>合計</b>", todayEntry.total, total7, sum(entries, (d) => d.total))}</tbody>
      </table>`;
    return createLineChart(canvas, {
      data: entries,
      series: [
        { key: "ok", label: "成功轉出文字", color: "#2a78d6" },
        { key: "other", label: "其他結果", color: "#eb6834" },
      ],
      ariaLabel: `近 ${days} 天語音搜尋每日請求數趨勢`,
    });
  },
});
