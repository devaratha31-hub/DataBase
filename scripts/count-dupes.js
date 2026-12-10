import "dotenv/config";
import mongoose from "mongoose";
const norm = (n) => (n || "").trim().toUpperCase();
await mongoose.connect(process.env.MONGO_URI);
const col = mongoose.connection.db.collection("students");
const exact = new Map(), normd = new Map();
let total = 0;
for await (const d of col.find({}, { projection: { number: 1 } })) {
  total++;
  exact.set(d.number, (exact.get(d.number) || 0) + 1);
  normd.set(norm(d.number), (normd.get(norm(d.number)) || 0) + 1);
}
const grp = (m) => [...m.values()].filter((c) => c > 1);
const del = (m) => grp(m).reduce((s, c) => s + (c - 1), 0);
console.log(`total docs: ${total}`);
console.log(`EXACT  number grouping  -> dup groups: ${grp(exact).length}, extra to delete: ${del(exact)}`);
console.log(`NORMALIZED (trim+upper) -> dup groups: ${grp(normd).length}, extra to delete: ${del(normd)}`);
// examples caught only after normalization
let shown = 0;
console.log("\nexamples that differ only by space/case (missed by exact grouping):");
const seenNorm = new Map();
for await (const d of col.find({}, { projection: { number: 1 } })) {
  const k = norm(d.number);
  if (!seenNorm.has(k)) seenNorm.set(k, new Set());
  seenNorm.get(k).add(d.number);
}
for (const [k, variants] of seenNorm) {
  if (variants.size > 1 && shown < 10) {
    console.log(`  ${k}: ${[...variants].map((v) => JSON.stringify(v)).join(" , ")}`);
    shown++;
  }
}
await mongoose.disconnect();
