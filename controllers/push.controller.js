// Push plumbing controllers (SETUP ONLY — no attendance-change detection here).
import UsersModel from "../models/UsersModel.js";
import { sendToTokens } from "../lib/push.js";

const norm = (n) => (n || "").toString().trim().toUpperCase();

/**
 * POST /chat/push-token   (authenticateStudent sets req.student)
 * Body: { token }  — stores the device token on the student (deduped).
 */
export async function storePushToken(req, res) {
  try {
    const token = (req.body?.token || "").toString().trim();
    if (!token) return res.status(400).json({ success: false, message: "token is required" });
    // One phone = one student: the phone belongs to whoever logged in on it last, so take this
    // token off every other student first (switching accounts, with or without logging out).
    await UsersModel.updateMany(
      { _id: { $ne: req.student._id }, pushTokens: token },
      { $pull: { pushTokens: token } },
    );
    await UsersModel.updateOne({ _id: req.student._id }, { $addToSet: { pushTokens: token } });
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

/** Remove invalid tokens FCM reported (call after a send). */
export async function pruneTokens(invalidTokens) {
  if (!invalidTokens?.length) return;
  await UsersModel.updateMany(
    { pushTokens: { $in: invalidTokens } },
    { $pull: { pushTokens: { $in: invalidTokens } } },
  );
}

/**
 * POST /push/section
 * Body: { year, branch, section, title, body, data? }
 * Sends one notification to every student in a section. This is the PLUMBING the
 * attendance watcher will call once a period is detected as posted — the detection
 * itself lives in scripts/attendance-watcher.js (a stub for now).
 */
export async function pushToSection(req, res) {
  try {
    const { year, branch, section, title, body, data } = req.body || {};
    if (!year || !branch || !section || !title || !body) {
      return res.status(400).json({ success: false, message: "year, branch, section, title, body required" });
    }
    const members = await UsersModel.find(
      { study_year: Number(year), resolved_branch: branch, section },
      { pushTokens: 1 },
    );
    const tokens = members.flatMap((m) => (Array.isArray(m.pushTokens) ? m.pushTokens : []));
    const result = await sendToTokens(tokens, { title, body, data });
    await pruneTokens(result.invalidTokens);
    return res.json({ success: true, recipients: members.length, ...result });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}
