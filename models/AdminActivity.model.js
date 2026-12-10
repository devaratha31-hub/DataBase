// Models behind the admin app: daily active users, first-seen users, milestones,
// the event log the admin app reads, and the admin devices that receive pushes.
import mongoose from "mongoose";

const DAY = 24 * 60 * 60;

// One row per (IST day, student). Its count for a day is that day's DAU.
const DailyActiveSchema = new mongoose.Schema(
  {
    day: { type: String, required: true }, // "YYYY-MM-DD" in Asia/Kolkata
    number: { type: String, required: true },
    campus: { type: String },
  },
  { timestamps: true },
);
DailyActiveSchema.index({ day: 1, number: 1 }, { unique: true });
DailyActiveSchema.index({ createdAt: 1 }, { expireAfterSeconds: 120 * DAY });
export const DailyActiveModel = mongoose.model("DailyActive", DailyActiveSchema);

// Every student the activity ping has ever seen. Insert-once: the insert that
// succeeds is the student's first ping.
const KnownUserSchema = new mongoose.Schema(
  {
    number: { type: String, required: true, unique: true },
    campus: { type: String },
    name: { type: String },
    // false when the student already existed in the legacy `students` collection,
    // so the first deploy doesn't announce ~every existing user as "new".
    brandNew: { type: Boolean, default: true },
  },
  { timestamps: true },
);
export const KnownUserModel = mongoose.model("KnownUser", KnownUserSchema);

// Guards "each milestone fires at most once per day" across restarts and races.
const MilestoneSchema = new mongoose.Schema(
  {
    day: { type: String, required: true },
    value: { type: Number, required: true },
  },
  { timestamps: true },
);
MilestoneSchema.index({ day: 1, value: 1 }, { unique: true });
export const MilestoneModel = mongoose.model("DauMilestone", MilestoneSchema);

// The log the admin app shows.
const AdminEventSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ["milestone", "new_user"], required: true },
    day: { type: String, required: true },
    title: { type: String },
    body: { type: String },
    data: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: true },
);
AdminEventSchema.index({ createdAt: -1 });
AdminEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * DAY });
export const AdminEventModel = mongoose.model("AdminEvent", AdminEventSchema);

// Admin phones that receive the pushes.
const AdminDeviceSchema = new mongoose.Schema(
  {
    token: { type: String, required: true, unique: true },
    kind: { type: String, enum: ["expo", "fcm"], default: "expo" },
    label: { type: String },
  },
  { timestamps: true },
);
export const AdminDeviceModel = mongoose.model("AdminDevice", AdminDeviceSchema);
