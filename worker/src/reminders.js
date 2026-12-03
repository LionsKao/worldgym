import { buildPushPayload } from "@block65/webcrypto-web-push";
import { nowTaiwanIso, taiwanClock, taiwanIso, taiwanIsoOf, fnv1aHex } from "./util.js";

// 課表通知:上課前推播一次,單次通知,不做每週訂閱式的長期追蹤。提前幾分鐘由使用者從這份白名單選,
// 沒帶就用預設值。前端的選項（index.html 的 remindLead）要跟這份一致。
const REMIND_MINUTES_OPTIONS = [30, 60, 90];
const DEFAULT_REMIND_MINUTES = 30;
// scheduled() 的 cron 間隔是 5 分鐘(見 wrangler.toml [triggers]),掃描時抓「即將在這個視窗內到期」的通知。
const DISPATCH_WINDOW_MINUTES = 5;
// 對推播服務的單次請求逾時：一筆一筆依序送，某個推播服務卡住不能讓後面的全部等著。
const PUSH_TIMEOUT_MS = 10000;
// 送完的提醒每累積這麼多筆就先刪一次，不等整輪送完才一次刪：執行到一半被平台砍掉（時間、CPU 上限）時，
// 已經送出的提醒才不會留在資料庫，被下一個 5 分鐘再送一次。
const DELETE_CHUNK_SIZE = 20;
// 單次 cron 最多處理幾筆：Workers 單次執行的 subrequest 上限是 1000（每筆推播一個 fetch，再加上分批刪除與查詢），
// 留餘裕所以取 800。超過的不丟掉，留在資料庫，下一個 5 分鐘從最早到期的接著送（課還沒開始就來得及）。
// 沒有這個上限的話，有人灌一大堆假提醒時，超過上限的（含真的）會在執行被平台中斷後全部消失、沒送出。
const MAX_DISPATCH_PER_RUN = 800;

const WEEKDAY_LABEL = { 1: "一", 2: "二", 3: "三", 4: "四", 5: "五", 6: "六", 7: "日" };

// 同一個 subscription 對同一堂固定班表(分店+星期+時間+課程+老師)重複登記要收斂成同一筆,
// 所以 id 由這些欄位決定,不含 pushSubscription 內容本身。
function buildReminderId(subscriptionEndpoint, branchSlug, dayOfWeek, startTime, className, teacherName) {
  const seed = [subscriptionEndpoint, branchSlug, dayOfWeek, startTime, className, teacherName].join("|");
  return `rem_${fnv1aHex(seed)}`;
}

// 找出「下一次符合 dayOfWeek/startTime 的上課時間」:今天符合但「課前提醒時間」已過就跳到下週同一天，
// 不能只看上課時間本身有沒有過——否則會登記到一個 remindAt 已經是過去式的提醒（課前 N 分早就過了）。
function computeNextOccurrence(dayOfWeek, startTime, remindMinutes = DEFAULT_REMIND_MINUTES) {
  const now = taiwanClock();
  const nowWeekday = now.getUTCDay() || 7; // JS 的星期天是 0，這裡用 7
  const startHour = parseInt(startTime.slice(0, 2), 10) || 0;
  const startMinute = parseInt(startTime.slice(2, 4), 10) || 0;

  let deltaDays = (dayOfWeek - nowWeekday + 7) % 7;
  const remindMinutesOfDay = startHour * 60 + startMinute - remindMinutes;
  if (deltaDays === 0 && remindMinutesOfDay <= now.getUTCHours() * 60 + now.getUTCMinutes()) {
    deltaDays = 7;
  }

  // Date.UTC 會自己處理日期溢位（跨月、跨年）；classAt/remindAt 跟其他時間戳一樣用台灣時間字串，才能直接用字串比較。
  const classMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + deltaDays, startHour, startMinute);
  return { classAt: taiwanIsoOf(classMs), remindAt: taiwanIsoOf(classMs - remindMinutes * 60000) };
}

// 提醒功能使用量打點：只算「登記提醒」被觸發幾次，不分辨是不是同一人、也不追蹤取消，
// 純粹讓後台看每個月有多少次登記，藉此評估這個功能有沒有人用。用 waitUntil 背景寫入，
// 打點失敗不能連帶讓登記提醒本身也失敗。
function trackReminderAdd(db, ctx) {
  ctx.waitUntil(
    db.prepare("INSERT INTO reminder_add_events (createdAt) VALUES (?)").bind(nowTaiwanIso()).run()
  );
}

// Worker 之後會對 subscription.endpoint 發 POST（見 dispatchDueReminders），endpoint 又是呼叫端自己填的，
// 不限制的話等於讓任何人指定 Worker 去打任意網址。只放行主流瀏覽器實際使用的 push service：
// Chrome/Edge/Android（FCM）、Firefox（Mozilla autopush）、Safari（Apple）、Windows（WNS）。
const PUSH_ENDPOINT_HOST_SUFFIXES = [
  "fcm.googleapis.com",
  "push.services.mozilla.com",
  "push.apple.com",
  "notify.windows.com",
];
function isAllowedPushEndpoint(endpoint) {
  let u;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.port || u.username || u.password) return false;
  return PUSH_ENDPOINT_HOST_SUFFIXES.some((s) => u.hostname === s || u.hostname.endsWith(`.${s}`));
}

async function registerReminder(db, params, ctx) {
  const { branchSlug, branchName, className, teacherName, roomName, dayOfWeek, startTime, pushSubscription, clickUrl } = params;
  const remindMinutes = params.remindMinutes ?? DEFAULT_REMIND_MINUTES;
  const subscriptionEndpoint = pushSubscription?.endpoint || "";
  if (!subscriptionEndpoint) throw new Error("missing push subscription endpoint");
  if (!REMIND_MINUTES_OPTIONS.includes(remindMinutes)) throw new Error("invalid remindMinutes");

  const { classAt, remindAt } = computeNextOccurrence(dayOfWeek, startTime, remindMinutes);
  const id = buildReminderId(subscriptionEndpoint, branchSlug, dayOfWeek, startTime, className, teacherName);

  await db
    .prepare(
      `INSERT OR REPLACE INTO reminders
        (id, branchSlug, branchName, className, teacherName, roomName, dayOfWeek, startTime, classAt, remindAt, remindMinutes, subscriptionEndpoint, pushSubscription, clickUrl, sent, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    )
    .bind(
      id,
      branchSlug,
      branchName,
      className,
      teacherName,
      roomName,
      dayOfWeek,
      startTime,
      classAt,
      remindAt,
      remindMinutes,
      subscriptionEndpoint,
      JSON.stringify(pushSubscription),
      clickUrl || "",
      nowTaiwanIso()
    )
    .run();
  trackReminderAdd(db, ctx);

  return { id, classAt, remindAt, remindMinutes };
}

// id 是 FNV-1a 雜湊（見上方 buildReminderId 註解，本來就不是安全用途），不能單獨當刪除授權，
// 一定要連同 subscriptionEndpoint 一起比對，確認呼叫端真的擁有這個 push subscription，
// 否則猜中/窮舉 id 就能亂刪別人登記的提醒。
async function cancelReminder(db, params) {
  const { subscriptionEndpoint } = params;
  // 帶 id 就直接用；沒帶就用跟登記時相同的欄位重算出同一個 id。
  const id = params.id || buildReminderId(subscriptionEndpoint, params.branchSlug, params.dayOfWeek, params.startTime, params.className, params.teacherName);
  const res = await db.prepare("DELETE FROM reminders WHERE id = ? AND subscriptionEndpoint = ?")
    .bind(id, subscriptionEndpoint)
    .run();
  return { deleted: res.meta.changes || 0 };
}

async function listReminders(db, subscriptionEndpoint) {
  const { results } = await db
    .prepare(
      `SELECT id, branchSlug, branchName, className, teacherName, roomName, dayOfWeek, startTime, classAt, remindAt, remindMinutes
       FROM reminders WHERE subscriptionEndpoint = ? AND sent = 0 ORDER BY classAt`
    )
    .bind(subscriptionEndpoint)
    .all();
  return results;
}

function formatHHmm(startTime) {
  return `${startTime.slice(0, 2)}:${startTime.slice(2, 4)}`;
}

// cron(每 5 分鐘,見 wrangler.toml [triggers])呼叫:掃出「快到期」的通知,逐筆送 Web Push。
// 單次通知用完即丟——不管送成功、訂閱失效還是送失敗,都直接刪除該筆,不重試、不留存。
async function dispatchDueReminders(db, env) {
  const windowEnd = taiwanIso(DISPATCH_WINDOW_MINUTES * 60 * 1000);

  const { results } = await db
    .prepare("SELECT * FROM reminders WHERE sent = 0 AND remindAt <= ? ORDER BY remindAt LIMIT ?")
    .bind(windowEnd, MAX_DISPATCH_PER_RUN)
    .all();
  if (results.length === 0) return { dispatched: 0 };

  const vapid = { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
  const now = nowTaiwanIso();
  let dispatched = 0;
  const doneIds = [];
  // 處理完（成功、失效、失敗、被白名單擋掉、課已開始都一樣）的提醒就刪掉，分批刪。
  async function flushDone() {
    const ids = doneIds.splice(0);
    if (ids.length === 0) return;
    await db.batch(ids.map((id) => db.prepare("DELETE FROM reminders WHERE id = ?").bind(id)));
  }

  try {
    for (const r of results) {
      try {
        // 課已經開始了（例如排程停擺一陣子、之後才補跑）就不用再送「課前提醒」，直接丟掉。
        // classAt 跟 now 都是台灣時間字串（同一種格式），可以直接比大小。
        if (r.classAt < now) {
          console.error("[reminders] class already started, dropped", r.id);
          continue;
        }
        const subscription = JSON.parse(r.pushSubscription);
        // 登記時已檢查過，這裡再擋一次，以防白名單上線前就已經存在的資料。
        if (!isAllowedPushEndpoint(subscription.endpoint)) {
          console.error("[reminders] endpoint not allowed, dropped", r.id);
          continue;
        }
        const title = `${r.className} ${r.teacherName}`;
        const body = `${r.branchName} 週${WEEKDAY_LABEL[r.dayOfWeek]} ${formatHHmm(r.startTime)}`;
        const message = { data: JSON.stringify({ title, body, url: r.clickUrl || "/" }), options: { ttl: 3600 } };
        const payload = await buildPushPayload(message, subscription, vapid);
        const res = await fetch(subscription.endpoint, { ...payload, signal: AbortSignal.timeout(PUSH_TIMEOUT_MS) });
        if (!res.ok) {
          console.error("[reminders] push endpoint responded", res.status, r.id);
        } else {
          dispatched++;
        }
      } catch (err) {
        console.error("[reminders] push failed", r.id, err.message);
      } finally {
        // continue 也會經過這裡，所以「是否該分批刪」放在這裡判斷，不放在迴圈最後。
        doneIds.push(r.id);
        if (doneIds.length >= DELETE_CHUNK_SIZE) await flushDone();
      }
    }
  } finally {
    await flushDone();
  }

  return { dispatched, scanned: results.length };
}

export { REMIND_MINUTES_OPTIONS, computeNextOccurrence, isAllowedPushEndpoint, registerReminder, cancelReminder, listReminders, dispatchDueReminders };
