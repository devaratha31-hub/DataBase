import ChatProfileModel from "../models/ChatProfile.model.js";
import FriendRequestModel from "../models/FriendRequest.model.js";
import FriendshipModel from "../models/Friendship.model.js";
import PrivateMessageModel from "../models/PrivateMessage.model.js";
import BlockModel from "../models/Block.model.js";
import UsersModel from "../models/UsersModel.js";
import mongoose from "mongoose";
import uploadChatFile from "../lib/uploadChatFile.js";
import {
  areFriends,
  buildQrPayload,
  friendRoomId,
  getOrCreateProfile,
  getProfilePictureMap,
  isBlocked,
  isBlockedEitherWay,
  listFriendNumbers,
  normalizeRegNo,
  parseQrPayload,
} from "../lib/chatHelpers.js";
import { broadcastChat, isUserConnected, isUserInRoom, sendToUser } from "../lib/chatRooms.js";
import { publicFeedCutoff, purgeExpiredPrivateMessages } from "../lib/purgePublicMessages.js";

const ONLINE_TTL_MS = 2 * 60 * 1000;

function isEffectivelyOnline(profile) {
  if (!profile?.isOnline) return false;
  if (!profile.lastSeen) return false;
  return Date.now() - new Date(profile.lastSeen).getTime() < ONLINE_TTL_MS;
}

function serializeProfile(profile, profilePictureUrl) {
  return {
    number: profile.number,
    isPrivate: profile.isPrivate,
    isOnline: isEffectivelyOnline(profile),
    lastSeen: profile.lastSeen ?? null,
    profilePictureUrl: profilePictureUrl ?? null,
    qrPayload: buildQrPayload(profile.number),
  };
}

function summarizeReply(doc) {
  if (!doc) return null;
  return {
    _id: String(doc._id),
    senderNumber: doc.senderNumber,
    text: doc.text ?? "",
    fileName: doc.fileName ?? null,
    fileType: doc.fileType ?? null,
    fileUrl: doc.fileUrl ?? null,
  };
}

async function enrichPrivateMessages(messages) {
  const replyIds = messages.map((msg) => msg.replyToId).filter(Boolean);
  let replyMap = {};

  if (replyIds.length) {
    const parents = await PrivateMessageModel.find({ _id: { $in: replyIds } }).lean();
    replyMap = Object.fromEntries(parents.map((row) => [String(row._id), summarizeReply(row)]));
  }

  const photoMap = await getProfilePictureMap(messages.map((msg) => msg.senderNumber));

  return messages.map((msg) => ({
    ...msg,
    _id: String(msg._id),
    replyToId: msg.replyToId ? String(msg.replyToId) : null,
    replyTo: msg.replyToId ? replyMap[String(msg.replyToId)] ?? null : null,
    senderProfilePictureUrl: photoMap[msg.senderNumber] ?? null,
    deliveredAt: msg.deliveredAt ?? null,
    readAt: msg.readAt ?? null,
  }));
}

function normalizeUploadedMime(file) {
  if (!file.mimetype || file.mimetype === "application/octet-stream") {
    const name = (file.originalname || "").toLowerCase();
    if (name.endsWith(".png")) file.mimetype = "image/png";
    else if (name.endsWith(".webp")) file.mimetype = "image/webp";
    else if (/\.(jpe?g|heic|heif)$/i.test(name)) file.mimetype = "image/jpeg";
    else if (name.endsWith(".pdf")) file.mimetype = "application/pdf";
    else if (name.endsWith(".docx")) {
      file.mimetype = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    } else if (name.endsWith(".doc")) file.mimetype = "application/msword";
    else if (name.endsWith(".xlsx")) {
      file.mimetype = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    } else if (name.endsWith(".xls")) file.mimetype = "application/vnd.ms-excel";
    else if (name.endsWith(".txt")) file.mimetype = "text/plain";
    else if (!file.mimetype?.startsWith("image/")) file.mimetype = "application/octet-stream";
    else file.mimetype = "image/jpeg";
  }
}

export async function getChatProfile(req, res) {
  try {
    const profile = await getOrCreateProfile(req.redgNo);
    const photoMap = await getProfilePictureMap([req.redgNo]);
    return res.status(200).json({
      success: true,
      data: serializeProfile(profile, photoMap[req.redgNo]),
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

export async function updateChatProfile(req, res) {
  try {
    const { isPrivate } = req.body;
    const profile = await getOrCreateProfile(req.redgNo);

    if (typeof isPrivate === "boolean") {
      profile.isPrivate = isPrivate;
    }
    await profile.save();

    const photoMap = await getProfilePictureMap([req.redgNo]);
    return res.status(200).json({
      success: true,
      message: "Profile updated",
      data: serializeProfile(profile, photoMap[req.redgNo]),
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

export async function uploadProfilePicture(req, res) {
  try {
    const file = req.file;
    if (!file) {
      return res.status(400).json({ success: false, message: "No file provided" });
    }

    normalizeUploadedMime(file);
    if (!file.mimetype?.startsWith("image/")) {
      return res.status(400).json({ success: false, message: "Profile picture must be an image" });
    }

    const uploaded = await uploadChatFile(file, { folder: "bunker/profile" });

    const user = await UsersModel.findOneAndUpdate(
      { number: req.redgNo },
      { profilePictureUrl: uploaded.previewLink },
      { new: true }
    );

    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    return res.status(200).json({
      success: true,
      message: "Profile picture updated",
      data: { profilePictureUrl: user.profilePictureUrl },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function unreadCountsFor(redgNo) {
  const rows = await PrivateMessageModel.aggregate([
    { $match: { chatType: "friend", receiverNumber: redgNo, readAt: null, createdAt: { $gte: publicFeedCutoff() } } },
    { $group: { _id: "$senderNumber", n: { $sum: 1 } } },
  ]);
  return Object.fromEntries(rows.map((row) => [row._id, row.n]));
}

async function lastMessagesFor(redgNo) {
  const rows = await PrivateMessageModel.aggregate([
    {
      $match: {
        chatType: "friend",
        createdAt: { $gte: publicFeedCutoff() },
        $or: [{ senderNumber: redgNo }, { receiverNumber: redgNo }],
      },
    },
    { $sort: { createdAt: -1 } },
    {
      $group: {
        _id: {
          $cond: [{ $eq: ["$senderNumber", redgNo] }, "$receiverNumber", "$senderNumber"],
        },
        createdAt: { $first: "$createdAt" },
        text: { $first: "$text" },
        fileName: { $first: "$fileName" },
      },
    },
  ]);
  return Object.fromEntries(rows.map((row) => [row._id, row]));
}

export async function touchLastSeen(redgNo) {
  const profile = await getOrCreateProfile(redgNo);
  profile.isOnline = true;
  profile.lastSeen = new Date();
  await profile.save();
}

export async function setChatPresence(redgNo, isOnline) {
  const profile = await getOrCreateProfile(redgNo);
  profile.isOnline = Boolean(isOnline);
  profile.lastSeen = new Date();
  await profile.save();
  const friends = await listFriendNumbers(profile.number);
  const ev = {
    t: "presence",
    number: profile.number,
    isOnline: profile.isOnline,
    lastSeen: profile.lastSeen,
  };
  for (const friend of friends)
    sendToUser(friend, ev);
}

export async function loadFriendThread(redgNo, friendNumberRaw) {
  const friendNumber = normalizeRegNo(friendNumberRaw);
  if (!(await areFriends(redgNo, friendNumber)))
    fail(403, "Not friends with this user");
  if (await isBlockedEitherWay(redgNo, friendNumber))
    fail(403, "Messaging is blocked with this user");

  const roomId = friendRoomId(redgNo, friendNumber);
  await purgeExpiredPrivateMessages();
  const cutoff = publicFeedCutoff();
  const now = new Date();
  await PrivateMessageModel.updateMany(
    { roomId, chatType: "friend", receiverNumber: redgNo, deliveredAt: null, createdAt: { $gte: cutoff } },
    { $set: { deliveredAt: now } }
  );
  const messages = await PrivateMessageModel.find({ roomId, chatType: "friend", createdAt: { $gte: cutoff } })
    .sort({ createdAt: -1 })
    .limit(80)
    .lean();
  const enriched = await enrichPrivateMessages(messages.reverse());
  const profile = await ChatProfileModel.findOne({ number: friendNumber }).lean();
  const photoMap = await getProfilePictureMap([friendNumber]);
  return {
    messages: enriched,
    roomId,
    presence: {
      number: friendNumber,
      isOnline: isEffectivelyOnline(profile),
      lastSeen: profile?.lastSeen ?? null,
      profilePictureUrl: photoMap[friendNumber] ?? null,
    },
  };
}

export async function markFriendReadFor(redgNo, friendNumberRaw) {
  const friendNumber = normalizeRegNo(friendNumberRaw);
  if (!(await areFriends(redgNo, friendNumber)))
    fail(403, "Not friends with this user");
  if (await isBlockedEitherWay(redgNo, friendNumber))
    fail(403, "Messaging is blocked with this user");

  const roomId = friendRoomId(redgNo, friendNumber);
  const now = new Date();
  const unread = await PrivateMessageModel.find({
    roomId,
    chatType: "friend",
    receiverNumber: redgNo,
    senderNumber: friendNumber,
    readAt: null,
    createdAt: { $gte: publicFeedCutoff() },
  }).select("_id").lean();
  const ids = unread.map((row) => String(row._id));
  if (ids.length) {
    await PrivateMessageModel.updateMany(
      { _id: { $in: unread.map((row) => row._id) } },
      { $set: { readAt: now, deliveredAt: now } }
    );
    const ev = { t: "read", roomId, by: redgNo, at: now, ids };
    broadcastChat(roomId, ev);
    sendToUser(friendNumber, ev);
  }
  sendToUser(redgNo, { t: "unread", from: friendNumber, unread: 0 });
  return { roomId, ids, at: now };
}

export async function heartbeat(req, res) {
  try {
    const profile = await getOrCreateProfile(req.redgNo);
    profile.isOnline = true;
    profile.lastSeen = new Date();
    await profile.save();

    return res.status(200).json({ success: true, data: { isOnline: true } });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

export async function goOffline(req, res) {
  try {
    await ChatProfileModel.updateOne(
      { number: req.redgNo },
      { isOnline: false, lastSeen: new Date() }
    );
    return res.status(200).json({ success: true });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

export async function getFriends(req, res) {
  try {
    const friendships = await FriendshipModel.find({
      $or: [{ userA: req.redgNo }, { userB: req.redgNo }],
    }).lean();

    const friendNumbers = friendships.map((f) =>
      f.userA === req.redgNo ? f.userB : f.userA
    );

    const blocks = await BlockModel.find({
      $or: [
        { blockerNumber: req.redgNo, blockedNumber: { $in: friendNumbers } },
        { blockedNumber: req.redgNo, blockerNumber: { $in: friendNumbers } },
      ],
    }).lean();

    const blockedSet = new Set();
    for (const row of blocks) {
      if (row.blockerNumber === req.redgNo) blockedSet.add(row.blockedNumber);
      if (row.blockedNumber === req.redgNo) blockedSet.add(row.blockerNumber);
    }

    const visibleFriends = friendNumbers.filter((number) => !blockedSet.has(number));

    const profiles = await ChatProfileModel.find({
      number: { $in: visibleFriends },
    }).lean();

    const profileMap = Object.fromEntries(profiles.map((p) => [p.number, p]));
    const photoMap = await getProfilePictureMap(visibleFriends);
    const unreadMap = await unreadCountsFor(req.redgNo);
    const lastMap = await lastMessagesFor(req.redgNo);

    return res.status(200).json({
      success: true,
      data: visibleFriends.map((number) => {
        const profile = profileMap[number];
        const last = lastMap[number];
        const lastText = last?.text?.trim();
        return {
          number,
          isOnline: isEffectivelyOnline(profile),
          lastSeen: profile?.lastSeen ?? null,
          profilePictureUrl: photoMap[number] ?? null,
          unreadCount: unreadMap[number] ?? 0,
          lastMessageAt: last?.createdAt ?? null,
          lastMessage: lastText || last?.fileName || null,
        };
      }).sort((a, b) => {
        const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
        const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
        return tb - ta;
      }),
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

export async function getFriendRequests(req, res) {
  try {
    const [incoming, outgoing] = await Promise.all([
      FriendRequestModel.find({ toNumber: req.redgNo, status: "pending" }).sort({
        createdAt: -1,
      }),
      FriendRequestModel.find({ fromNumber: req.redgNo, status: "pending" }).sort({
        createdAt: -1,
      }),
    ]);

    return res.status(200).json({
      success: true,
      data: { incoming, outgoing },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function createFriendRequest(fromNumber, toNumber) {
  const from = normalizeRegNo(fromNumber);
  const to = normalizeRegNo(toNumber);

  if (from === to) {
    return { error: "You cannot add yourself", status: 400 };
  }

  if (await areFriends(from, to)) {
    return { error: "Already friends", status: 400 };
  }

  if (await isBlockedEitherWay(from, to)) {
    return { error: "Cannot send request to this user", status: 403 };
  }

  const targetProfile = await getOrCreateProfile(to);
  if (targetProfile.isPrivate) {
    return { error: "This account is private and does not accept requests", status: 403 };
  }

  const existing = await FriendRequestModel.findOne({
    $or: [
      { fromNumber: from, toNumber: to },
      { fromNumber: to, toNumber: from },
    ],
  });

  if (existing) {
    if (existing.status === "pending") {
      return { error: "Friend request already exists", status: 400 };
    }
    if (existing.status === "accepted") {
      return { error: "Already friends", status: 400 };
    }
    existing.status = "pending";
    existing.fromNumber = from;
    existing.toNumber = to;
    await existing.save();
    return { request: existing };
  }

  const request = await FriendRequestModel.create({
    fromNumber: from,
    toNumber: to,
    status: "pending",
  });
  return { request };
}

export async function sendFriendRequest(req, res) {
  try {
    const targetNumber = normalizeRegNo(req.body.targetNumber);
    if (!targetNumber) {
      return res.status(400).json({ success: false, message: "Target registration number required" });
    }

    const result = await createFriendRequest(req.redgNo, targetNumber);
    if (result.error) {
      return res.status(result.status).json({ success: false, message: result.error });
    }

    return res.status(200).json({
      success: true,
      message: "Friend request sent",
      data: result.request,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

export async function sendFriendRequestByQr(req, res) {
  try {
    const targetNumber = parseQrPayload(req.body.qrPayload);
    if (!targetNumber) {
      return res.status(400).json({ success: false, message: "Invalid QR code" });
    }

    const result = await createFriendRequest(req.redgNo, targetNumber);
    if (result.error) {
      return res.status(result.status).json({ success: false, message: result.error });
    }

    return res.status(200).json({
      success: true,
      message: "Friend request sent",
      data: result.request,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

export async function respondFriendRequest(req, res) {
  try {
    const { action } = req.body;
    const requestId = req.params.id;

    const request = await FriendRequestModel.findById(requestId);
    if (!request || request.toNumber !== req.redgNo) {
      return res.status(404).json({ success: false, message: "Request not found" });
    }

    if (request.status !== "pending") {
      return res.status(400).json({ success: false, message: "Request already handled" });
    }

    if (action === "accept") {
      request.status = "accepted";
      await request.save();

      const a = request.fromNumber;
      const b = request.toNumber;
      const sorted = [a, b].sort();
      await FriendshipModel.findOneAndUpdate(
        { userA: sorted[0], userB: sorted[1] },
        { userA: sorted[0], userB: sorted[1] },
        { upsert: true, new: true }
      );

      return res.status(200).json({ success: true, message: "Friend request accepted" });
    }

    if (action === "reject") {
      request.status = "rejected";
      await request.save();
      return res.status(200).json({ success: true, message: "Friend request rejected" });
    }

    return res.status(400).json({ success: false, message: "Action must be accept or reject" });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

async function clearRelationship(userA, userB) {
  const a = normalizeRegNo(userA);
  const b = normalizeRegNo(userB);
  const sorted = [a, b].sort();

  await Promise.all([
    FriendshipModel.deleteOne({ userA: sorted[0], userB: sorted[1] }),
    FriendRequestModel.deleteMany({
      $or: [
        { fromNumber: a, toNumber: b },
        { fromNumber: b, toNumber: a },
      ],
    }),
  ]);
}

export async function getBlockedAccounts(req, res) {
  try {
    const rows = await BlockModel.find({ blockerNumber: req.redgNo })
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      data: rows.map((row) => ({ number: row.blockedNumber })),
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

export async function blockUser(req, res) {
  try {
    const targetNumber = normalizeRegNo(req.body.targetNumber);
    if (!targetNumber) {
      return res.status(400).json({ success: false, message: "Target registration number required" });
    }
    if (targetNumber === req.redgNo) {
      return res.status(400).json({ success: false, message: "You cannot block yourself" });
    }

    await getOrCreateProfile(targetNumber);

    await BlockModel.findOneAndUpdate(
      { blockerNumber: req.redgNo, blockedNumber: targetNumber },
      { blockerNumber: req.redgNo, blockedNumber: targetNumber },
      { upsert: true, new: true }
    );

    await clearRelationship(req.redgNo, targetNumber);

    return res.status(200).json({
      success: true,
      message: "User blocked",
      data: { blockedNumber: targetNumber },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

export async function unblockUser(req, res) {
  try {
    const targetNumber = normalizeRegNo(req.params.targetNumber);
    if (!targetNumber) {
      return res.status(400).json({ success: false, message: "Target registration number required" });
    }

    const result = await BlockModel.deleteOne({
      blockerNumber: req.redgNo,
      blockedNumber: targetNumber,
    });

    if (!result.deletedCount) {
      return res.status(404).json({ success: false, message: "User is not blocked" });
    }

    return res.status(200).json({
      success: true,
      message: "User unblocked",
      data: { unblockedNumber: targetNumber },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

export async function getFriendMessages(req, res) {
  try {
    const friendNumber = normalizeRegNo(req.params.friendNumber);
    if (!(await areFriends(req.redgNo, friendNumber))) {
      return res.status(403).json({ success: false, message: "Not friends with this user" });
    }

    if (await isBlockedEitherWay(req.redgNo, friendNumber)) {
      return res.status(403).json({ success: false, message: "Messaging is blocked with this user" });
    }

    const roomId = friendRoomId(req.redgNo, friendNumber);
    const page = Math.max(1, parseInt(req.query.page ?? "1", 10));
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit ?? "30", 10)));
    const skip = (page - 1) * limit;
    const cutoff = publicFeedCutoff();

    const now = new Date();
    await PrivateMessageModel.updateMany(
      {
        roomId,
        chatType: "friend",
        receiverNumber: req.redgNo,
        deliveredAt: null,
        createdAt: { $gte: cutoff },
      },
      { $set: { deliveredAt: now } }
    );

    const fresh = { roomId, chatType: "friend", createdAt: { $gte: cutoff } };
    const [messages, total] = await Promise.all([
      PrivateMessageModel.find(fresh)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      PrivateMessageModel.countDocuments(fresh),
    ]);

    const enriched = await enrichPrivateMessages(messages.reverse());

    return res.status(200).json({
      success: true,
      data: {
        messages: enriched,
        roomId,
        page,
        total,
        hasMore: skip + messages.length < total,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

function fail(status, message) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

export async function createFriendDm(redgNo, friendNumberRaw, body = {}) {
  const friendNumber = normalizeRegNo(friendNumberRaw);
  const { text, fileUrl, fileName, fileType, replyToId } = body;

  if (!text?.trim() && !fileUrl)
    fail(400, "Message text or file required");
  if (!(await areFriends(redgNo, friendNumber)))
    fail(403, "Not friends with this user");
  if (await isBlocked(redgNo, friendNumber))
    fail(403, "You blocked this user. Unblock them from Profile to message again.");
  if (await isBlocked(friendNumber, redgNo))
    fail(403, "You cannot message this user");

  const roomId = friendRoomId(redgNo, friendNumber);
  let parentReplyId = null;
  if (replyToId) {
    if (!mongoose.Types.ObjectId.isValid(replyToId))
      fail(400, "Invalid reply target");
    const parent = await PrivateMessageModel.findOne({
      _id: new mongoose.Types.ObjectId(replyToId),
      roomId,
      chatType: "friend",
    }).lean();
    if (!parent)
      fail(400, "Reply message not found");
    parentReplyId = parent._id;
  }

  const message = await PrivateMessageModel.create({
    chatType: "friend",
    roomId,
    senderNumber: redgNo,
    receiverNumber: friendNumber,
    text: text?.trim() ?? "",
    fileUrl: fileUrl ?? null,
    fileName: fileName ?? null,
    fileType: fileType ?? null,
    replyToId: parentReplyId,
  });
  const now = new Date();
  const watching = isUserInRoom(roomId, friendNumber);
  if (watching || isUserConnected(friendNumber)) {
    message.deliveredAt = now;
    if (watching)
      message.readAt = now;
    await message.save();
  }
  const [enriched] = await enrichPrivateMessages([message.toObject()]);
  const dm = { t: "dm", roomId, message: enriched };
  broadcastChat(roomId, dm);
  sendToUser(friendNumber, dm);
  sendToUser(redgNo, dm);
  if (watching) {
    const ev = { t: "read", roomId, by: friendNumber, at: now, ids: [String(message._id)] };
    broadcastChat(roomId, ev);
    sendToUser(redgNo, ev);
    sendToUser(friendNumber, { t: "unread", from: redgNo, unread: 0 });
  } else {
    const unread = await PrivateMessageModel.countDocuments({
      chatType: "friend",
      receiverNumber: friendNumber,
      senderNumber: redgNo,
      readAt: null,
      createdAt: { $gte: publicFeedCutoff() },
    });
    sendToUser(friendNumber, { t: "unread", from: redgNo, unread });
  }
  return enriched;
}

export async function postFriendMessage(req, res) {
  try {
    const enriched = await createFriendDm(req.redgNo, req.params.friendNumber, req.body);
    return res.status(200).json({ success: true, data: enriched });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

export async function markFriendMessagesRead(req, res) {
  try {
    await markFriendReadFor(req.redgNo, req.params.friendNumber);
    return res.status(200).json({ success: true });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.message });
  }
}

export async function deleteFriendMessage(req, res) {
  try {
    const friendNumber = normalizeRegNo(req.params.friendNumber);
    const { messageId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(messageId)) {
      return res.status(400).json({ success: false, message: "Invalid message id" });
    }

    if (!(await areFriends(req.redgNo, friendNumber))) {
      return res.status(403).json({ success: false, message: "Not friends with this user" });
    }

    if (await isBlockedEitherWay(req.redgNo, friendNumber)) {
      return res.status(403).json({ success: false, message: "Messaging is blocked with this user" });
    }

    const roomId = friendRoomId(req.redgNo, friendNumber);
    const message = await PrivateMessageModel.findById(messageId);

    if (!message || message.roomId !== roomId) {
      return res.status(404).json({ success: false, message: "Message not found" });
    }

    if (message.senderNumber !== req.redgNo) {
      return res.status(403).json({ success: false, message: "You can only delete your own messages" });
    }

    await message.deleteOne();

    broadcastChat(roomId, { t: "dm-delete", roomId, deletedId: messageId });

    return res.status(200).json({
      success: true,
      data: { deletedId: messageId },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

export async function uploadFriendFile(req, res) {
  try {
    const file = req.file;
    if (!file) {
      return res.status(400).json({ success: false, message: "No file provided" });
    }

    normalizeUploadedMime(file);

    const uploaded = await uploadChatFile(file);
    return res.status(200).json({ success: true, data: uploaded });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
}
