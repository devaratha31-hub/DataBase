// Local push test: sends one notification to the phones registered for ONE student.
//
// Usage (PowerShell, from DataBase-main):
//   $env:FIREBASE_SERVICE_ACCOUNT = "C:\path\to\bunker-7de81-firebase-adminsdk-....json"
//   node scripts/test-push.js <REGD_NO> ["Title"] ["Body"]
//
// Uses MONGO_URI from .env. Only the given student's own pushTokens are used.
import "dotenv/config";
import mongoose from "mongoose";
import UsersModel from "../models/UsersModel.js";
import { sendToTokens } from "../lib/push.js";

const [redgNo, title = "Bunker test push", body = "If you can read this, push works 🎉"] = process.argv.slice(2);
if (!redgNo) {
  console.error("Usage: node scripts/test-push.js <REGD_NO> [title] [body]");
  process.exit(1);
}
if (!process.env.FIREBASE_SERVICE_ACCOUNT) {
  console.error("Set FIREBASE_SERVICE_ACCOUNT to the service-account JSON path first.");
  process.exit(1);
}

await mongoose.connect(process.env.MONGO_URI);
try {
  const student = await UsersModel.collection.findOne(
    { number: redgNo.trim().toUpperCase() },
    { projection: { number: 1, name: 1, pushTokens: 1 } },
  );
  const tokens = Array.isArray(student?.pushTokens) ? student.pushTokens : [];
  if (!student) {
    console.error(`No student found with number ${redgNo}.`);
  } else if (!tokens.length) {
    console.error(`${student.number} has no push tokens. Log in once on the phone (installed build, not Expo Go) and allow notifications.`);
  } else {
    console.log(`Sending to ${student.number} (${tokens.length} device${tokens.length > 1 ? "s" : ""})...`);
    const r = await sendToTokens(tokens, { title, body, data: { type: "test" } });
    console.log(`sent=${r.sent} failed=${r.failed}${r.invalidTokens.length ? ` invalid=${r.invalidTokens.length} (stale token — reopen the app to re-register)` : ""}`);
  }
} finally {
  await mongoose.disconnect();
}
