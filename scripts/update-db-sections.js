// Write section assignments into the `students` collection.
// Adds section, study_year, resolved_branch (and timetable_sig) to each student,
// matched by normalized roll number. Students not classified are left untouched.
//
// Usage:
//   node scripts/update-db-sections.js <students-sections.csv> [--dry-run]

import "dotenv/config";
import fs from "fs";
import mongoose from "mongoose";

const DRY = process.argv.includes("--dry-run");
const SEC_CSV = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!SEC_CSV) { console.error("Usage: node scripts/update-db-sections.js <students-sections.csv> [--dry-run]"); process.exit(1); }

const norm = (n) => (n || "").trim().toUpperCase();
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

const classified = parseCsv(fs.readFileSync(SEC_CSV, "utf8"));
const byRoll = new Map();
for (const r of classified) byRoll.set(norm(r.roll), r);
console.log(`Classified rows in CSV: ${classified.length} (distinct rolls: ${byRoll.size})`);

await mongoose.connect(process.env.MONGO_URI);
const col = mongoose.connection.db.collection("students");

// map every DB student's normalized roll -> _id
const idByRoll = new Map();
for await (const d of col.find({}, { projection: { number: 1 } })) {
  const k = norm(d.number);
  if (!idByRoll.has(k)) idByRoll.set(k, d._id);
}
console.log(`DB students: ${idByRoll.size}`);

const ops = [];
let noMatch = 0;
for (const [roll, r] of byRoll) {
  const id = idByRoll.get(roll);
  if (!id) { noMatch++; continue; }
  ops.push({
    updateOne: {
      filter: { _id: id },
      update: { $set: {
        section: r.section,
        study_year: Number(r.year) || r.year,
        resolved_branch: r.branch,
        timetable_sig: r.timetable_sig,
      } },
    },
  });
}
console.log(`Will update: ${ops.length} students`);
console.log(`Classified but not found in DB: ${noMatch}`);

if (DRY) { console.log("\nDRY RUN — no writes."); await mongoose.disconnect(); process.exit(0); }

let modified = 0;
for (let i = 0; i < ops.length; i += 1000) {
  const res = await col.bulkWrite(ops.slice(i, i + 1000), { ordered: false });
  modified += res.modifiedCount;
  process.stdout.write(`\r  ${Math.min(i + 1000, ops.length)}/${ops.length}`);
}
process.stdout.write("\n");
console.log(`Modified ${modified} student documents.`);

// quick breakdown of what's now in the DB
const withSec = await col.countDocuments({ section: { $exists: true, $ne: "" } });
const withoutSec = await col.countDocuments({ $or: [{ section: { $exists: false } }, { section: "" }] });
console.log(`Students with section: ${withSec} | without: ${withoutSec}`);
await mongoose.disconnect();
