// Classify students into sections by comparing their timetable grid.
//
// Pipeline:
//   1. Read the students CSV (must include `number` and `password`).
//   2. Skip NM roll numbers and 4th-year students.
//   3. Partition by branch + study-year (year from roll prefix, branch from the
//      CSV field or, if missing, from the roll's branch code).
//   4. Fetch each student's timetable through the proxy (resumable, cached).
//   5. Signature = the weekly grid of subject codes (faculty ignored).
//   6. Same signature within a branch+year = same section. Label A, B, C...
//   7. Write students-sections.csv, sorted by year, branch, section, roll.
//
// Usage:
//   node scripts/classify-sections.js <students.csv> [--limit N] [--year 1,2]
//                                      [--branch-code 12] [--concurrency 100]
//   node scripts/classify-sections.js <students.csv> --dry-run   (no requests)
//
// Env (optional, defaults shown):
//   PROXY_BASE=https://bunkerfastapi-52cq.onrender.com
//   PROXY_KEY=<your proxy key>
//   PORTAL_CODE=viit

import fs from "fs";
import path from "path";
import crypto from "crypto";

// ---------- args / config -------------------------------------------
const argv = process.argv.slice(2);
const flag = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : def;
};
const has = (name) => argv.includes(`--${name}`);

const INPUT = argv.find((a) => !a.startsWith("--"));
if (!INPUT) {
  console.error("Usage: node scripts/classify-sections.js <students.csv> [--limit N] [--dry-run]");
  process.exit(1);
}
const DRY = has("dry-run");
const LIMIT = flag("limit") ? Number(flag("limit")) : Infinity;
const CONCURRENCY = Number(flag("concurrency", "100"));
const YEARS = (flag("year", "1,2,3")).split(",").map(Number);
const ONLY_BRANCH_CODE = flag("branch-code"); // e.g. "12" to process just IT

const BASE = process.env.PROXY_BASE || "https://bunkerfastapi-52cq.onrender.com";
const KEY = process.env.PROXY_KEY || "";
const CODE = process.env.PORTAL_CODE || "viit";

const CACHE_DIR = path.join(path.dirname(INPUT), "tt-cache");
const OUT_CSV = path.join(path.dirname(INPUT), "students-sections.csv");
const FAIL_CSV = path.join(path.dirname(INPUT), "students-sections-failed.csv");
if (!DRY) fs.mkdirSync(CACHE_DIR, { recursive: true });

// ---------- tiny CSV parser (handles quoted fields) -----------------
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c === "\r") { /* skip */ }
    else cell += c;
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  const header = rows.shift();
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
}
const csvCell = (v) => {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// ---------- helpers -------------------------------------------------
const norm = (n) => (n || "").trim().toUpperCase();
const ADMIT_TO_YEAR = { "26": 1, "25": 2, "24": 3, "23": 4 };
// Lateral-entry rolls (e.g. 26L35A..) join directly in 2nd year, so their
// study-year is admit-year + 1. Regular rolls are 26L31A.. (entry digit '1').
const isLateral = (n) => /^\d{2}[A-Z]\d[4-6][A-Z]/.test(norm(n));
const studyYear = (n) => {
  const base = ADMIT_TO_YEAR[norm(n).slice(0, 2)];
  if (base == null) return null;
  const y = isLateral(n) ? base + 1 : base;
  return y <= 4 ? y : null; // drop anything beyond 4th year
};
// standard roll ##L##A<bb>##  -> branch code is chars 7-8 (0-based 6..8)
const branchCodeOf = (n) => {
  const m = norm(n).match(/^\d{2}[A-Z]\d{2}[A-Z](\d{2})/);
  return m ? m[1] : null;
};
// Pharmacy rolls (e.g. 26AC1R.., 26AC1T..) live on the vpharma portal; the rest on viit.
const campusOf = (n) => (/^\d{2}AC/.test(norm(n)) ? "vpharma" : CODE);

function signature(tt) {
  // tt.timetable = [ headerRow, [day, cell, cell, ...], ... ]
  const grid = (tt?.timetable || []).slice(1); // drop the period-times header row
  const clean = (c) => String(c).replace(/\s+/g, " ").trim().toUpperCase();
  const cells = grid.map((row) => row.slice(1).map(clean));
  // Faculty allocation too: during CRT/exam weeks every section of a branch can have the
  // identical grid (e.g. Y3 CSE all "CRT"), and only the faculty table tells them apart.
  const alloc = (tt?.subject_allocation || []).slice(1).map((row) => row.map(clean)).sort();
  return crypto.createHash("sha1").update(JSON.stringify([cells, alloc])).digest("hex").slice(0, 12);
}

async function fetchTimetable(student) {
  const cacheFile = path.join(CACHE_DIR, `${norm(student.number)}.json`);
  if (fs.existsSync(cacheFile)) {
    try {
      const j = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
      if (j && j.timetable) return j;
    } catch { /* re-fetch */ }
  }
  const url = `${BASE}/timetable?student_id=${encodeURIComponent(student.number)}` +
              `&password=${encodeURIComponent(student.password)}&code=${student.code || CODE}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { "x-proxy-key": KEY }, signal: AbortSignal.timeout(90000) });
      const text = await res.text();
      let j; try { j = JSON.parse(text); } catch { j = null; }
      if (res.ok && j && j.timetable) {
        fs.writeFileSync(cacheFile, JSON.stringify(j));
        return j;
      }
      if (res.status === 401) return { error: "unauthorized" };          // wrong password, don't retry
      if (attempt === 3) return { error: `http ${res.status}: ${text.slice(0, 80)}` };
    } catch (e) {
      if (attempt === 3) return { error: String(e.message || e) };
    }
    await new Promise((r) => setTimeout(r, attempt * 2000));              // backoff
  }
  return { error: "unknown" };
}

// ---------- simple concurrency pool ---------------------------------
async function pool(items, size, worker) {
  let i = 0, done = 0;
  const results = new Array(items.length);
  async function run() {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await worker(items[idx], idx);
      done++;
      if (done % 50 === 0 || done === items.length) {
        process.stdout.write(`\r  ${done}/${items.length} done`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, run));
  process.stdout.write("\n");
  return results;
}

// ---------- main ----------------------------------------------------
const raw = parseCsv(fs.readFileSync(INPUT, "utf8"));
console.log(`Loaded ${raw.length} rows from ${INPUT}`);

// learn branch-code -> branch-name from rows that have both
const codeToBranch = {};
const codeVotes = {};
for (const r of raw) {
  const code = branchCodeOf(r.number);
  const br = (r.branch || "").trim();
  if (code && br) {
    codeVotes[code] = codeVotes[code] || {};
    codeVotes[code][br] = (codeVotes[code][br] || 0) + 1;
  }
}
for (const [code, votes] of Object.entries(codeVotes)) {
  codeToBranch[code] = Object.entries(votes).sort((a, b) => b[1] - a[1])[0][0];
}

// build the work list
let students = [];
for (const r of raw) {
  const n = norm(r.number);
  if (!n || n.includes("NM")) continue;                 // skip NM
  const year = studyYear(n);
  if (!YEARS.includes(year)) continue;                  // skip 4th year / unknown prefix
  const code = branchCodeOf(n);
  if (ONLY_BRANCH_CODE && code !== ONLY_BRANCH_CODE) continue;
  const branch = (r.branch || "").trim() || codeToBranch[code] || `code-${code || "??"}`;
  if (!r.password) continue;                             // can't log in without a password
  students.push({ number: n, name: r.name || "", password: r.password, year, branchCode: code, branch, code: campusOf(n) });
}
// de-dup by roll (keep first)
const seen = new Set();
students = students.filter((s) => (seen.has(s.number) ? false : seen.add(s.number)));
if (students.length > LIMIT) students = students.slice(0, LIMIT);

console.log(`Processing ${students.length} students (years ${YEARS.join("/")}, NM & 4th-year excluded)`);
const byPartition = {};
for (const s of students) (byPartition[`${s.year} | ${s.branch}`] ||= []).push(s);
console.log("Partitions (year | branch -> students):");
for (const [k, v] of Object.entries(byPartition).sort()) console.log(`  ${v.length.toString().padStart(5)}  ${k}`);

if (DRY) { console.log("\n--dry-run: no requests made."); process.exit(0); }

// fetch timetables
console.log(`\nFetching timetables (concurrency ${CONCURRENCY})...`);
const results = await pool(students, CONCURRENCY, async (s) => {
  const tt = await fetchTimetable(s);
  return { ...s, tt };
});

const failed = results.filter((r) => !r.tt || !r.tt.timetable);

// ---- GROUP OVER EVERYTHING IN THE CACHE (not just this run) --------
// So the combined output and the CSV update grow as each year completes.
const cached = [];
for (const r of raw) {
  const n = norm(r.number);
  if (!n || n.includes("NM")) continue;
  const year = studyYear(n);
  if (!year) continue;
  const code = branchCodeOf(n);
  const branch = (r.branch || "").trim() || codeToBranch[code] || `code-${code || "??"}`;
  const cacheFile = path.join(CACHE_DIR, `${n}.json`);
  if (!fs.existsSync(cacheFile)) continue;
  let tt; try { tt = JSON.parse(fs.readFileSync(cacheFile, "utf8")); } catch { continue; }
  if (!tt || !tt.timetable || !tt.timetable.length) continue;
  cached.push({ number: n, name: r.name || "", year, branch, sig: signature(tt) });
}
// de-dup by roll
const seenC = new Set();
const cachedU = cached.filter((s) => (seenC.has(s.number) ? false : seenC.add(s.number)));

const partitions = {};
for (const r of cachedU) (partitions[`${r.year}|${r.branch}`] ||= []).push(r);

const outRows = [];
const sectionSummary = [];
const sectionOf = {}; // rollNorm -> {section, year, branch}
for (const [key, members] of Object.entries(partitions)) {
  const [year, branch] = key.split("|");
  const bySig = {};
  for (const m of members) (bySig[m.sig] ||= []).push(m);
  const groups = Object.entries(bySig).sort((a, b) => b[1].length - a[1].length);
  groups.forEach(([sig, mem], idx) => {
    const section = String.fromCharCode(65 + idx); // A, B, C...
    sectionSummary.push({ year, branch, section, sig, count: mem.length });
    for (const m of mem) {
      outRows.push({ roll: m.number, name: m.name, branch, year, section, sig });
      sectionOf[m.number] = { section, year, branch };
    }
  });
}

outRows.sort((a, b) =>
  a.year.localeCompare(b.year) || a.branch.localeCompare(b.branch) ||
  a.section.localeCompare(b.section) || a.roll.localeCompare(b.roll));

const header = ["roll", "name", "branch", "year", "section", "timetable_sig"];
fs.writeFileSync(OUT_CSV,
  header.join(",") + "\n" + outRows.map((r) =>
    [r.roll, r.name, r.branch, r.year, r.section, r.sig].map(csvCell).join(",")).join("\n") + "\n");

if (failed.length) {
  fs.writeFileSync(FAIL_CSV,
    "roll,branch,year,reason\n" + failed.map((f) =>
      [f.number, f.branch, f.year, f.tt?.error || "no-timetable"].map(csvCell).join(",")).join("\n") + "\n");
}

// ---- WRITE sections back into the input CSV ------------------------
if (has("update-csv")) {
  const cols = Object.keys(raw[0]);
  for (const c of ["study_year", "resolved_branch", "section"]) if (!cols.includes(c)) cols.push(c);
  let filled = 0;
  for (const r of raw) {
    const hit = sectionOf[norm(r.number)];
    if (hit) { r.study_year = hit.year; r.resolved_branch = hit.branch; r.section = hit.section; filled++; }
    else { r.study_year ??= ""; r.resolved_branch ??= ""; r.section ??= ""; }
  }
  const body = cols.join(",") + "\n" +
    raw.map((r) => cols.map((c) => csvCell(r[c])).join(",")).join("\n") + "\n";
  try {
    fs.writeFileSync(INPUT, body);
    console.log(`\nUpdated ${INPUT}: filled section for ${filled} students.`);
  } catch (e) {
    const alt = INPUT.replace(/\.csv$/, "-sectioned.csv");
    fs.writeFileSync(alt, body);
    console.log(`\n${INPUT} was locked (${e.code}); wrote ${alt} instead. Close Excel and re-run to update in place.`);
  }
}

console.log(`\nThis run fetched ${results.length - failed.length}/${results.length} ok. Failed: ${failed.length}` +
            (failed.length ? ` (see ${FAIL_CSV})` : ""));
console.log(`Combined from cache: ${outRows.length} students classified.`);
console.log("\nSections found (year | branch | section | students):");
for (const s of sectionSummary.sort((a, b) =>
  a.year.localeCompare(b.year) || a.branch.localeCompare(b.branch) || a.section.localeCompare(b.section))) {
  console.log(`  Y${s.year}  ${s.branch.padEnd(50)}  ${s.section}  ${s.count}`);
}
console.log(`\nOutput: ${OUT_CSV}`);
