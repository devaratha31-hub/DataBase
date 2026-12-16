// Routes for DAU tracking and the Bunker admin app.
//
//   POST /activity/ping            public; the student app calls it on open/foreground
//   GET  /admin/summary            today's DAU, milestones, 7-day history
//   GET  /admin/new-users          students created today (IST) with their details
//   GET  /admin/events             event log (?limit=50&before=<ISO date>&type=milestone|new_user)
//   POST /admin/devices            register this admin phone's push token { token, kind, label }
//   DELETE /admin/devices          unregister { token }
//   POST /admin/test-push          send a test push to all admin devices
//   GET  /admin/watcher            attendance watcher: running?, every section today (checking / done /
//                                  stopped = not checked for 3+ rounds during hours), pushes
//
// /admin/* needs the header `x-admin-key: <ADMIN_KEY env var>`. If ADMIN_KEY is
// not set, the admin routes answer 503 so they are never open by accident.
import crypto from "crypto";
import { Router } from "express";
import mongoose from "mongoose";
import UsersModel from "../models/UsersModel.js";
import {
  REGD_NO_RE,
  getSummary,
  istDay,
  istMidnight,
  recordActivity,
  sendAdminPush,
  startAdminWatch,
} from "../lib/adminActivity.js";
import { AdminDeviceModel, AdminEventModel } from "../models/AdminActivity.model.js";

// Milestone (active users = /totalUsers count) and new-user alerts for the admin app.
startAdminWatch();

export const activityRouter = Router();
export const adminRouter = Router();

const CAMPUSES = new Set(["VIIT", "VIEW", "PHARMA"]);

activityRouter.post("/ping", async (req, res) => {
  try {
    const number = (req.body?.redgNo ?? "").toString().trim().toUpperCase();
    if (!REGD_NO_RE.test(number)) {
      return res.status(400).json({ success: false, message: "invalid redgNo" });
    }
    const campusRaw = (req.body?.campus ?? "").toString().trim().toUpperCase();
    const campus = CAMPUSES.has(campusRaw) ? campusRaw : undefined;
    const name = (req.body?.name ?? "").toString().trim().slice(0, 80) || undefined;
    const result = await recordActivity({ number, campus, name });
    return res.json({ success: true, ...result });
  } catch (err) {
    console.error("[activity] ping failed:", err);
    return res.status(500).json({ success: false, message: "ping failed" });
  }
});

function requireAdmin(req, res, next) {
  const expected = (process.env.ADMIN_KEY || "").trim();
  if (!expected) {
    return res.status(503).json({ success: false, message: "ADMIN_KEY is not configured on the server" });
  }
  const given = (req.headers["x-admin-key"] || "").toString();
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  if (!crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ success: false, message: "Unauthorized" });
  }
  next();
}

adminRouter.use(requireAdmin);

adminRouter.get("/summary", async (req, res, next) => {
  try {
    res.json({ success: true, ...(await getSummary(7)) });
  } catch (err) {
    next(err);
  }
});

// Students created today (IST) from the existing `students` collection — read-only.
adminRouter.get("/new-users", async (req, res, next) => {
  try {
    const since = istMidnight();
    const users = await UsersModel.find(
      { createdAt: { $gte: since } },
      { number: 1, name: 1, branch: 1, year: 1, gender: 1, attendance: 1, section: 1, resolved_branch: 1, study_year: 1, createdAt: 1 },
    ).sort({ createdAt: -1 }).limit(500).lean();
    res.json({ success: true, today: istDay(), count: users.length, users });
  } catch (err) {
    next(err);
  }
});

adminRouter.get("/events", async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    const filter = {};
    if (req.query.type === "milestone" || req.query.type === "new_user") filter.type = req.query.type;
    if (req.query.before) {
      const before = new Date(req.query.before);
      if (!Number.isNaN(before.getTime())) filter.createdAt = { $lt: before };
    }
    const events = await AdminEventModel.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
    res.json({ success: true, events, hasMore: events.length === limit });
  } catch (err) {
    next(err);
  }
});

// Attendance watcher status: is it running, and for today which sections are still being
// checked vs fully posted (and therefore skipped).
adminRouter.get("/watcher", async (req, res, next) => {
  try {
    const db = mongoose.connection.db;
    const today = istDay();
    const status = await db.collection("watcherstatus").findOne({ _id: "status" });
    const pollMs = status?.pollMs || 120000;
    const activeStart = status?.activeStart ?? 8;
    const activeEnd = status?.activeEnd ?? 24;
    const istParts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
    const istHour = Number(istParts.find((p) => p.type === "hour").value);
    const istMinuteOfDay = istHour * 60 + Number(istParts.find((p) => p.type === "minute").value);
    const isSunday = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short" }).format(new Date()) === "Sun";
    const inWindow = !isSunday && istHour >= activeStart && istHour < activeEnd; // no polling on Sundays
    const minsSinceOpen = istMinuteOfDay - activeStart * 60;
    // A section counts as "stopped" when, during watcher hours, it isn't fully posted and hasn't
    // been checked for more than 3 rounds. 2 minutes of grace after the window opens, so the
    // first round of the day can finish before everything shows as stopped.
    const STOP_AFTER_MS = 3 * pollMs;

    // Every section the watcher should poll (same grouping it uses), so a section that was
    // never checked today still shows up.
    // Years the watcher is told to skip (e.g. 2nd years) are left out, so they never show as stopped.
    const skipYears = (status?.skipYears || []).flatMap((y) => [String(y), Number(y)]);
    const groups = await db.collection("students").aggregate([
      { $match: { section: { $nin: [null, ""] }, password: { $nin: [null, ""] }, study_year: { $nin: skipYears } } },
      { $group: { _id: { y: "$study_year", b: "$resolved_branch", s: "$section" }, members: { $sum: 1 } } },
    ]).toArray();
    const docs = await db.collection("watchstates").find({}).project({ marks: 0 }).toArray();
    const byId = new Map(docs.map((d) => [d._id, d]));
    const now = Date.now();

    const sections = groups.map((g) => {
      const id = `${g._id.y}|${g._id.b}|${g._id.s}`;
      const d = byId.get(id) || {};
      const isToday = d.date === today;
      const checkedToday = d.checkDate === today;
      const done = isToday && !!d.done;
      const lastCheckedAt = checkedToday ? d.lastCheckedAt ?? null : null;
      const sinceCheck = lastCheckedAt ? now - new Date(lastCheckedAt).getTime() : null;
      const stopped = inWindow && !done && minsSinceOpen > STOP_AFTER_MS / 60000 + 2 &&
        (sinceCheck == null || sinceCheck > STOP_AFTER_MS);
      return {
        id,
        year: g._id.y,
        branch: g._id.b,
        section: g._id.s,
        members: g.members,
        posted: isToday ? d.posted ?? 0 : 0,
        periods: isToday ? d.periods ?? null : null,
        periodsSource: isToday ? d.periodsSource : undefined,
        done,
        doneAt: isToday ? d.doneAt ?? null : null,
        lastCheckedAt,
        lastOk: checkedToday ? d.lastOk ?? null : null,
        lastWatcher: checkedToday ? d.lastWatcher ?? null : null,
        lastError: checkedToday ? d.lastError ?? null : null,
        neverChecked: !checkedToday,
        stopped,
        pushes: isToday ? (d.pushes || []) : [],
      };
    }).sort((a, b) => (b.stopped - a.stopped) || (a.done - b.done) || (a.year - b.year) ||
      String(a.branch).localeCompare(String(b.branch)) || String(a.section).localeCompare(String(b.section)));

    const stale = !status?.lastTickAt || Date.now() - new Date(status.lastTickAt).getTime() > 3 * pollMs;
    res.json({
      success: true,
      skipYears: status?.skipYears || [],
      today,
      enabled: process.env.WATCHER_ENABLED === "true",
      running: !!status && !stale,
      inWindow,
      status: status || null,
      counts: {
        total: sections.length,
        checking: sections.filter((s) => !s.done && !s.stopped).length,
        done: sections.filter((s) => s.done).length,
        stopped: sections.filter((s) => s.stopped).length,
        failing: sections.filter((s) => s.lastOk === false && !s.done).length,
        pushesToday: sections.reduce((n, s) => n + s.pushes.length, 0),
      },
      sections,
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/devices", async (req, res, next) => {
  try {
    const token = (req.body?.token ?? "").toString().trim();
    const kind = req.body?.kind === "fcm" ? "fcm" : "expo";
    const label = (req.body?.label ?? "").toString().slice(0, 80) || undefined;
    if (!token) return res.status(400).json({ success: false, message: "token is required" });
    await AdminDeviceModel.updateOne({ token }, { $set: { kind, label } }, { upsert: true });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete("/devices", async (req, res, next) => {
  try {
    const token = (req.body?.token ?? "").toString().trim();
    await AdminDeviceModel.deleteOne({ token });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/test-push", async (req, res, next) => {
  try {
    const result = await sendAdminPush({
      title: "Bunker Admin",
      body: "Test notification: pushes are working.",
      data: { type: "test" },
    });
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});
