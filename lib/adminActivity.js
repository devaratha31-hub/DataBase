// Admin numbers and alerts for the Bunker admin app — read-only on the existing data:
//
//   Active users  = count of the `uniques` collection, i.e. GET /totalUsers `count`
//                   (exactly what LogsMeter shows as "Active Users")
//   Total requests = count of the `logs` collection, i.e. GET /getLogs `count`
//   New users today = `students` documents created since 12 AM IST
//
// A background check (startAdminWatch, every minute) sends admin pushes:
//   - "Active users hit 500 / 1,000 / 2,000 / ..." when the active-user count reaches a
//     milestone. Each milestone fires once per crossing and re-arms only after the count
//     drops below it again (the uniques count empties out overnight). Milestones already
//     passed when the server starts are not re-sent.
//   - "New user: <number> / <name>" for each new `students` document.
import UsersModel from "../models/UsersModel.js";
import UniqueModel from "../models/uniq_model.js";
import LogModel from "../models/model.js";
import { sendToTokens } from "./push.js";
import { AdminDeviceModel, AdminEventModel } from "../models/AdminActivity.model.js";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const WATCH_MS = 60 * 1000;

/** "YYYY-MM-DD" for the given instant in India time. */
export function istDay(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** 12 AM IST today, as a Date. */
export function istMidnight(date = new Date()) {
  const [y, m, d] = istDay(date).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) - 5.5 * 60 * 60 * 1000);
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

/** Same number as GET /totalUsers `count`. */
export const activeUsersCount = () => UniqueModel.countDocuments();

async function logEvent(type, title, body, data) {
  const event = await AdminEventModel.create({ type, day: istDay(), title, body, data });
  sendAdminPush({ title, body, data: { type, eventId: String(event._id), ...data } }).catch((err) =>
    console.warn("[admin-push] send failed:", err?.message),
  );
  return event;
}

/**
 * Activity ping from the student app. Kept so older/newer app versions don't error, but it
 * no longer counts or announces anything: active users and new users come from the existing
 * collections (see the top of this file).
 */
export async function recordActivity() {
  return { day: istDay() };
}

let watchStarted = false;
/** Starts the once-a-minute milestone / new-user check. Safe to call more than once. */
export function startAdminWatch() {
  if (watchStarted) return;
  watchStarted = true;
  let fired = null;          // milestones currently "reached" (re-armed when count drops below)
  let lastSeen = new Date(); // only students created after the server started are announced

  const tick = async () => {
    try {
      const count = await activeUsersCount();
      if (fired === null) {
        fired = new Set(milestonesUpTo(count)); // don't re-send milestones passed before a restart
      } else {
        for (const m of [...fired]) if (count < m) fired.delete(m);
        for (const m of milestonesUpTo(count)) {
          if (fired.has(m)) continue;
          fired.add(m);
          await logEvent(
            "milestone",
            `Active users hit ${m.toLocaleString("en-IN")} 🎉`,
            `${count.toLocaleString("en-IN")} active users right now.`,
            { value: m, activeUsers: count },
          );
        }
      }

      const fresh = await UsersModel.find({ createdAt: { $gt: lastSeen } }, { number: 1, name: 1, createdAt: 1 })
        .sort({ createdAt: 1 }).limit(100).lean();
      for (const s of fresh) {
        lastSeen = s.createdAt > lastSeen ? s.createdAt : lastSeen;
        const number = String(s.number || "").toUpperCase();
        const campus = campusFromRegNo(number);
        await logEvent(
          "new_user",
          "New user",
          `New user: ${number}${s.name ? ` / ${s.name}` : ""}${campus ? `, ${campus}` : ""}`,
          { number, name: s.name || null, campus },
        );
      }
    } catch (err) {
      console.warn("[admin-watch] check failed:", err?.message);
    }
  };
  setTimeout(() => { tick(); setInterval(tick, WATCH_MS); }, 15 * 1000); // let MongoDB connect first
  console.log("[admin-watch] milestone + new-user alerts every 60s (active users = /totalUsers count)");
}

/** Numbers for the admin app's Activity tab. */
export async function getSummary() {
  const today = istDay();
  const [activeUsers, totalRequests, newUsersToday, milestones, devices] = await Promise.all([
    activeUsersCount(),
    LogModel.countDocuments(),
    UsersModel.countDocuments({ createdAt: { $gte: istMidnight() } }),
    AdminEventModel.find({ type: "milestone", day: today }, { data: 1, createdAt: 1 }).sort({ createdAt: 1 }).lean(),
    AdminDeviceModel.countDocuments(),
  ]);
  return {
    today,
    activeUsers,
    dau: activeUsers,
    totalRequests,
    nextMilestone: nextMilestone(activeUsers),
    milestonesToday: milestones.map((e) => ({ value: e.data?.value, at: e.createdAt })),
    newUsersToday,
    history: [],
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
