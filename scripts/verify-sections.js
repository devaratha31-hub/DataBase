// Independently verify section assignments.
//
// Check A (independent source): attendance register. Members of one section
//   attend the same classes, so their per-subject HELD counts must match.
//   - members disagreeing with their section's majority  -> possibly misplaced
//   - two sections of one partition with identical counts -> possibly one section split
// Check B (freshness): re-fetch the timetable live (no cache) for a few members
//   and confirm the signature still equals the section's signature.
//
// Usage:
//   node scripts/verify-sections.js <students_with_passwords.csv> <students-sections.csv>
//        [--per-section 4] [--fresh 2] [--concurrency 20]
//
// Env: PROXY_BASE (default http://127.0.0.1:5000), PROXY_KEY (required), PORTAL_CODE (viit)

import fs from "fs";
import path from "path";
import crypto from "crypto";

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const [PW_CSV, SEC_CSV] = argv.filter((a) => !a.startsWith("--") && !/^\d+$/.test(a));
if (!PW_CSV || !SEC_CSV) {
  console.error("Usage: node scripts/verify-sections.js <students_with_passwords.csv> <students-sections.csv>");
  process.exit(1);
}
const PER = Number(flag("per-section", "4"));
const FRESH = Number(flag("fresh", "2"));
const CONC = Number(flag("concurrency", "20"));
const BASE = process.env.PROXY_BASE || "http://127.0.0.1:5000";
const KEY = process.env.PROXY_KEY || "";
const CODE = process.env.PORTAL_CODE || "viit";
const REPORT = path.join(path.dirname(SEC_CSV), "sections-verification.txt");

function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; } else if (c !== "\r") cell += c;
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  const h = rows.shift();
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ""])));
}
const norm = (n) => (n || "").trim().toUpperCase();
const campusOf = (n) => (/^\d{2}AC/.test(norm(n)) ? "vpharma" : CODE);

// same signature as classify-sections.js
function signature(tt) {
  const clean = (c) => String(c).replace(/\s+/g, " ").trim().toUpperCase();
  const cells = (tt?.timetable || []).slice(1).map((row) => row.slice(1).map(clean));
  const alloc = (tt?.subject_allocation || []).slice(1).map((row) => row.map(clean)).sort();
  return crypto.createHash("sha1").update(JSON.stringify([cells, alloc])).digest("hex").slice(0, 12);
}

async function call(endpoint, roll, pwd) {
  const url = `${BASE}/${endpoint}?student_id=${encodeURIComponent(roll)}&password=${encodeURIComponent(pwd)}&code=${campusOf(roll)}`;
  for (let a = 1; a <= 3; a++) {
    try {
      const res = await fetch(url, { headers: { "x-proxy-key": KEY }, signal: AbortSignal.timeout(90000) });
      const j = await res.json().catch(() => null);
      if (res.ok && j && !j.error) return j;
      if (a === 3) return { error: j?.error || `http ${res.status}` };
    } catch (e) { if (a === 3) return { error: String(e.message || e) }; }
    await new Promise((r) => setTimeout(r, a * 2000));
  }
}

// per-subject held counts, e.g. "CN:42|AI:40|..."
function heldKey(reg) {
  const rows = reg?.attendance_table?.rows || [];
  const parts = [];
  for (const r of rows) {
    if (r.length < 4) continue;
    const m = String(r[r.length - 2]).match(/^(\d+)\/(\d+)$/);
    if (!m) continue;
    parts.push(`${String(r[1]).trim().toUpperCase()}:${m[2]}`);
  }
  return parts.sort().join("|");
}

async function pool(items, size, worker) {
  let i = 0, done = 0; const out = new Array(items.length);
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) {
      const k = i++; out[k] = await worker(items[k]); done++;
      if (done % 50 === 0 || done === items.length) process.stdout.write(`\r  ${done}/${items.length}`);
    }
  }));
  process.stdout.write("\n");
  return out;
}

// ---- load ---------------------------------------------------------
const pw = {};
for (const r of parseCsv(fs.readFileSync(PW_CSV, "utf8"))) pw[norm(r.number)] ||= r.password;
const sections = parseCsv(fs.readFileSync(SEC_CSV, "utf8"));

const bySection = {};
for (const s of sections) (bySection[`${s.year}|${s.branch}|${s.section}`] ||= []).push(s);

// deterministic sample: spread across the roll list
const sample = [];
for (const [key, mem] of Object.entries(bySection)) {
  const sorted = [...mem].sort((a, b) => a.roll.localeCompare(b.roll));
  const n = Math.min(PER, sorted.length);
  for (let k = 0; k < n; k++) {
    const m = sorted[Math.floor((k * sorted.length) / n)];
    sample.push({ key, roll: m.roll, sig: m.timetable_sig, fresh: k < FRESH });
  }
}
console.log(`Sections: ${Object.keys(bySection).length} | sampled students: ${sample.length}`);

// ---- fetch --------------------------------------------------------
console.log("Fetching registers (and fresh timetables for some)...");
const results = await pool(sample, CONC, async (s) => {
  const p = pw[s.roll];
  if (!p) return { ...s, err: "no password" };
  const reg = await call("register", s.roll, p);
  const out = { ...s, held: reg.error ? null : heldKey(reg), regErr: reg.error };
  if (s.fresh) {
    const tt = await call("timetable", s.roll, p);
    out.freshSig = tt.error ? null : signature(tt);
    out.ttErr = tt.error;
  }
  return out;
});

// ---- analyse ------------------------------------------------------
const lines = [];
const log = (s = "") => { lines.push(s); console.log(s); };

const perSection = {};
for (const r of results) (perSection[r.key] ||= []).push(r);

let misplaced = 0, staleSig = 0, fetchErr = 0, sectionsOk = 0;
const sectionMajority = {};
log("\n=== CHECK A: register held counts inside each section ===");
for (const [key, rs] of Object.entries(perSection).sort()) {
  const got = rs.filter((r) => r.held);
  fetchErr += rs.length - got.length;
  if (!got.length) continue;
  const tally = {};
  for (const r of got) tally[r.held] = (tally[r.held] || 0) + 1;
  const [maj] = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
  sectionMajority[key] = maj;
  const odd = got.filter((r) => r.held !== maj);
  if (odd.length) {
    misplaced += odd.length;
    log(`  MISMATCH ${key}: ${odd.length}/${got.length} disagree -> ${odd.map((o) => o.roll).join(", ")}`);
  } else sectionsOk++;
}
log(`  sections where all sampled members agree: ${sectionsOk}`);

log("\n=== CHECK A2: different sections with identical counts (possible split) ===");
const byPartition = {};
for (const [key, maj] of Object.entries(sectionMajority)) {
  const [y, b, s] = key.split("|");
  ((byPartition[`${y}|${b}`] ||= {})[maj] ||= []).push(s);
}
let splits = 0;
for (const [p, m] of Object.entries(byPartition)) {
  for (const secs of Object.values(m)) {
    if (secs.length > 1) { splits++; log(`  SAME COUNTS ${p}: sections ${secs.join(", ")}`); }
  }
}
if (!splits) log("  none");

log("\n=== CHECK B: fresh timetable vs cached signature ===");
for (const r of results.filter((x) => x.fresh)) {
  if (!r.freshSig) { fetchErr++; continue; }
  if (r.freshSig !== r.sig) { staleSig++; log(`  CHANGED ${r.key} ${r.roll}: cached ${r.sig} now ${r.freshSig}`); }
}
if (!staleSig) log("  all re-fetched timetables match the cached signature");

log("\n=== SUMMARY ===");
log(`  sampled: ${results.length} students across ${Object.keys(perSection).length} sections`);
log(`  possibly misplaced (held counts disagree): ${misplaced}`);
log(`  sections with identical counts (possible split): ${splits}`);
log(`  timetables changed since classification: ${staleSig}`);
log(`  fetch errors: ${fetchErr}`);
fs.writeFileSync(REPORT, lines.join("\n") + "\n");
console.log(`\nReport: ${REPORT}`);
