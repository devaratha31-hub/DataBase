// Remove duplicate students (same roll number) from the `students` collection.
// Keeps ONE record per normalized roll (trim + uppercase): prefer one with a
// branch filled, then the most recently updated. Push tokens from the deleted
// copies are merged into the kept record so no device loses notifications.
//
// SAFETY: run the steps in order.
//   node scripts/dedupe-students.js --backup     # copy collection to students_backup_<date>
//   node scripts/dedupe-students.js --dry-run    # report groups + what would be deleted
//   node scripts/dedupe-students.js --delete      # actually merge tokens + delete (asks nothing; run only after dry-run)
//
// Nothing is deleted unless --delete is passed.

import "dotenv/config";
import mongoose from "mongoose";
import fs from "fs";

const MODE = process.argv.includes("--delete") ? "delete"
          : process.argv.includes("--backup") ? "backup"
          : "dry-run";

const norm = (n) => (n || "").trim().toUpperCase();

await mongoose.connect(process.env.MONGO_URI);
const db = mongoose.connection.db;
const col = db.collection("students");

if (MODE === "backup") {
  const name = `students_backup_${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`;
  const existing = await db.listCollections({ name }).toArray();
  if (existing.length) { console.log(`Backup ${name} already exists (${await db.collection(name).countDocuments()} docs). Skipping.`); }
  else {
    await col.aggregate([{ $match: {} }, { $out: name }]).toArray();
    console.log(`Backed up ${await db.collection(name).countDocuments()} docs to ${name}`);
  }
  await mongoose.disconnect();
  process.exit(0);
}

// group all docs by normalized roll
const groups = new Map();
const cursor = col.find({}, { projection: { number: 1, branch: 1, updatedAt: 1, pushTokens: 1 } });
let total = 0;
for await (const d of cursor) {
  total++;
  const key = norm(d.number);
  if (!key) continue;
  (groups.get(key) || groups.set(key, []).get(key)).push(d);
}

const dupGroups = [...groups.values()].filter((g) => g.length > 1);
let toDelete = 0;
const plan = []; // { keep, remove: [ids], tokens: [...] }
for (const g of dupGroups) {
  const sorted = [...g].sort((a, b) => {
    const ab = (a.branch || "").trim() ? 1 : 0;
    const bb = (b.branch || "").trim() ? 1 : 0;
    if (ab !== bb) return bb - ab;                       // branch-filled first
    return new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0); // newest first
  });
  const keep = sorted[0];
  const remove = sorted.slice(1);
  toDelete += remove.length;
  const tokens = [...new Set(g.flatMap((d) => (Array.isArray(d.pushTokens) ? d.pushTokens : [])).filter(Boolean))];
  plan.push({ keepId: keep._id, keepRoll: keep.number, removeIds: remove.map((r) => r._id), tokens });
}

console.log(`Total docs: ${total}`);
console.log(`Distinct roll numbers: ${groups.size}`);
console.log(`Duplicate groups: ${dupGroups.length}`);
console.log(`Docs that would be deleted: ${toDelete}`);
console.log(`Largest group size: ${Math.max(0, ...dupGroups.map((g) => g.length))}`);
console.log("\nExamples (kept roll -> # removed):");
for (const p of plan.slice(0, 8)) console.log(`  ${p.keepRoll}  -> remove ${p.removeIds.length}, merge ${p.tokens.length} tokens`);

if (MODE === "dry-run") {
  console.log("\nDRY RUN — nothing deleted. Run --backup then --delete to apply.");
  await mongoose.disconnect();
  process.exit(0);
}

// MODE === delete
let merged = 0, deleted = 0;
const removedDocs = [];
for (const p of plan) {
  const set = { number: norm(p.keepRoll) };          // clean the kept roll (trim + uppercase)
  if (p.tokens.length) { set.pushTokens = p.tokens; merged++; }
  await col.updateOne({ _id: p.keepId }, { $set: set });
  // capture the docs being deleted (no password) before removing them
  const docs = await col.find({ _id: { $in: p.removeIds } },
    { projection: { password: 0 } }).toArray();
  for (const d of docs) removedDocs.push({ keptRoll: norm(p.keepRoll), ...d });
  const res = await col.deleteMany({ _id: { $in: p.removeIds } });
  deleted += res.deletedCount;
}
// save deleted records (no passwords) to a file and print them
const cols = ["keptRoll", "_id", "number", "name", "branch", "year", "semester", "createdAt", "updatedAt"];
const cell = (v) => { const s = v == null ? "" : (v instanceof Object && !(v instanceof Date) ? JSON.stringify(v) : String(v)); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const outFile = "C:/Users/ytaru/deleted-duplicates.csv";
fs.writeFileSync(outFile, cols.join(",") + "\n" +
  removedDocs.map((d) => cols.map((c) => cell(d[c])).join(",")).join("\n") + "\n");
console.log(`\nSaved ${removedDocs.length} deleted records (no passwords) to ${outFile}`);
console.log("\n--- DELETED RECORDS (keptRoll | deleted roll | name | branch) ---");
for (const d of removedDocs) {
  console.log(`${d.keptRoll} | ${JSON.stringify(d.number)} | ${d.name || ""} | ${(d.branch || "").slice(0, 30)}`);
}
console.log(`\nDeleted ${deleted} duplicate docs; merged tokens into ${merged} kept records.`);
console.log(`Collection now has ${await col.countDocuments()} docs.`);
await mongoose.disconnect();
