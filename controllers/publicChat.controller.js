import mongoose from "mongoose";
import PublicMessageModel from "../models/PublicMessage.model.js";
import PublicLikeModel from "../models/PublicLike.model.js";
import uploadChatFile from "../lib/uploadChatFile.js";
import { getOrCreateProfile, getProfilePictureMap } from "../lib/chatHelpers.js";
import {
  publicFeedCutoff,
  purgeExpiredPublicMessages,
  removePublicMessageStorage,
} from "../lib/purgePublicMessages.js";
import { broadcastChat } from "../lib/chatRooms.js";

async function findTopLevelPost(messageId) {
  if (!mongoose.Types.ObjectId.isValid(messageId)) return null;
  const post = await PublicMessageModel.findOne({
    _id: new mongoose.Types.ObjectId(messageId),
    createdAt: { $gte: publicFeedCutoff() },
  });
  if (!post || post.parentId) return null;
  return post;
}

function serializeMessage(doc) {
  if (!doc) return doc;
  const plain = typeof doc.toObject === "function" ? doc.toObject() : doc;
  return {
    ...plain,
    _id: String(plain._id),
    parentId: plain.parentId ? String(plain.parentId) : null,
    likeCount: plain.likeCount ?? 0,
    likedByMe: Boolean(plain.likedByMe),
  };
}

async function attachLikeMeta(messages, viewerRedgNo) {
  if (!messages.length) return messages;

  const objectIds = messages.map((msg) => msg._id);
  const likeAgg = await PublicLikeModel.aggregate([
    { $match: { messageId: { $in: objectIds } } },
    { $group: { _id: "$messageId", count: { $sum: 1 } } },
  ]);
  const likeMap = Object.fromEntries(
    likeAgg.map((row) => [String(row._id), row.count])
  );

  let likedSet = new Set();
  if (viewerRedgNo) {
    const liked = await PublicLikeModel.find({
      messageId: { $in: objectIds },
      redgNo: viewerRedgNo,
    })
      .select("messageId")
      .lean();
    likedSet = new Set(liked.map((row) => String(row.messageId)));
  }

  return messages.map((msg) => ({
    ...serializeMessage(msg),
    likeCount: likeMap[String(msg._id)] ?? 0,
    likedByMe: likedSet.has(String(msg._id)),
  }));
}

async function attachSenderPhotos(messages) {
  if (!messages.length) return messages;

  const photoMap = await getProfilePictureMap(messages.map((msg) => msg.senderNumber));

  return messages.map((msg) => ({
    ...msg,
    senderProfilePictureUrl: photoMap[msg.senderNumber] ?? null,
  }));
}

export async function loadPublicFeed(viewerRedgNo, page = 1, limit = 30) {
  await purgeExpiredPublicMessages();

  const safePage = Math.max(1, parseInt(page ?? "1", 10));
  const safeLimit = Math.min(50, Math.max(1, parseInt(limit ?? "30", 10)));
  const skip = (safePage - 1) * safeLimit;
  const cutoff = publicFeedCutoff();

  const [messages, total] = await Promise.all([
    PublicMessageModel.find({
      createdAt: { $gte: cutoff },
      $or: [{ parentId: null }, { parentId: { $exists: false } }],
    })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(safeLimit)
      .lean(),
    PublicMessageModel.countDocuments({
      createdAt: { $gte: cutoff },
      $or: [{ parentId: null }, { parentId: { $exists: false } }],
    }),
  ]);

  const parentIds = messages.map((m) => m._id);
  const replyCounts = parentIds.length
    ? await PublicMessageModel.aggregate([
        {
          $match: {
            parentId: { $in: parentIds },
            createdAt: { $gte: cutoff },
          },
        },
        { $group: { _id: "$parentId", count: { $sum: 1 } } },
      ])
    : [];

  const countMap = Object.fromEntries(
    replyCounts.map((row) => [String(row._id), row.count])
  );

  const withCounts = await attachLikeMeta(
    messages.map((msg) => ({
      ...msg,
      replyCount: countMap[String(msg._id)] ?? 0,
    })),
    viewerRedgNo || null
  );

  const withPhotos = await attachSenderPhotos(withCounts);
  return {
    messages: withPhotos.reverse(),
    page: safePage,
    total,
    hasMore: skip + messages.length < total,
  };
}

export async function getPublicMessages(req, res) {
  try {
    const data = await loadPublicFeed(
      (req.query.redgNo ?? "").toString().trim().toUpperCase() || null,
      req.query.page,
      req.query.limit
    );
    return res.status(200).json({ success: true, data });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

function fail(status, message) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

export async function createPublicPost(redgNo, body = {}) {
  await purgeExpiredPublicMessages();
  const { text, fileUrl, fileName, fileType, storagePath } = body;
  if (!text?.trim() && !fileUrl)
    fail(400, "Message text or file is required");

  await getOrCreateProfile(redgNo);
  const message = await PublicMessageModel.create({
    senderNumber: redgNo,
    text: text?.trim() ?? "",
    fileUrl: fileUrl ?? null,
    fileName: fileName ?? null,
    fileType: fileType ?? null,
    storagePath: storagePath ?? null,
    parentId: null,
  });
  const photoMap = await getProfilePictureMap([redgNo]);
  const payload = {
    ...serializeMessage({ ...message.toObject(), replyCount: 0, likeCount: 0, likedByMe: false }),
    senderProfilePictureUrl: photoMap[redgNo] ?? null,
  };
  broadcastChat("public", { t: "post", message: payload });
  return payload;
}

export async function postPublicMessage(req, res) {
  try {
    const payload = await createPublicPost(req.redgNo, req.body);
    return res.status(200).json({
      success: true,
      message: "Posted successfully",
      data: payload,
    });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

export async function getPublicReplies(req, res) {
  try {
    await purgeExpiredPublicMessages();

    const { messageId } = req.params;
    const parent = await findTopLevelPost(messageId);

    if (!parent) {
      return res.status(404).json({ success: false, message: "Post not found" });
    }

    const cutoff = publicFeedCutoff();
    const replies = await PublicMessageModel.find({
      parentId: parent._id,
      createdAt: { $gte: cutoff },
    })
      .sort({ createdAt: 1 })
      .lean();

    const withPhotos = await attachSenderPhotos(replies.map(serializeMessage));

    return res.status(200).json({
      success: true,
      data: {
        replies: withPhotos,
        total: replies.length,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

export async function createPublicReply(redgNo, messageId, text) {
  await purgeExpiredPublicMessages();
  if (!text?.trim())
    fail(400, "Reply text is required");
  const parent = await findTopLevelPost(messageId);
  if (!parent)
    fail(404, "Post not found");
  await getOrCreateProfile(redgNo);
  const reply = await PublicMessageModel.create({
    senderNumber: redgNo,
    text: text.trim(),
    parentId: parent._id,
  });
  const photoMap = await getProfilePictureMap([redgNo]);
  const payload = {
    ...serializeMessage(reply),
    senderProfilePictureUrl: photoMap[redgNo] ?? null,
  };
  broadcastChat("public", { t: "reply", parentId: String(parent._id), reply: payload });
  return { parentId: String(parent._id), reply: payload };
}

export async function postPublicReply(req, res) {
  try {
    const data = await createPublicReply(req.redgNo, req.params.messageId, req.body?.text);
    return res.status(200).json({ success: true, message: "Reply posted", data: data.reply });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

export async function togglePublicLikeFor(redgNo, messageId) {
  await purgeExpiredPublicMessages();
  const parent = await findTopLevelPost(messageId);
  if (!parent)
    fail(404, "Post not found");
  const existing = await PublicLikeModel.findOne({ messageId: parent._id, redgNo });
  let liked;
  if (existing) {
    await existing.deleteOne();
    liked = false;
  } else {
    await PublicLikeModel.create({ messageId: parent._id, redgNo });
    liked = true;
  }
  const likeCount = await PublicLikeModel.countDocuments({ messageId: parent._id });
  const payload = { messageId: String(parent._id), likeCount, by: redgNo, liked };
  broadcastChat("public", { t: "like", ...payload });
  return payload;
}

export async function togglePublicLike(req, res) {
  try {
    const data = await togglePublicLikeFor(req.redgNo, req.params.messageId);
    return res.status(200).json({ success: true, data: { liked: data.liked, likeCount: data.likeCount } });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

export async function deletePublicMessageFor(redgNo, messageId) {
  if (!mongoose.Types.ObjectId.isValid(messageId))
    fail(400, "Invalid message id");
  const cutoff = publicFeedCutoff();
  const message = await PublicMessageModel.findOne({
    _id: new mongoose.Types.ObjectId(messageId),
    createdAt: { $gte: cutoff },
  });
  if (!message)
    fail(404, "Message not found");
  if (message.senderNumber !== redgNo)
    fail(403, "You can only delete your own posts");
  const parentId = message.parentId ? String(message.parentId) : null;
  if (!message.parentId) {
    const replies = await PublicMessageModel.find({ parentId: message._id }).lean();
    await Promise.all(replies.map((reply) => removePublicMessageStorage(reply)));
    await PublicMessageModel.deleteMany({ parentId: message._id });
    await PublicLikeModel.deleteMany({ messageId: message._id });
  } else {
    await PublicLikeModel.deleteMany({ messageId: message._id });
  }
  await removePublicMessageStorage(message);
  await message.deleteOne();
  const payload = { deletedId: messageId, parentId };
  broadcastChat("public", { t: "delete", ...payload });
  return payload;
}

export async function deletePublicMessage(req, res) {
  try {
    const data = await deletePublicMessageFor(req.redgNo, req.params.messageId);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

export async function uploadPublicFile(req, res) {
  try {
    const file = req.file;
    if (!file) {
      return res.status(400).json({ success: false, message: "No file provided" });
    }

    if (!file.mimetype?.startsWith("image/") || file.mimetype === "application/octet-stream") {
      const name = (file.originalname || "").toLowerCase();
      if (name.endsWith(".png")) file.mimetype = "image/png";
      else if (name.endsWith(".webp")) file.mimetype = "image/webp";
      else file.mimetype = "image/jpeg";
    }

    const uploaded = await uploadChatFile(file);
    return res.status(200).json({
      success: true,
      data: uploaded,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}
