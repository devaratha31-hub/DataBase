// Backfill: give every student without a section one (see lib/sectionAssigner.js).
//
//   node scripts/assign-missing-sections.js --dry-run --limit 20   (no DB writes)
//   node scripts/assign-missing-sections.js                        (write sections)
//
// Options: --dry-run  --limit N  --year 1,2,3  --concurrency 10  --only <ROLL>
//          (4th years and VIEW/NM1 rolls are always skipped)
//          --active   only students with a successful login in the last 24 h (`logs`).
//                     Old/inactive accounts often have no timetable on the portal at all.
import "dotenv/config";
import mongoose from "mongoose";
import { createSectionAssigner, studyYear } from "../lib/sectionAssigner.js";

const argv = process.argv.slice(2);
const flag = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : d; };
const DRY = argv.includes("--dry-run");
const LIMIT = Number(flag("limit", "0")) || Infinity;
const YEARS = flag("year", "1,2,3").split(",").map(Number);
const CONCURRENCY = Number(flag("concurrency", "10"));
const ONLY = flag("only");
const ACTIVE = argv.includes("--active");

await mongoose.connect(process.env.MONGO_URI);
const col = mongoose.connection.db.collection("students");
const filter = ONLY ? { number: ONLY.toUpperCase() }
  : { $or: [{ section: { $exists: false } }, { section: "" }, { section: null }], password: { $nin: [null, ""] } };
if (ACTIVE && !ONLY) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const active = await mongoose.connection.db.collection("logs").distinct("number", { status: 200, createdAt: { $gte: since } });
  filter.number = { $in: active.map((n) => String(n).toUpperCase()) };
}
let numbers = (await col.find(filter, { projection: { number: 1 } }).toArray())
  .map((d) => String(d.number || "").toUpperCase())
  .filter((n) => YEARS.includes(studyYear(n)));
numbers = [...new Set(numbers)].slice(0, LIMIT);
console.log(`${DRY ? "[dry-run] " : ""}${numbers.length} students to assign (years ${YEARS.join("/")}, concurrency ${CONCURRENCY})`);

const assigner = createSectionAssigner({ dryRun: DRY });
const results = [];
let i = 0, done = 0;
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, numbers.length) }, async () => {
  while (i < numbers.length) {
    const n = numbers[i++];
    const r = await assigner.assign(n, { force: !!ONLY }).catch((e) => ({ number: n, status: "failed", reason: e.message }));
    results.push(r);
    if (++done % 25 === 0 || done === numbers.length) process.stdout.write(`\r  ${done}/${numbers.length}`);
  }
}));
console.log("");

const count = (f) => results.filter(f).length;
console.log(`assigned: ${count((r) => r.status === "assigned")}` +
  `  (exact ${count((r) => r.how === "exact")}, refreshed ${count((r) => r.how === "refreshed")}, new section ${count((r) => r.how === "new")})`);
console.log(`failed: ${count((r) => r.status === "failed")}   skipped: ${count((r) => r.status === "skipped")}`);

const groups = {};
for (const r of results.filter((r) => r.status === "assigned")) {
  const k = `Y${r.year} | ${r.branch} | ${r.section}`;
  (groups[k] ||= { n: 0, how: new Set() }).n++;
  groups[k].how.add(r.how);
}
console.log("\nAssigned (year | branch | section -> students):");
for (const [k, v] of Object.entries(groups).sort()) console.log(`  ${k}  -> ${v.n}  [${[...v.how].join(",")}]`);

const reasons = {};
for (const r of results.filter((r) => r.status !== "assigned")) {
  const k = `${r.status}: ${String(r.reason).slice(0, 70)}`;
  reasons[k] = (reasons[k] || 0) + 1;
}
if (Object.keys(reasons).length) {
  console.log("\nNot assigned:");
  for (const [k, v] of Object.entries(reasons).sort((a, b) => b[1] - a[1])) console.log(`  ${v}  ${k}`);
}
await mongoose.disconnect();
