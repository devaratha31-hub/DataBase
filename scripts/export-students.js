// Export the students collection to CSV.
// Usage:  node scripts/export-students.js <output.csv> [--include-passwords]
// Passwords are left out unless --include-passwords is given.
import "dotenv/config";
import fs from "fs";
import mongoose from "mongoose";

const includePasswords = process.argv.includes("--include-passwords");
const EXCLUDE = new Set(includePasswords ? ["__v"] : ["password", "__v"]);
const projection = includePasswords ? {} : { password: 0 };

const out = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!out) {
  console.error("Usage: node scripts/export-students.js <output.csv> [--include-passwords]");
  process.exit(1);
}

const csvCell = (v) => {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) v = v.toISOString();
  else if (typeof v === "object") v = JSON.stringify(v);
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

await mongoose.connect(process.env.MONGO_URI);
const students = mongoose.connection.db.collection("students");

// Collect every field name used in the collection (some docs may have extra fields like year/branch).
const fieldSet = new Set();
for await (const doc of students.find({}, { projection })) {
  Object.keys(doc).forEach((k) => !EXCLUDE.has(k) && fieldSet.add(k));
}
const fields = [...fieldSet];

const stream = fs.createWriteStream(out, { encoding: "utf8" });
stream.write(fields.join(",") + "\n");
let count = 0;
for await (const doc of students.find({}, { projection })) {
  stream.write(fields.map((f) => csvCell(doc[f])).join(",") + "\n");
  count++;
}
stream.end();
await mongoose.disconnect();
console.log(`Exported ${count} students (${fields.length} columns) to ${out}`);
