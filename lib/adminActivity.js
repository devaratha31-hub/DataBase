// DAU tracking, first-login detection and admin pushes for the Bunker admin app.
//
// The student app calls POST /activity/ping when it opens or comes to the
// foreground (at most once per IST day per device). Each ping:
//   1. records the student as active today (DailyActive, unique per day+number);
//   2. if this is the first ping ever for that student, logs a "new_user" event
//      and pushes it to the admin devices;
//   3. if today's DAU just reached 500, 1000, 2000, 3000, ... logs a "milestone"
//      event and pushes it (each milestone at most once per day).
import UsersModel from "../models/UsersModel.js";
import { sendToTokens } from "./push.js";
import {
  AdminDeviceModel,
  AdminEventModel,
  DailyActiveModel,
  KnownUserModel,
  MilestoneModel,
} from "../models/AdminActivity.model.js";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

/** "YYYY-MM-DD" for the given instant in India time. */
export function istDay(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Milestones are 500, 1000, then every further 1000. */
export function milestonesUpTo(count) {
  const out = [];
  if (count >= 500) out.push(500);
  for (let m = 1000; m <= count; m += 1000) out.push(m);
  return out;
}

export function nextMilestone(count) {
  if (count < 500) return 500;
  return (Math.floor(count / 1000) + 1) * 1000;
}

export function campusFromRegNo(regNo = "") {
  const u = regNo.toUpperCase();
  if (u.includes("L31")) return "VIIT";
  if (u.includes("NM1")) return "VIEW";
  if (u.includes("AC1")) return "PHARMA";
  return null;
}

// Registration numbers look like 22L31A05O8: 10 letters/digits.
export const REGD_NO_RE = /^[0-9]{2}[A-Z0-9]{8}$/;

const isDupKey = (err) => err?.code === 11000;

// Milestones already fired, per day, so most pings skip the DB check.
const firedCache = { day: null, values: new Set() };

async function logEvent(type, day, title, body, data) {
  const event = await AdminEventModel.create({ type, day, title, body, data });
  sendAdminPush({ title, body, data: { type, eventId: String(event._id), ...data } }).catch((err) =>
    console.warn("[admin-push] send failed:", err?.message),
  );
  return event;
}

async function checkMilestones(day) {
  if (firedCache.day !== day) {
    firedCache.day = day;
    firedCache.values = new Set(
      (await MilestoneModel.find({ day }, { value: 1 }).lean()).map((m) => m.value),
    );
  }
  const dau = await DailyActiveModel.countDocuments({ day });
  for (const value of milestonesUpTo(dau)) {
    if (firedCache.values.has(value)) continue;
    try {
      await MilestoneModel.create({ day, value });
    } catch (err) {
      if (isDupKey(err)) {
        firedCache.values.add(value);
        continue;
      }
      throw err;
    }
    firedCache.values.add(value);
    await logEvent(
      "milestone",
      day,
      `DAU hit ${value.toLocaleString("en-IN")} 🎉`,
      `${dau.toLocaleString("en-IN")} students have opened Bunker today (${day}).`,
      { value, dau },
    );
  }
  return dau;
}

/**
 * Record one activity ping. Safe to call many times a day for the same student.
 * @returns {Promise<{day:string, firstToday:boolean, firstEver:boolean}>}
 */
export async function recordActivity({ number, campus, name }) {
  const day = istDay();
  const resolvedCampus = campus || campusFromRegNo(number) || undefined;

  // 1. First ping ever?
  let firstEver = false;
  const alreadyKnown = await KnownUserModel.exists({ number });
  if (!alreadyKnown) {
    const legacy = await UsersModel.exists({ number });
    try {
      await KnownUserModel.create({ number, campus: resolvedCampus, name, brandNew: !legacy });
      firstEver = !legacy;
    } catch (err) {
      if (!isDupKey(err)) throw err; // a concurrent ping won the insert
    }
  }
  if (firstEver) {
    const who = name ? `${number} / ${name}` : number;
    await logEvent(
      "new_user",
      day,
      "New user",
      `New user: ${who}${resolvedCampus ? `, ${resolvedCampus}` : ""}`,
      { number, name: name || null, campus: resolvedCampus || null },
    );
  }

  // 2. Active today?
  let firstToday = false;
  try {
    await DailyActiveModel.create({ day, number, campus: resolvedCampus });
    firstToday = true;
  } catch (err) {
    if (!isDupKey(err)) throw err;
  }

  // 3. Milestones (only when the DAU count actually moved).
  if (firstToday) await checkMilestones(day);

  return { day, firstToday, firstEver };
}

/** Today's DAU plus a short history for the admin app. */
export async function getSummary(days = 7) {
  const today = istDay();
  const since = istDay(new Date(Date.now() - (days - 1) * 24 * 60 * 60 * 1000));
  const rows = await DailyActiveModel.aggregate([
    { $match: { day: { $gte: since } } },
    { $group: { _id: "$day", dau: { $sum: 1 } } },
    { $sort: { _id: -1 } },
  ]);
  const dau = rows.find((r) => r._id === today)?.dau ?? 0;
  const [milestonesToday, newUsersToday, devices] = await Promise.all([
    MilestoneModel.find({ day: today }, { value: 1, createdAt: 1 }).sort({ value: 1 }).lean(),
    AdminEventModel.countDocuments({ type: "new_user", day: today }),
    AdminDeviceModel.countDocuments(),
  ]);
  return {
    today,
    dau,
    nextMilestone: nextMilestone(dau),
    milestonesToday: milestonesToday.map((m) => ({ value: m.value, at: m.createdAt })),
    newUsersToday,
    history: rows.map((r) => ({ day: r._id, dau: r.dau })),
    adminDevices: devices,
  };
}

// ---------------------------------------------------------------------------
// Push to admin devices. Expo push tokens go through the Expo push API; raw FCM
// tokens (if the admin app was built without an EAS projectId) go through
// Firebase Admin via lib/push.js.

async function sendExpo(tokens, { title, body, data }) {
  const invalid = [];
  let sent = 0;
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (process.env.EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  for (let i = 0; i < tokens.length; i += 100) {
    const batch = tokens.slice(i, i + 100);
    const res = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(
        batch.map((to) => ({ to, title, body, data, sound: "default", priority: "high", channelId: "admin" })),
      ),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.warn("[admin-push] Expo push HTTP", res.status, JSON.stringify(json).slice(0, 300));
      continue;
    }
    (json.data || []).forEach((ticket, j) => {
      if (ticket.status === "ok") sent++;
      else if (ticket.details?.error === "DeviceNotRegistered") invalid.push(batch[j]);
      else console.warn("[admin-push] Expo ticket error:", ticket.message);
    });
  }
  return { sent, invalid };
}

export async function sendAdminPush({ title, body, data = {} }) {
  const devices = await AdminDeviceModel.find({}, { token: 1, kind: 1 }).lean();
  if (!devices.length) return { sent: 0 };
  const expoTokens = devices.filter((d) => d.kind !== "fcm").map((d) => d.token);
  const fcmTokens = devices.filter((d) => d.kind === "fcm").map((d) => d.token);

  let sent = 0;
  const invalid = [];
  if (expoTokens.length) {
    const r = await sendExpo(expoTokens, { title, body, data });
    sent += r.sent;
    invalid.push(...r.invalid);
  }
  if (fcmTokens.length) {
    const r = await sendToTokens(fcmTokens, { title, body, data });
    sent += r.sent;
    invalid.push(...r.invalidTokens);
  }
  if (invalid.length) await AdminDeviceModel.deleteMany({ token: { $in: invalid } });
  return { sent, removed: invalid.length };
}
