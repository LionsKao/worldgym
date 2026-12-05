import { buildPushPayload } from "@block65/webcrypto-web-push";
import { nowTaiwanIso, taiwanClock, taiwanIso, taiwanIsoOf, todayIsoTaipei, addDaysIso, fnv1aHex } from "./util.js";

// 課表通知:上課前推播一次,單次通知,不做每週訂閱式的長期追蹤。提前幾分鐘由使用者從這份白名單選,
// 沒帶就用預設值。前端的選項（index.html 的 remindLead）要跟這份一致。
const REMIND_MINUTES_OPTIONS = [30, 60, 90];
const DEFAULT_REMIND_MINUTES = 30;
// scheduled() 的 cron 間隔是 5 分鐘(見 wrangler.toml [triggers]),掃描時抓「即將在這個視窗內到期」的通知。
const DISPATCH_WINDOW_MINUTES = 5;
// 對推播服務的單次請求逾時：搭配小併發池，單一慢速推播端點不會拖垮整批。
const PUSH_TIMEOUT_MS = 10000;
const PUSH_CONCURRENCY = 8;
// 單次代課提醒允許的日期範圍（今天到 +15 天，涵蓋遠期代課視窗並避免任意塞遠未來日期）。
const MAX_CLASS_DATE_DAYS_AHEAD = 15;
// 單一推播訂閱最多可同時保留的未發送提醒筆數：遠高於正常使用者一兩週內所需，
// 同時防止單一假 endpoint 灌進數千筆提醒、放大 GET /myReminders 讀取或塞爆尖峰推播佇列。
const MAX_REMINDERS_PER_ENDPOINT = 50;
// 送完的提醒每累積這麼多筆就先刪一次，不等整輪送完才一次刪：執行到一半被平台砍掉（時間、CPU 上限）時，
// 已經送出的提醒才不會留在資料庫，被下一個 5 分鐘再送一次。
const DELETE_CHUNK_SIZE = 20;
// 單次 cron 最多處理幾筆：Workers 單次執行的 subrequest 上限是 1000（每筆推播一個 fetch，再加上分批刪除與查詢），
// 留餘裕所以取 800。超過的不丟掉，留在資料庫，下一個 5 分鐘從最早到期的接著送（課還沒開始就來得及）。
// 沒有這個上限的話，有人灌一大堆假提醒時，超過上限的（含真的）會在執行被平台中斷後全部消失、沒送出。
const MAX_DISPATCH_PER_RUN = 800;

const WEEKDAY_LABEL = { 1: "一", 2: "二", 3: "三", 4: "四", 5: "五", 6: "六", 7: "日" };

// 同一個 subscription 對同一堂課重複登記要收斂成同一筆，所以 id 由這些欄位決定。
// 代課列有指定 classDate（YYYY-MM-DD）時一併納入，避免跟近週同時間的固定班撞 id。
function buildReminderId(subscriptionEndpoint, branchSlug, dayOfWeek, startTime, className, teacherName, classDate = "") {
  const parts = [subscriptionEndpoint, branchSlug, dayOfWeek, startTime, className, teacherName];
  if (classDate) parts.push(classDate);
  return `rem_${fnv1aHex(parts.join("|"))}`;
}

// 針對有指定日期的代課列（YYYY-MM-DD），直接用該日期算出 classAt / remindAt，
// 避免套用 computeNextOccurrence 被提早整整一週提醒。
function computeOccurrenceForDate(classDate, startTime, remindMinutes = DEFAULT_REMIND_MINUTES) {
  const [y, m, d] = classDate.split("-").map(Number);
  const startHour = parseInt(startTime.slice(0, 2), 10) || 0;
  const startMinute = parseInt(startTime.slice(2, 4), 10) || 0;
  const classMs = Date.UTC(y, m - 1, d, startHour, startMinute);
  const classAt = taiwanIsoOf(classMs);
  if (classAt.slice(0, 10) !== classDate) {
    throw Object.assign(new Error("invalid classDate"), { code: "invalid_class_date" });
  }
  const today = todayIsoTaipei();
  if (classDate < today || classDate > addDaysIso(today, MAX_CLASS_DATE_DAYS_AHEAD)) {
    throw Object.assign(new Error("classDate out of range"), { code: "invalid_class_date" });
  }
  const remindAt = taiwanIsoOf(classMs - remindMinutes * 60000);
  if (remindAt <= nowTaiwanIso()) {
    throw Object.assign(new Error("remind time already passed"), { code: "remind_time_passed" });
  }
  return { classAt, remindAt };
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
    db.prepare("INSERT INTO reminder_add_events (createdAt) VALUES (?)").bind(nowTaiwanIso()).run().catch((e) => console.error("reminder_add_events 寫入失敗", e))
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
  const { branchSlug, branchName, className, teacherName, roomName, dayOfWeek, startTime, pushSubscription, clickUrl, classDate } = params;
  const remindMinutes = params.remindMinutes ?? DEFAULT_REMIND_MINUTES;
  const subscriptionEndpoint = pushSubscription?.endpoint || "";
  if (!subscriptionEndpoint) throw new Error("missing push subscription endpoint");
  if (!REMIND_MINUTES_OPTIONS.includes(remindMinutes)) throw new Error("invalid remindMinutes");

  const { classAt, remindAt } = classDate
    ? computeOccurrenceForDate(classDate, startTime, remindMinutes)
    : computeNextOccurrence(dayOfWeek, startTime, remindMinutes);
  const id = buildReminderId(subscriptionEndpoint, branchSlug, dayOfWeek, startTime, className, teacherName, classDate || "");

  // 覆蓋同一堂課（同 id）不受上限影響，新增不同課時檢查該訂閱目前未發送筆數。
  // 合併成單句條件式 INSERT ... SELECT ... ON CONFLICT：比先 SELECT COUNT 再寫入少一次串行 D1 往返，且上限檢查具備原子性。
  const res = await db
    .prepare(
      `INSERT INTO reminders
        (id, branchSlug, branchName, className, teacherName, roomName, dayOfWeek, startTime, classAt, remindAt, remindMinutes, subscriptionEndpoint, pushSubscription, clickUrl, sent, createdAt)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?
       WHERE (SELECT COUNT(*) FROM reminders WHERE subscriptionEndpoint = ? AND sent = 0 AND id != ?) < ?
       ON CONFLICT(id) DO UPDATE SET
        branchSlug = excluded.branchSlug,
        branchName = excluded.branchName,
        className = excluded.className,
        teacherName = excluded.teacherName,
        roomName = excluded.roomName,
        dayOfWeek = excluded.dayOfWeek,
        startTime = excluded.startTime,
        classAt = excluded.classAt,
        remindAt = excluded.remindAt,
        remindMinutes = excluded.remindMinutes,
        subscriptionEndpoint = excluded.subscriptionEndpoint,
        pushSubscription = excluded.pushSubscription,
        clickUrl = excluded.clickUrl,
        sent = 0,
        createdAt = excluded.createdAt`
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
      nowTaiwanIso(),
      subscriptionEndpoint,
      id,
      MAX_REMINDERS_PER_ENDPOINT
    )
    .run();
  if ((res.meta?.changes || 0) === 0) {
    throw Object.assign(new Error("reminder limit reached"), { code: "reminder_limit_reached" });
  }
  trackReminderAdd(db, ctx);

  return { id, classAt, remindAt, remindMinutes };
}

// id 是 FNV-1a 雜湊（見上方 buildReminderId 註解，本來就不是安全用途），不能單獨當刪除授權，
// 一定要連同 subscriptionEndpoint 一起比對，確認呼叫端真的擁有這個 push subscription，
// 否則猜中/窮舉 id 就能亂刪別人登記的提醒。
async function cancelReminder(db, params) {
  const { subscriptionEndpoint } = params;
  // 帶 id 就直接用；沒帶就用跟登記時相同的欄位重算出同一個 id。
  const id = params.id || buildReminderId(subscriptionEndpoint, params.branchSlug, params.dayOfWeek, params.startTime, params.className, params.teacherName, params.classDate || "");
  const res = await db.prepare("DELETE FROM reminders WHERE id = ? AND subscriptionEndpoint = ?")
    .bind(id, subscriptionEndpoint)
    .run();
  return { deleted: res.meta.changes || 0 };
}

async function listReminders(db, subscriptionEndpoint) {
  const { results } = await db
    .prepare(
      `SELECT id, branchSlug, branchName, className, teacherName, roomName, dayOfWeek, startTime, classAt, remindAt, remindMinutes
       FROM reminders WHERE subscriptionEndpoint = ? AND sent = 0 ORDER BY classAt LIMIT ?`
    )
    .bind(subscriptionEndpoint, MAX_REMINDERS_PER_ENDPOINT)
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
  // db.batch 成功後才把已刪掉的 id 移出 doneIds；若單批 D1 瞬斷，保留 id 供後續 flush 重試且不中斷剩餘推播。
  async function flushDone() {
    if (doneIds.length === 0) return;
    const ids = doneIds.slice();
    try {
      await db.batch(ids.map((id) => db.prepare("DELETE FROM reminders WHERE id = ?").bind(id)));
      doneIds.splice(0, ids.length);
    } catch (err) {
      console.error("[reminders] delete batch failed", ids.length, err.message);
    }
  }

  async function sendOne(r) {
    try {
      // 課已經開始了（例如排程停擺一陣子、之後才補跑）就不用再送「課前提醒」，直接丟掉。
      // classAt 跟 now 都是台灣時間字串（同一種格式），可以直接比大小。
      if (r.classAt < now) {
        console.error("[reminders] class already started, dropped", r.id);
        return;
      }
      const subscription = JSON.parse(r.pushSubscription);
      // 登記時已檢查過，這裡再擋一次，以防白名單上線前就已經存在的資料。
      if (!isAllowedPushEndpoint(subscription.endpoint)) {
        console.error("[reminders] endpoint not allowed, dropped", r.id);
        return;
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
      doneIds.push(r.id);
    }
  }

  try {
    // 以小併發批處理：避免少數慢速推播端點卡住整批，同時維持每 DELETE_CHUNK_SIZE 筆分批刪除。
    for (let i = 0; i < results.length; i += PUSH_CONCURRENCY) {
      await Promise.all(results.slice(i, i + PUSH_CONCURRENCY).map(sendOne));
      if (doneIds.length >= DELETE_CHUNK_SIZE) await flushDone();
    }
  } finally {
    await flushDone();
  }

  return { dispatched, scanned: results.length };
}

export { REMIND_MINUTES_OPTIONS, computeNextOccurrence, isAllowedPushEndpoint, registerReminder, cancelReminder, listReminders, dispatchDueReminders };
