// "ציר היום" online part: nicknames with a 4-digit secret code, one result per nickname per day, shared tables.
// Firebase project mygames-7533b (Auth: Email/Password, Firestore). The rules that guard the data are in firestore.rules.
// A nickname is a Firebase account: email = the nickname in hex @players.mygames.app, password built from the 4-digit code,
// so Firebase itself checks the code. The page works without this module (no nickname, no table).
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { getFirestore, doc, getDoc, getDocs, setDoc, deleteDoc, writeBatch, collection, query, where, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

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
  // leaving this device also stops its iPhone reminders for this nickname
  async logout() { if (me) await deleteDoc(doc(db, "push", me.uid)).catch(() => {}); await signOut(auth); me = null; try { localStorage.removeItem(PIN_KEY); } catch (e) {} },
  // push/{uid}: where to send this nickname's iPhone reminders (home-screen web app only; tools/push-send.js reads it).
  // One device per nickname: the last iPhone that turned reminders on gets them.
  push: {
    async save(sub) {
      if (!me || !sub || !sub.endpoint || !sub.keys) return;
      await setDoc(doc(db, "push", me.uid), { nick: me.nick, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, at: serverTimestamp() });
    },
  },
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
  // only = { uids: Set, from: "YYYY-MM-DD" } for a group's table: its members, and only days from the manager's reset on
  async monthTable(month, only) {
    const s = await getDocs(query(collection(db, "scores"), where("month", "==", month)));
    const by = new Map();
    for (const d of s.docs) {
      const r = d.data();
      if (only && only.uids && !only.uids.has(r.uid)) continue;
      if (only && only.from && r.day < only.from) continue;
      const x = by.get(r.uid) || { uid: r.uid, nick: r.nick, pts: 0, days: 0 };
      x.pts += r.pts; x.days++; by.set(r.uid, x);
    }
    return [...by.values()].sort((a, b) => b.pts - a.pts || b.days - a.days);
  },
};
window.Online = Online;

// ---------- groups ----------
// groups/{gid} { name, owner, ownerNick, code, reset, prev, at }: one manager (owner); the site manager (ADMIN_NICK) may manage every group.
// invites/{CODE} { gid, name }: the 6-letter invite code; the link is daily.html?g=CODE. gm/{gid}_{uid} { gid, uid, nick, code, at }: a member.
// Points are never stored per group: a group's table is the shared scores, filtered to its members (and from its reset day).
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const newCode = () => Array.from({ length: 6 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join("");
const normCode = c => String(c || "").trim().toUpperCase().replace(/[^A-Z]/g, "");
export function checkGroupName(name) {
  const n = clean(name);
  if (n.length < 2) return "השם קצר מדי (לפחות 2 תווים)";
  if (n.length > 24) return "השם ארוך מדי (עד 24 תווים)";
  if (BAD.some(w => n.toLowerCase().includes(w))) return "בחרו שם אחר";
  return "";
}
const gOf = d => ({ gid: d.id, ...d.data() });
Online.groups = {
  checkName: checkGroupName,
  // the groups this nickname is in
  async mine() {
    if (!me) return [];
    const s = await getDocs(query(collection(db, "gm"), where("uid", "==", me.uid)));
    const gs = await Promise.all(s.docs.map(d => getDoc(doc(db, "groups", d.data().gid)).catch(() => null)));
    return gs.filter(g => g && g.exists()).map(gOf).sort((a, b) => a.name.localeCompare(b.name, "he"));
  },
  // a new group: this nickname is its manager and first member
  async create(name) {
    if (!me) throw new Error("none");
    const bad = checkGroupName(name); if (bad) throw new Error(bad);
    const n = clean(name);
    for (let i = 0; i < 4; i++) {
      const ref = doc(collection(db, "groups")), code = newCode(), b = writeBatch(db);
      b.set(ref, { name: n, owner: me.uid, ownerNick: me.nick, code, reset: "", prev: "", at: serverTimestamp() });
      b.set(doc(db, "invites", code), { gid: ref.id, name: n });
      b.set(doc(db, "gm", ref.id + "_" + me.uid), { gid: ref.id, uid: me.uid, nick: me.nick, code, at: serverTimestamp() });
      try { await b.commit(); return { gid: ref.id, name: n, owner: me.uid, ownerNick: me.nick, code, reset: "", prev: "" }; }
      catch (e) { if (i === 3) throw e; }   // the code was taken by another group: try another
    }
  },
  // what an invite code leads to: { gid, name } or null
  async invite(code) {
    const c = normCode(code); if (c.length !== 6) return null;
    const s = await getDoc(doc(db, "invites", c));
    return s.exists() ? { code: c, ...s.data() } : null;
  },
  async isMember(gid) { return !!me && (await getDoc(doc(db, "gm", gid + "_" + me.uid))).exists(); },
  async join(code) {
    if (!me) throw new Error("none");
    const inv = await this.invite(code); if (!inv) throw new Error("code");
    if (await this.isMember(inv.gid)) return inv;
    await setDoc(doc(db, "gm", inv.gid + "_" + me.uid), { gid: inv.gid, uid: me.uid, nick: me.nick, code: inv.code, at: serverTimestamp() });
    return inv;
  },
  async leave(gid) { if (me) await this.removeMember(gid, me.uid); },
  // [{ uid, nick, at }] oldest first
  async members(gid) {
    const s = await getDocs(query(collection(db, "gm"), where("gid", "==", gid)));
    return s.docs.map(d => d.data()).map(m => ({ ...m, t: m.at && m.at.toMillis ? m.at.toMillis() : 0 })).sort((a, b) => a.t - b.t);
  },
  async removeMember(gid, uid) { const b = writeBatch(db); b.delete(doc(db, "gm", gid + "_" + uid)); await b.commit(); },
  async rename(g, name) {
    const bad = checkGroupName(name); if (bad) throw new Error(bad);
    const n = clean(name), b = writeBatch(db);
    b.update(doc(db, "groups", g.gid), { name: n });
    b.update(doc(db, "invites", g.code), { name: n });
    await b.commit();
    return n;
  },
  // a new invite code: the old link stops working, members stay
  async newCode(g) {
    for (let i = 0; i < 4; i++) {
      const code = newCode(), b = writeBatch(db);
      b.set(doc(db, "invites", code), { gid: g.gid, name: g.name });
      b.delete(doc(db, "invites", g.code));
      b.update(doc(db, "groups", g.gid), { code });
      try { await b.commit(); return code; } catch (e) { if (i === 3) throw e; }
    }
  },
  // the group's table counts from this day on; prev keeps the earlier value so the reset can be undone
  async reset(g, day) { await setFields(g.gid, { reset: day, prev: g.reset || "" }); return { reset: day, prev: g.reset || "" }; },
  async undoReset(g) { await setFields(g.gid, { reset: g.prev || "", prev: "" }); return { reset: g.prev || "", prev: "" }; },
  // the group, its invite code and every membership (members keep their points)
  async remove(g) {
    const ms = await getDocs(query(collection(db, "gm"), where("gid", "==", g.gid)));
    const b = writeBatch(db);
    ms.docs.forEach(d => b.delete(d.ref));
    b.delete(doc(db, "invites", g.code));
    b.delete(doc(db, "groups", g.gid));
    await b.commit();
  },
  // the site manager only: every group, with its member count
  async all() {
    const [gs, ms] = await Promise.all([getDocs(collection(db, "groups")), getDocs(collection(db, "gm"))]);
    const count = new Map();
    ms.docs.forEach(d => count.set(d.data().gid, (count.get(d.data().gid) || 0) + 1));
    return gs.docs.map(gOf).map(g => ({ ...g, count: count.get(g.gid) || 0 })).sort((a, b) => a.name.localeCompare(b.name, "he"));
  },
};
async function setFields(gid, f) { const b = writeBatch(db); b.update(doc(db, "groups", gid), f); await b.commit(); }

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
    const gm = await getDocs(query(collection(db, "gm"), where("uid", "==", uid))).catch(() => ({ docs: [] }));
    gm.docs.forEach(d => b.delete(d.ref));
    await b.commit();
    await deleteDoc(doc(db, "push", uid)).catch(() => {});   // its iPhone reminders, if any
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
