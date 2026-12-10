import PublicMessageModel from "../models/PublicMessage.model.js";
import PublicLikeModel from "../models/PublicLike.model.js";
import PrivateMessageModel from "../models/PrivateMessage.model.js";
import supabaseAdmin from "../config/supabaseAdmin.js";

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const BUCKET = "AttendanceTracker";

export function publicFeedCutoff() {
  return new Date(Date.now() - TWENTY_FOUR_HOURS_MS);
}

function storagePathFromUrl(fileUrl) {
  if (!fileUrl || typeof fileUrl !== "string") return null;
  const marker = `/object/public/${BUCKET}/`;
  const idx = fileUrl.indexOf(marker);
  if (idx === -1) return null;
  return decodeURIComponent(fileUrl.slice(idx + marker.length).split("?")[0]);
}

async function removeStorageFile(storagePath) {
  if (!storagePath) return;
  const { error } = await supabaseAdmin.storage.from(BUCKET).remove([storagePath]);
  if (error) {
    console.warn("Failed to delete public feed file:", storagePath, error.message);
  }
}

export async function removePublicMessageStorage(message) {
  if (!message) return;
  await removeStorageFile(message.storagePath ?? storagePathFromUrl(message.fileUrl));
}

export async function purgeExpiredPublicMessages() {
  const cutoff = publicFeedCutoff();
  const expired = await PublicMessageModel.find({ createdAt: { $lt: cutoff } }).lean();

  await Promise.all(
    expired.map((msg) => removeStorageFile(msg.storagePath ?? storagePathFromUrl(msg.fileUrl)))
  );

  const expiredIds = expired.map((msg) => msg._id);

  if (expiredIds.length) {
    await PublicLikeModel.deleteMany({ messageId: { $in: expiredIds } });
  }

  const result = await PublicMessageModel.deleteMany({ createdAt: { $lt: cutoff } });
  return result.deletedCount ?? 0;
}

export async function purgeExpiredPrivateMessages() {
  const cutoff = publicFeedCutoff();
  const expired = await PrivateMessageModel.find({ createdAt: { $lt: cutoff } }).lean();
  await Promise.all(
    expired.map((msg) => removeStorageFile(msg.storagePath ?? storagePathFromUrl(msg.fileUrl)))
  );
  const result = await PrivateMessageModel.deleteMany({ createdAt: { $lt: cutoff } });
  return result.deletedCount ?? 0;
}

export async function purgeExpiredChatMessages() {
  const pub = await purgeExpiredPublicMessages();
  const priv = await purgeExpiredPrivateMessages();
  return pub + priv;
}
