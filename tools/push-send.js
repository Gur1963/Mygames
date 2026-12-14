// Sends the "ציר היום" push reminders to iPhones that added the game to the home screen (run by .github/workflows/daily-push.yml).
// Subscriptions are in Firestore push/{uid} (written by daily-online.js). A reminder goes only to nicknames that did not play today.
// The Android app MytimelineG has its own local reminders and never subscribes here, so nobody gets two.
//
// env: VAPID_PRIVATE (GitHub secret), SCHEDULE (the cron line that started the run), SLOT (manual: noon / afternoon / test), NICK (manual: only this nickname)
const webpush = require("web-push");

const PROJECT = "mygames-7533b", API_KEY = "AIzaSyDmeL6QRYZ08zxnrEHWcqgmfjkn_ujU6-8";
const VAPID_PUBLIC = "BO55eaeoMjdl0Bjc3IoYBfAhkv1-GXch_TTd-d4CoYNiOz6hGGcqB7qDYhf7_W12h6bZCmaNJ9T9z8S_JNcChJo";   // same as PUSH_KEY in daily.html
const SITE = "https://gur1963.github.io/Mygames/";
const DB = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
// the same texts as REMIND in daily.html (the Android app's reminders): change both together
const SLOTS = {
  noon:      { hour: 12, title: "📅 השאלון של היום מחכה", body: "3 סבבים, עד 6 נקודות לטבלת החודש" },
  afternoon: { hour: 16, title: "⏳ עוד לא שיחקתם היום", body: "הנקודות של היום עוד מחכות לכם בטבלת החודש" },
  test:      { hour: null, title: "🔔 בדיקה", body: "התזכורות של ציר היום עובדות" },
};
const EARLY_MIN = 10;   // the cron lines run 10 minutes before the hour (GitHub is often late at :00); the script waits for the hour

const ilParts = d => Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
  .formatToParts(d).map(p => [p.type, p.value]));
const ilDay = d => { const p = ilParts(d); return `${p.year}-${p.month}-${p.day}`; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// which reminder this run is for: the cron line's time + 10 minutes, in Israel time, must be 12:00 or 16:00.
// Two lines per reminder (winter UTC+2, summer UTC+3), so exactly one of them matches; a late run never sends twice.
function pick() {
  const manual = (process.env.SLOT || "").trim();
  if (!process.env.SCHEDULE) return SLOTS[manual] ? { name: manual, at: null } : null;
  const [min, hour] = process.env.SCHEDULE.trim().split(/\s+/).map(Number);
  const at = new Date(); at.setUTCHours(hour, min + EARLY_MIN, 0, 0);
  const h = Number(ilParts(at).hour);
  const name = Object.keys(SLOTS).find(k => SLOTS[k].hour === h);
  return name ? { name, at } : null;
}

const val = f => f && (f.stringValue ?? f.integerValue ?? f.booleanValue);
async function subscriptions() {
  const out = []; let page = "";
  do {
    const r = await fetch(`${DB}/push?pageSize=300&key=${API_KEY}${page ? "&pageToken=" + page : ""}`);
    if (!r.ok) throw new Error("push list " + r.status + " " + await r.text());
    const j = await r.json();
    for (const d of j.documents || []) {
      const f = d.fields || {};
      out.push({ uid: d.name.split("/").pop(), nick: val(f.nick), endpoint: val(f.endpoint), p256dh: val(f.p256dh), auth: val(f.auth) });
    }
    page = j.nextPageToken || "";
  } while (page);
  return out;
}
async function played(day, uid) {
  const r = await fetch(`${DB}/scores/${day}_${uid}?key=${API_KEY}`);
  if (r.status === 404) return false;
  if (!r.ok) throw new Error("score " + r.status);
  return true;
}

(async () => {
  const run = pick();
  if (!run) { console.log("not a reminder hour in Israel for", process.env.SCHEDULE || process.env.SLOT); return; }
  if (run.at) {
    const wait = +run.at - Date.now();
    if (wait > 0) { console.log("waiting", Math.round(wait / 1000), "s for the hour"); await sleep(wait); }
    if (Date.now() - run.at > 3 * 3600e3) { console.log("more than 3 hours late, skipping"); return; }
  }
  if (!process.env.VAPID_PRIVATE) throw new Error("missing secret VAPID_PRIVATE");
  webpush.setVapidDetails(SITE, VAPID_PUBLIC, process.env.VAPID_PRIVATE.trim());
  const slot = SLOTS[run.name], day = ilDay(new Date()), only = (process.env.NICK || "").trim().toLowerCase();
  const payload = JSON.stringify({ title: slot.title, body: slot.body, url: "daily.html" });
  let sent = 0;
  for (const s of await subscriptions()) {
    if (!s.endpoint || !s.p256dh || !s.auth) continue;
    if (only && String(s.nick || "").toLowerCase() !== only) continue;
    if (run.name !== "test" && await played(day, s.uid)) { console.log(s.nick, "already played"); continue; }
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3 * 3600, urgency: "high" });
      sent++; console.log("sent to", s.nick);
    } catch (e) {
      // 404/410: the phone removed the game or turned the reminders off; the page subscribes again when it is opened with permission
      console.log("failed for", s.nick, e.statusCode || "", e.body || e.message);
    }
  }
  console.log(run.name, day, "sent:", sent);
})().catch(e => { console.error(e); process.exit(1); });
