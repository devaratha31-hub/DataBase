// Routes for DAU tracking and the Bunker admin app.
//
//   POST /activity/ping            public; the student app calls it on open/foreground
//   GET  /admin/summary            today's DAU, milestones, 7-day history
//   GET  /admin/events             event log (?limit=50&before=<ISO date>&type=milestone|new_user)
//   POST /admin/devices            register this admin phone's push token { token, kind, label }
//   DELETE /admin/devices          unregister { token }
//   POST /admin/test-push          send a test push to all admin devices
//   GET  /admin/watcher            attendance watcher: running?, today's sections (checking / done), pushes
//
// /admin/* needs the header `x-admin-key: <ADMIN_KEY env var>`. If ADMIN_KEY is
// not set, the admin routes answer 503 so they are never open by accident.
import crypto from "crypto";
import { Router } from "express";
import mongoose from "mongoose";
import {
  REGD_NO_RE,
  getSummary,
  istDay,
  recordActivity,
  sendAdminPush,
} from "../lib/adminActivity.js";
import { AdminDeviceModel, AdminEventModel } from "../models/AdminActivity.model.js";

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
    const docs = await db.collection("watchstates")
      .find({ $or: [{ date: today }, { checkDate: today }] })
      .project({ marks: 0 })
      .toArray();
    const sections = docs.map((d) => {
      const isToday = d.date === today;
      return {
        id: d._id,
        year: d.year,
        branch: d.branch,
        section: d.section,
        posted: isToday ? d.posted ?? 0 : 0,
        periods: isToday ? d.periods ?? null : null,
        periodsSource: isToday ? d.periodsSource : undefined,
        done: isToday && !!d.done,
        doneAt: isToday ? d.doneAt ?? null : null,
        lastCheckedAt: d.lastCheckedAt ?? null,
        lastOk: d.lastOk ?? null,
        lastWatcher: d.lastWatcher ?? null,
        lastError: d.lastError ?? null,
        pushes: isToday ? (d.pushes || []) : [],
      };
    }).sort((a, b) => (a.done - b.done) || (a.year - b.year) ||
      String(a.branch).localeCompare(String(b.branch)) || String(a.section).localeCompare(String(b.section)));

    const stale = !status?.lastTickAt || Date.now() - new Date(status.lastTickAt).getTime() > 3 * (status.pollMs || 120000);
    res.json({
      success: true,
      today,
      enabled: process.env.WATCHER_ENABLED === "true",
      running: !!status && !stale,
      status: status || null,
      counts: {
        total: sections.length,
        checking: sections.filter((s) => !s.done).length,
        done: sections.filter((s) => s.done).length,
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
