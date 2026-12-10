// Assigns a student's section from their timetable (same method as scripts/classify-sections.js).
//
//   1. Study year from the roll prefix (26 -> 1st, 25 -> 2nd, 24 -> 3rd; lateral L34–L36 +1).
//      4th years and VIEW (NM1) rolls are skipped, as in the original classifier.
//   2. Branch from the roll's branch code, learned from already-classified students on the
//      same campus; else the student's own `branch` field; else "code-XX".
//   3. Fetch the student's timetable with the app's scraper and compute its signature
//      (weekly grid + faculty allocation -> sha1, 12 chars).
//   4. Match within the same year + branch:
//        a. an existing student with the same stored signature -> copy their section;
//        b. else re-read one current member of each existing section (cached ~12 h) and
//           compare — stored signatures may be stale or from the old proxy's formatting;
//        c. else open the next free letter (A, B, C...) for that year + branch.
//   5. Write section / study_year / resolved_branch / timetable_sig onto the student.
//
// Students in the same year + branch are processed one at a time (a per-key lock), so two
// first members of a brand-new section can't both create a letter.

import crypto from "crypto";
import mongoose from "mongoose";
import * as portal from "./college-portal.js";

const REP_TTL_MS = 12 * 60 * 60 * 1000;
const norm = (n) => String(n ?? "").trim().toUpperCase();

// ---- roll-number helpers (kept in step with classify-sections.js) ------------
const ADMIT_TO_YEAR = { 26: 1, 25: 2, 24: 3, 23: 4 };
const isLateral = (n) => /^\d{2}[A-Z]\d[4-6][A-Z]/.test(norm(n));
export function studyYear(n) {
  const base = ADMIT_TO_YEAR[norm(n).slice(0, 2)];
  if (base == null) return null;
  const y = isLateral(n) ? base + 1 : base;
  return y <= 4 ? y : null;
}
export function branchCodeOf(n) {
  const m = norm(n).match(/^\d{2}[A-Z0-9]{3}[A-Z](\w{2})/);
  return m ? m[1] : null;
}
// Same rule as the app (campusFromRegNo): NM1 -> VIEW, AC1 -> Pharmacy, else VIIT.
export function campusOf(n) {
  const u = norm(n);
  if (u.includes("NM1")) return "view";
  if (u.includes("AC1")) return "vpharma";
  return "viit";
}

export function signature(tt) {
  const grid = (tt?.timetable || []).slice(1);
  const clean = (c) => String(c).replace(/\s+/g, " ").trim().toUpperCase();
  const cells = grid.map((row) => row.slice(1).map(clean));
  const alloc = (tt?.subject_allocation || []).slice(1).map((row) => row.map(clean)).sort();
  return crypto.createHash("sha1").update(JSON.stringify([cells, alloc])).digest("hex").slice(0, 12);
}

async function timetableSig(number, password) {
  try {
    const tt = await portal.fetchTimetable({ student_id: norm(number), password, code: campusOf(number) });
    if (!tt || tt.error) return { error: tt?.error || "no response" };
    if (!Array.isArray(tt.timetable) || tt.timetable.length < 2) return { error: "empty timetable" };
    return { sig: signature(tt) };
  } catch (e) {
    return { error: e?.message || String(e) };
  }
}

/**
 * Creates an assigner with its own caches. Reuse one instance (the backend keeps a
 * module-level one; the backfill script makes its own).
 */
export function createSectionAssigner({ dryRun = false, log = () => {} } = {}) {
  const students = () => mongoose.connection.db.collection("students");
  const locks = new Map();               // "year|branch" -> promise chain
  const repSigs = new Map();             // "year|branch|section" -> { sig, at }
  const dryCreated = new Map();          // dry-run only: "year|branch" -> [{section, sig}]
  let codeMap = null;                    // "campus|code" -> branch name
  let codeMapAt = 0;

  async function branchFor(number, ownBranch) {
    if (!codeMap || Date.now() - codeMapAt > REP_TTL_MS) {
      const votes = {};
      const cur = students().find(
        { resolved_branch: { $nin: [null, ""] }, section: { $nin: [null, ""] } },
        { projection: { number: 1, resolved_branch: 1 } },
      );
      for await (const d of cur) {
        const code = branchCodeOf(d.number);
        if (!code) continue;
        const k = `${campusOf(d.number)}|${code}`;
        (votes[k] ||= {})[d.resolved_branch] = (votes[k][d.resolved_branch] || 0) + 1;
      }
      codeMap = Object.fromEntries(Object.entries(votes).map(([k, v]) =>
        [k, Object.entries(v).sort((a, b) => b[1] - a[1])[0][0]]));
      codeMapAt = Date.now();
    }
    const code = branchCodeOf(number);
    const learned = codeMap[`${campusOf(number)}|${code}`];
    if (learned) return learned;
    // Own branch field, spelled the way existing sections spell it (case-insensitive).
    const own = String(ownBranch || "").trim();
    if (own) {
      const known = [...new Set(Object.values(codeMap))].find((b) => b.toLowerCase() === own.toLowerCase());
      return known || own;
    }
    return `code-${code || "??"}`;
  }

  function withLock(key, fn) {
    const prev = locks.get(key) || Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => {});
    locks.set(key, tail);
    tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
    return run;
  }

  async function currentRepSig(year, branch, section, excludeNumber) {
    const key = `${year}|${branch}|${section}`;
    const hit = repSigs.get(key);
    if (hit && Date.now() - hit.at < REP_TTL_MS) return hit.sig;
    const reps = await students().find(
      { study_year: year, resolved_branch: branch, section, number: { $ne: excludeNumber }, password: { $nin: [null, ""] } },
      { projection: { number: 1, password: 1 } },
    ).limit(3).toArray();
    for (const r of reps) {
      const { sig } = await timetableSig(r.number, r.password);
      if (sig) { repSigs.set(key, { sig, at: Date.now() }); return sig; }
    }
    repSigs.set(key, { sig: null, at: Date.now() });
    return null;
  }

  /**
   * Assign one student. Returns { status, ... }:
   *   assigned (how: "exact" | "refreshed" | "new"), skipped (reason), failed (reason).
   * Students that already have a section are left alone unless { force: true }.
   */
  async function assign(number, { force = false } = {}) {
    const n = norm(number);
    const doc = await students().findOne({ number: n },
      { projection: { number: 1, password: 1, branch: 1, section: 1 } });
    if (!doc) return { number: n, status: "skipped", reason: "not in students" };
    if (doc.section && !force) return { number: n, status: "skipped", reason: "already has section" };
    if (!doc.password) return { number: n, status: "skipped", reason: "no password" };
    const year = studyYear(n);
    if (!year) return { number: n, status: "skipped", reason: "roll not in a current batch" };
    if (year === 4) return { number: n, status: "skipped", reason: "4th year (not classified)" };
    if (campusOf(n) === "view") return { number: n, status: "skipped", reason: "VIEW (NM1) not classified" };

    const { sig, error } = await timetableSig(n, doc.password);
    if (!sig) return { number: n, status: "failed", reason: `timetable: ${error}` };
    const branch = await branchFor(n, doc.branch);

    return withLock(`${year}|${branch}`, async () => {
      let section = null, how = null;

      // a. same stored signature
      const same = await students().findOne(
        { study_year: year, resolved_branch: branch, timetable_sig: sig, section: { $nin: [null, ""] }, number: { $ne: n } },
        { projection: { section: 1 } },
      );
      if (same) { section = same.section; how = "exact"; }

      // b. re-read one current member of each existing section
      const existing = (await students().distinct("section",
        { study_year: year, resolved_branch: branch, section: { $nin: [null, ""] } })).sort();
      if (!section) {
        for (const s of existing) {
          if ((await currentRepSig(year, branch, s, n)) === sig) { section = s; how = "refreshed"; break; }
        }
      }
      if (!section && dryRun) {
        const made = dryCreated.get(`${year}|${branch}`) || [];
        const m = made.find((x) => x.sig === sig);
        if (m) { section = m.section; how = "new"; }
      }

      // c. next free letter
      if (!section) {
        const taken = new Set([...existing, ...(dryCreated.get(`${year}|${branch}`) || []).map((x) => x.section)]);
        let i = 0;
        while (taken.has(String.fromCharCode(65 + i))) i++;
        section = String.fromCharCode(65 + i);
        how = "new";
        if (dryRun) (dryCreated.get(`${year}|${branch}`) || dryCreated.set(`${year}|${branch}`, []).get(`${year}|${branch}`)).push({ section, sig });
      }

      repSigs.set(`${year}|${branch}|${section}`, { sig, at: Date.now() });
      if (!dryRun) {
        await students().updateOne({ _id: doc._id },
          { $set: { section, study_year: year, resolved_branch: branch, timetable_sig: sig } });
      }
      log(`[sections] ${n} -> Y${year} ${branch} ${section} (${how})${dryRun ? " [dry-run]" : ""}`);
      return { number: n, status: "assigned", year, branch, section, how };
    });
  }

  return { assign };
}

// One shared instance for the running backend (login hook).
let shared = null;
export function assignSectionInBackground(number) {
  shared ||= createSectionAssigner({ log: (m) => console.log(m) });
  shared.assign(number).then((r) => {
    if (r.status === "failed") console.warn(`[sections] ${r.number}: ${r.reason}`);
  }).catch((e) => console.warn(`[sections] ${norm(number)}: ${e.message}`));
}
