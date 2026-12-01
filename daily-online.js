// "ציר היום" online part: nicknames with a 4-digit secret code, one result per nickname per day, shared tables.
// Firebase project mygames-7533b (Auth: Email/Password, Firestore). The rules that guard the data are in firestore.rules.
// A nickname is a Firebase account: email = the nickname in hex @players.mygames.app, password built from the 4-digit code,
// so Firebase itself checks the code. The page works without this module (no nickname, no table).
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { getFirestore, doc, getDoc, getDocs, setDoc, writeBatch, collection, query, where, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

const CONFIG = {
  apiKey: "AIzaSyDmeL6QRYZ08zxnrEHWcqgmfjkn_ujU6-8",
  authDomain: "mygames-7533b.firebaseapp.com",
  projectId: "mygames-7533b",
  storageBucket: "mygames-7533b.firebasestorage.app",
  messagingSenderId: "697952860152",
  appId: "1:697952860152:web:53e637b1f74252344bc80d",
};
const app = initializeApp(CONFIG);
const auth = getAuth(app), db = getFirestore(app);

const clean = s => String(s || "").trim().replace(/\s+/g, " ");
const keyOf = nick => clean(nick).toLowerCase();
const hex = s => [...new TextEncoder().encode(s)].map(b => b.toString(16).padStart(2, "0")).join("");
// gen: how many times the manager deleted this nickname. A deleted nickname's Firebase account can't be removed from the page,
// so the next one to take the name gets a new account (…-g1@, -g2@ …). Nicknames never deleted keep the plain address.
const emailOf = (nick, gen = 0) => "n" + hex(keyOf(nick)) + (gen ? "-g" + gen : "") + "@players.mygames.app";
// the generation of a nickname: the one written in nicks/{key}, else the next free one (gens/{key}, written when the manager deletes)
async function genOf(k) {
  const n = await getDoc(doc(db, "nicks", k));
  if (n.exists()) return { taken: true, gen: n.data().gen || 0 };
  const g = await getDoc(doc(db, "gens", k));
  return { taken: false, gen: g.exists() ? g.data().next || 0 : 0 };
}
const pwOf = pin => "tl-" + pin + "-mg";
const PIN_KEY = "tl-daily-pin";
// a few words a nickname may not contain; anything else that slips through can be deleted in the Firebase console
const BAD = ["זונה", "שרמוט", "כוס", "זין", "מניאק", "נאצי", "fuck", "shit", "bitch", "nazi", "dick", "cunt"];

export function checkNick(nick) {
  const n = clean(nick);
  if (n.length < 2) return "הכינוי קצר מדי (לפחות 2 תווים)";
  if (n.length > 14) return "הכינוי ארוך מדי (עד 14 תווים)";
  if (!/^[֐-׿A-Za-z0-9 _\-.'׳"״]+$/.test(n)) return "אפשר להשתמש באותיות, ספרות, רווח, מקף וקו תחתון";
  if (BAD.some(w => n.toLowerCase().includes(w))) return "בחרו כינוי אחר";
  return "";
}

let me = null;   // { uid, nick }
// pins/{uid}: the nickname's 4-digit code, so the manager's settings screen can show it (only the manager's nickname may read it)
async function savePin(pin) {
  if (!me || !/^\d{4}$/.test(pin || "")) return;
  try { await setDoc(doc(db, "pins", me.uid), { nick: me.nick, pin, at: serverTimestamp() }); } catch (e) {}
}
async function profile(uid) {
  const s = await getDoc(doc(db, "players", uid));
  return s.exists() ? { uid, nick: s.data().nick } : null;
}
// the nickname's two records: nicks/{key} keeps it unique, players/{uid} is what the tables show
async function claim(uid, nick, gen = 0) {
  const n = clean(nick), k = keyOf(n), b = writeBatch(db);
  b.set(doc(db, "nicks", k), gen ? { uid, gen, at: serverTimestamp() } : { uid, at: serverTimestamp() });
  b.set(doc(db, "players", uid), { nick: n, key: k, at: serverTimestamp() });
  await b.commit();
  return { uid, nick: n };
}

const Online = {
  me: () => me,
  pin: () => { try { return localStorage.getItem(PIN_KEY) || ""; } catch (e) { return ""; } },
  checkNick,
  // new nickname: returns its 4-digit code; throws "taken" if someone has it
  async register(nick) {
    const bad = checkNick(nick); if (bad) throw new Error(bad);
    const pin = String(Math.floor(1000 + Math.random() * 9000));
    const g = await genOf(keyOf(nick));
    if (g.taken) throw new Error("taken");
    let cred;
    try { cred = await createUserWithEmailAndPassword(auth, emailOf(nick, g.gen), pwOf(pin)); }
    catch (e) { if (e.code === "auth/email-already-in-use") throw new Error("taken"); throw e; }
    try { me = await claim(cred.user.uid, nick, g.gen); }
    catch (e) { await signOut(auth).catch(() => {}); me = null; throw new Error("taken"); }
    try { localStorage.setItem(PIN_KEY, pin); } catch (e) {}
    await savePin(pin);
    return pin;
  },
  // existing nickname on this device: nickname + code
  async login(nick, pin) {
    if (!/^\d{4}$/.test(String(pin).trim())) throw new Error("bad");
    let cred, g;
    try { g = await genOf(keyOf(nick)); } catch (e) { throw new Error("bad"); }
    try { cred = await signInWithEmailAndPassword(auth, emailOf(nick, g.gen), pwOf(String(pin).trim())); }
    catch (e) { if (e.code === "auth/too-many-requests") throw new Error("slow"); throw new Error("bad"); }
    me = await profile(cred.user.uid) || await claim(cred.user.uid, nick, g.gen).catch(() => null);
    if (!me) { await signOut(auth).catch(() => {}); throw new Error("bad"); }
    try { localStorage.setItem(PIN_KEY, String(pin).trim()); } catch (e) {}
    await savePin(String(pin).trim());
    return me;
  },
  async logout() { await signOut(auth); me = null; try { localStorage.removeItem(PIN_KEY); } catch (e) {} },
  // this nickname's result for a day, if it already played (on any device)
  async myDay(day) {
    if (!me) return null;
    const s = await getDoc(doc(db, "scores", day + "_" + me.uid));
    return s.exists() ? s.data() : null;
  },
  // every day this nickname played, for the streak and the month points on a new device
  async myDays() {
    if (!me) return [];
    const s = await getDocs(query(collection(db, "scores"), where("uid", "==", me.uid)));
    return s.docs.map(d => d.data());
  },
  // the day's result, once; "exists" if this nickname already has one for the day
  async submit(day, res, pts) {
    if (!me) return "none";
    const ref = doc(db, "scores", day + "_" + me.uid);
    if ((await getDoc(ref)).exists()) return "exists";
    await setDoc(ref, { day, month: day.slice(0, 7), uid: me.uid, nick: me.nick, pts, res, at: serverTimestamp() });
    return "ok";
  },
  // the table of one day: [{ uid, nick, pts, res, at }]
  async dayTable(day) {
    const s = await getDocs(query(collection(db, "scores"), where("day", "==", day)));
    return s.docs.map(d => d.data()).map(r => ({ ...r, t: r.at && r.at.toMillis ? r.at.toMillis() : 0 }))
      .sort((a, b) => b.pts - a.pts || a.t - b.t);
  },
  // the table of one month: points summed per nickname
  async monthTable(month) {
    const s = await getDocs(query(collection(db, "scores"), where("month", "==", month)));
    const by = new Map();
    for (const d of s.docs) {
      const r = d.data(), x = by.get(r.uid) || { uid: r.uid, nick: r.nick, pts: 0, days: 0 };
      x.pts += r.pts; x.days++; by.set(r.uid, x);
    }
    return [...by.values()].sort((a, b) => b.pts - a.pts || b.days - a.days);
  },
};
window.Online = Online;

// ---------- the manager's settings screen ----------
// The manager is the nickname ADMIN_NICK (nicknames are unique, and taking one needs its code);
// firestore.rules lets only that nickname read pins, so changing it here needs the same change there.
const ADMIN_NICK = "הדוב הגדול";
Online.admin = {
  isMe: () => !!me && keyOf(me.nick) === ADMIN_NICK,
  // every nickname: [{ uid, nick, pin, joined, days, pts, monthPts, last }], newest first
  async players(month) {
    const [pl, pins, sc] = await Promise.all([
      getDocs(collection(db, "players")),
      getDocs(collection(db, "pins")),
      getDocs(collection(db, "scores")),
    ]);
    const pinOf = new Map(pins.docs.map(d => [d.id, d.data().pin]));
    const by = new Map(pl.docs.map(d => {
      const p = d.data();
      return [d.id, { uid: d.id, nick: p.nick, pin: pinOf.get(d.id) || "", joined: p.at && p.at.toMillis ? p.at.toMillis() : 0, days: 0, pts: 0, monthPts: 0, last: "" }];
    }));
    for (const d of sc.docs) {
      const r = d.data(), x = by.get(r.uid); if (!x) continue;
      x.days++; x.pts += r.pts; if (r.month === month) x.monthPts += r.pts; if (r.day > x.last) x.last = r.day;
    }
    return [...by.values()].sort((a, b) => b.joined - a.joined);
  },
  // delete a nickname with its results and code; the name becomes free (the next one to take it gets a new account)
  async remove(uid) {
    const p = await getDoc(doc(db, "players", uid));
    const k = p.exists() ? p.data().key : null;
    const b = writeBatch(db);
    if (k) {
      const n = await getDoc(doc(db, "nicks", k));
      if (n.exists() && n.data().uid === uid) {
        b.delete(doc(db, "nicks", k));
        b.set(doc(db, "gens", k), { next: (n.data().gen || 0) + 1 });
      }
    }
    b.delete(doc(db, "players", uid));
    b.delete(doc(db, "pins", uid));
    const sc = await getDocs(query(collection(db, "scores"), where("uid", "==", uid)));
    sc.docs.forEach(d => b.delete(d.ref));
    await b.commit();
  },
};

// tell the page once Firebase knows who was signed in on this device (later sign-ins go through register/login above)
const stop = onAuthStateChanged(auth, async u => {
  stop();
  try { me = u ? await profile(u.uid) : null; } catch (e) { me = null; }
  // nicknames made before the settings screen existed: their code reaches the manager the next time they open the game
  if (me) savePin(Online.pin());
  if (window.__onlineReady) window.__onlineReady(Online);
});
