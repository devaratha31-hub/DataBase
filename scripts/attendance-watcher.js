// Attendance watcher — detects newly posted periods and pushes to the section.
//
// Flow (see PUSH_NOTIFICATIONS_PLAN.md):
//   - Daily baseline (first cycle of a new day per section): record today's marks, no push.
//   - Every POLL_MS during the active window: for each not-done section, fetch the
//     watcher's register, read today's date column, and for each subject whose mark count
//     went up, push "<subject> attendance posted" to the whole section.
//   - When today's posted periods reach the section's periods-per-day, mark it done; stop polling it.
//     Periods-per-day comes from the section's timetable (counted once at the daily baseline);
//     if that fetch fails: 8 for the 26L31 batch, 7 for everyone else.
//   - Evening cutoff stops the rest. Next day re-baselines.
//
// Per-section daily state is stored in the `watchstates` collection (survives restarts).
//
// Run:   in the main backend: set WATCHER_ENABLED=true (index.js starts it after MongoDB connects)
//        node scripts/attendance-watcher.js          (standalone, runs forever)
//        node scripts/attendance-watcher.js --once    (one cycle, for testing)
//
// Env: MONGO_URI, FIREBASE_SERVICE_ACCOUNT
// Portal access uses the app's own scraper (lib/college-portal.js, generated from
// MobileApplication by `npm run sync-portal`) — no separate proxy needed.

import "dotenv/config";
import mongoose from "mongoose";
import { pathToFileURL } from "url";
import UsersModel from "../models/UsersModel.js";
import { sendToTokens } from "../lib/push.js";
import * as portal from "../lib/college-portal.js";

const POLL_MS = 2 * 60 * 1000;   // 2 minutes
const ACTIVE_START = 8;          // 8 AM
const ACTIVE_END = 24;           // 12 midnight (runs through 11:59 PM IST)
const CONCURRENCY = 15;
// Bump when the way marks are read changes: saved state from an older version is re-baselined
// (recorded without pushing), so a fix never fires pushes for periods posted earlier today.
const STATE_VERSION = 2;
const ONCE = process.argv.includes("--once");

const norm = (n) => (n || "").trim().toUpperCase();
// Same rule as the app (campusFromRegNo): L31 -> VIIT, NM1 -> VIEW, AC1 -> Pharmacy.
export function campusOf(n) {
  const u = norm(n);
  if (u.includes("NM1")) return "view";
  if (u.includes("AC1")) return "vpharma";
  return "viit";
}

// ---- IST time helpers ---------------------------------------------
function ist() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short",
  }).formatToParts(new Date());
  const g = (t) => parts.find((p) => p.type === t).value;
  return { dateKey: `${g("year")}-${g("month")}-${g("day")}`, ddmm: `${g("day")}/${g("month")}`, hour: Number(g("hour")), sunday: g("weekday") === "Sun" };
}

// count attendance marks (P/A) in a date cell, e.g. "P A P" -> 3, "-" -> 0
function markCount(cell) {
  if (!cell) return 0;
  return (String(cell).toUpperCase().match(/[PA]/g) || []).length;
}

// ---- portal (app scraper) -------------------------------------------
const creds = (number, password) => ({ student_id: norm(number), password, code: campusOf(number) });

export async function fetchRegister(number, password) {
  try {
    const j = await portal.fetchRegister(creds(number, password));
    return j && j.attendance_table ? j : null;
  } catch { return null; }
}

// ---- periods per day ------------------------------------------------
// Fallback when the timetable can't be read: 26L31 batch has 8 periods, everyone else 7.
export function fallbackPeriods(number) {
  return /^26L31/.test(norm(number)) ? 8 : 7;
}

// Number of "Period N" / "P1" columns in the timetable header row, or null.
export function periodsFromTimetable(tt) {
  const headers = Array.isArray(tt?.timetable) ? tt.timetable[0] : null;
  if (!Array.isArray(headers)) return null;
  const n = headers.slice(1).filter((h) => /(^\s*P\s*\d+)|(period\s*\d+)/i.test(String(h ?? ""))).length;
  return n > 0 ? n : null;
}

export async function fetchTimetable(number, password) {
  try {
    const j = await portal.fetchTimetable(creds(number, password));
    return j && j.timetable ? j : null;
  } catch { return null; }
}

async function sectionPeriods(sec) {
  for (const w of sec.watchers) {
    const n = periodsFromTimetable(await fetchTimetable(w.number, w.password));
    if (n) return { periods: n, periodsSource: "timetable" };
  }
  return { periods: fallbackPeriods(sec.watchers[0]?.number), periodsSource: "fallback" };
}

// today's marks per subject from a register response — same reading as the app
// (MobileApplication/src/features/attendance/lib/attendance-today.ts): rows[0] is the header
// row with the dates, data rows follow with the subject at index 1. (`headers` is not used:
// its first cell holds the whole table's text, which shifts every column by one.)
export function todayMarks(reg, ddmm) {
  const rows = reg?.attendance_table?.rows || [];
  const marks = {};
  const header = rows[0];
  const col = Array.isArray(header) ? header.indexOf(ddmm) : -1;
  if (col === -1) return marks;                 // today's column not created yet (or holiday)
  for (const r of rows.slice(1)) {
    if (!Array.isArray(r) || r.length < 4) continue;
    const subject = String(r[1] || "").trim();
    if (!subject || subject.toLowerCase() === "subject") continue;
    marks[subject] = markCount(r[col]);
  }
  return marks;
}
// ---- concurrency pool ---------------------------------------------
async function pool(items, size, worker) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const k = i++; await worker(items[k]); }
  }));
}

// ---- push to a whole section --------------------------------------
async function pushSubject(sec, subject) {
  const members = await UsersModel.find(
    { study_year: sec.year, resolved_branch: sec.branch, section: sec.section },
    { pushTokens: 1 },
  );
  const tokens = members.flatMap((m) => (Array.isArray(m.pushTokens) ? m.pushTokens : []));
  const result = await sendToTokens(tokens, {
    title: `${subject} attendance posted`,
    body: `Attendance for ${subject} has been posted.`,
    data: { type: "attendance", subject, section: sec.section },
  });
  if (result.invalidTokens.length) {
    await UsersModel.updateMany({ pushTokens: { $in: result.invalidTokens } },
      { $pull: { pushTokens: { $in: result.invalidTokens } } });
  }
  console.log(`  push ${sec.year}|${sec.branch}|${sec.section} "${subject}" -> ${result.sent} sent, ${members.length} members`);
  // keep today's push history on the section (shown in the admin app)
  await stateCol.updateOne({ _id: sec.id },
    { $push: { pushes: { subject, at: new Date(), sent: result.sent, members: members.length } } });
}

// ---- watcher selection --------------------------------------------
// Study years not polled for now (default: 2nd years). Override with WATCHER_SKIP_YEARS="2,3"
// or set it to an empty string to poll every year again.
export const SKIP_YEARS = (process.env.WATCHER_SKIP_YEARS ?? "2")
  .split(",").map((s) => s.trim()).filter(Boolean);
const skipYearValues = SKIP_YEARS.flatMap((y) => [y, Number(y)]);

async function sectionsWithWatchers() {
  const groups = await UsersModel.aggregate([
    { $match: { section: { $exists: true, $ne: "" }, password: { $exists: true, $ne: "" }, study_year: { $nin: skipYearValues } } },
    { $group: {
        _id: { y: "$study_year", b: "$resolved_branch", s: "$section" },
        watchers: { $push: { number: "$number", password: "$password" } },
    } },
  ]);
  // 2 random members per section, re-picked every cycle (spreads portal logins across
  // students instead of always logging in as the same two).
  return groups.map((g) => ({
    id: `${g._id.y}|${g._id.b}|${g._id.s}`,
    year: g._id.y, branch: g._id.b, section: g._id.s,
    watchers: pickRandom(g.watchers, 2),
  }));
}

export function pickRandom(list, k) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, k);
}

// Subjects whose count rose above the best seen today (and were already known), plus the
// new best-seen map. See checkSection for why.
// If nothing was known yet (the portal adds today's date column only when the first period of
// the day is posted, so the 8 AM baseline is often empty), every subject that now has marks is
// a new posting and is pushed.
export function compareMarks(prev, marks) {
  const merged = { ...prev };
  const changed = [];
  const nothingKnown = Object.keys(prev).length === 0;
  for (const [subject, n] of Object.entries(marks)) {
    if ((nothingKnown || subject in prev) && n > (prev[subject] ?? 0)) changed.push(subject);
    merged[subject] = Math.max(prev[subject] ?? 0, n);
  }
  return { changed, merged };
}

// ---- one section check --------------------------------------------
async function checkSection(states, sec, now) {
  const st = states.get(sec.id) || {};
  if (st.done && st.date === now.dateKey && st.v === STATE_VERSION) return; // already finished today

  let reg = null, usedWatcher = null;
  for (const w of sec.watchers) {
    reg = await fetchRegister(w.number, w.password);
    if (reg) { usedWatcher = w.number; break; }
  }
  // record every check (admin app shows when each section was last looked at, and by whom)
  await saveCheck(sec, now, {
    lastOk: !!reg,
    lastWatcher: usedWatcher || sec.watchers.map((w) => w.number).join(", "),
    lastError: reg ? null : "register fetch failed for both watchers",
  });
  if (!reg) return;                                      // both watchers failed; try next cycle

  const marks = todayMarks(reg, now.ddmm);

  // new day -> baseline (record, no push). Mark done if already complete before we started.
  if (st.date !== now.dateKey || st.v !== STATE_VERSION) {
    const { periods, periodsSource } = await sectionPeriods(sec);
    const posted = Object.values(marks).reduce((a, b) => a + b, 0);
    const baseline = { v: STATE_VERSION, date: now.dateKey, marks, posted, periods, periodsSource, done: posted >= periods };
    states.set(sec.id, baseline);
    await saveState(sec, baseline, { resetPushes: true });
    return;
  }

  // compare against the highest count seen today per subject. Watchers are random, so:
  //  - a subject this watcher has but earlier ones didn't (elective / lab batch) is only
  //    recorded, never pushed;
  //  - a watcher with fewer marks (other lab batch) can't lower the stored count, so
  //    switching back can't re-push the same period.
  const prev = st.marks || {};
  const { changed, merged } = compareMarks(prev, marks);
  for (const subject of changed) await pushSubject(sec, subject);

  // "done" uses this watcher's own total (summing the merged map could double-count
  // parallel electives and stop the section early).
  const posted = Object.values(marks).reduce((a, b) => a + b, 0);
  const periods = st.periods || fallbackPeriods(sec.watchers[0]?.number);
  const done = posted >= periods;
  const next = { v: STATE_VERSION, date: now.dateKey, marks: merged, posted, periods, periodsSource: st.periodsSource || "fallback", done };
  states.set(sec.id, next);
  if (changed.length || done !== st.done || Object.keys(merged).length !== Object.keys(prev).length) await saveState(sec, next);
}

// ---- state persistence --------------------------------------------
let stateCol;
async function loadStates() {
  const states = new Map();
  const today = ist().dateKey;
  for await (const d of stateCol.find({ date: today })) states.set(d._id, d);
  return states;
}
async function saveState(sec, st, { resetPushes = false } = {}) {
  const { v, date, marks, posted, periods, periodsSource, done } = st;
  const set = { v, date, marks, posted, periods, periodsSource, done, year: sec.year, branch: sec.branch, section: sec.section };
  if (done && !st.doneAt) set.doneAt = st.doneAt = new Date();
  if (resetPushes) { set.pushes = []; if (!done) set.doneAt = null; }
  await stateCol.updateOne({ _id: sec.id }, { $set: set }, { upsert: true });
}
async function saveCheck(sec, now, info) {
  await stateCol.updateOne({ _id: sec.id }, {
    $set: { ...info, checkDate: now.dateKey, lastCheckedAt: new Date(), year: sec.year, branch: sec.branch, section: sec.section },
  }, { upsert: true });
}

// Cycle-level status for the admin app (single doc in `watcherstatus`).
let statusCol;
async function saveStatus(fields) {
  if (!statusCol) return;
  await statusCol.updateOne({ _id: "status" }, {
    $set: { ...fields, pollMs: POLL_MS, activeStart: ACTIVE_START, activeEnd: ACTIVE_END, skipYears: SKIP_YEARS, updatedAt: new Date() },
  }, { upsert: true }).catch(() => {});
}

// ---- main cycle ----------------------------------------------------
async function cycle(states) {
  const now = ist();
  // No classes on Sunday: don't poll at all (IST).
  if (now.sunday) {
    console.log(`[${now.dateKey} ${now.hour}:00 IST] Sunday — idle`);
    await saveStatus({ state: "idle", sunday: true, lastTickAt: new Date() });
    return;
  }
  if (now.hour < ACTIVE_START || now.hour >= ACTIVE_END) {
    console.log(`[${now.dateKey} ${now.hour}:00 IST] outside active window — idle`);
    await saveStatus({ state: "idle", sunday: false, lastTickAt: new Date() });
    return;
  }
  const startedAt = new Date();
  const sections = await sectionsWithWatchers();
  const pending = sections.filter((s) => {
    const st = states.get(s.id);
    return !(st && st.done && st.date === now.dateKey && st.v === STATE_VERSION);
  });
  console.log(`[${now.dateKey} ${now.hour}h IST] ${pending.length}/${sections.length} sections to check`);
  await saveStatus({ state: "checking", lastTickAt: startedAt, cycleStartedAt: startedAt,
    sectionsTotal: sections.length, checking: pending.length, skippedDone: sections.length - pending.length });
  await pool(pending, CONCURRENCY, (s) => checkSection(states, s, now));
  await saveStatus({ state: "waiting", cycleEndedAt: new Date(), lastCycleMs: Date.now() - startedAt.getTime() });
}

/**
 * Starts the polling loop on an already-open mongoose connection.
 * Used by index.js (in-process) and by main() below (standalone).
 * A cycle that runs past POLL_MS is never overlapped by the next one.
 */
export async function startWatcher() {
  stateCol = mongoose.connection.db.collection("watchstates");
  statusCol = mongoose.connection.db.collection("watcherstatus");
  await saveStatus({ startedAt: new Date(), state: "starting" });
  const states = await loadStates();
  let running = false;
  const tick = async () => {
    if (running) { console.log("[watcher] previous cycle still running — skipping this tick"); return; }
    running = true;
    try { await cycle(states); }
    catch (e) { console.error("[watcher] cycle error:", e.message); }
    finally { running = false; }
  };
  tick();
  setInterval(tick, POLL_MS);
  console.log(`[watcher] running: polling every ${POLL_MS / 1000}s, active ${ACTIVE_START}:00–${ACTIVE_END}:00 IST.`);
}

async function main() {
  await mongoose.connect(process.env.MONGO_URI);
  if (ONCE) {
    stateCol = mongoose.connection.db.collection("watchstates");
    statusCol = mongoose.connection.db.collection("watcherstatus");
    await cycle(await loadStates());
    await mongoose.disconnect();
    console.log("--once done.");
    return;
  }
  await startWatcher();
}

// Run only when executed directly (lets tests import the helpers above).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
