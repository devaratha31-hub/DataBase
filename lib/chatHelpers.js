import ChatProfileModel from "../models/ChatProfile.model.js";
import FriendshipModel from "../models/Friendship.model.js";
import BlockModel from "../models/Block.model.js";
import UsersModel from "../models/UsersModel.js";

export function normalizeRegNo(value) {
  return value?.toString().trim().toUpperCase() ?? "";
}

export function friendRoomId(a, b) {
  const sorted = [normalizeRegNo(a), normalizeRegNo(b)].sort();
  return `friend:${sorted[0]}:${sorted[1]}`;
}

export async function getOrCreateProfile(number) {
  const normalized = normalizeRegNo(number);
  let profile = await ChatProfileModel.findOne({ number: normalized });
  if (!profile) {
    profile = await ChatProfileModel.create({ number: normalized });
  }
  return profile;
}

export async function getProfilePictureMap(regNumbers) {
  const numbers = [...new Set(regNumbers.map(normalizeRegNo).filter(Boolean))];
  if (!numbers.length) return {};

  const users = await UsersModel.find({ number: { $in: numbers } })
    .select("number profilePictureUrl")
    .lean();

  return Object.fromEntries(
    users.map((user) => [user.number, user.profilePictureUrl ?? null])
  );
}

export async function listFriendNumbers(redgNo) {
  const n = normalizeRegNo(redgNo);
  if (!n) return [];
  const rows = await FriendshipModel.find({
    $or: [{ userA: n }, { userB: n }],
  }).lean();
  return rows.map((f) => (f.userA === n ? f.userB : f.userA));
}

export async function areFriends(userA, userB) {
  const a = normalizeRegNo(userA);
  const b = normalizeRegNo(userB);
  if (a === b) return false;

  const friendship = await FriendshipModel.findOne({
    $or: [
      { userA: a, userB: b },
      { userA: b, userB: a },
    ],
  });
  return Boolean(friendship);
}

export async function isBlocked(blockerNumber, blockedNumber) {
  const blocker = normalizeRegNo(blockerNumber);
  const blocked = normalizeRegNo(blockedNumber);
  if (!blocker || !blocked || blocker === blocked) return false;

  const row = await BlockModel.findOne({ blockerNumber: blocker, blockedNumber: blocked }).lean();
  return Boolean(row);
}

export async function isBlockedEitherWay(userA, userB) {
  const a = normalizeRegNo(userA);
  const b = normalizeRegNo(userB);
  if (!a || !b || a === b) return false;

  const row = await BlockModel.findOne({
    $or: [
      { blockerNumber: a, blockedNumber: b },
      { blockerNumber: b, blockedNumber: a },
    ],
  }).lean();
  return Boolean(row);
}

export async function canMessage(senderNumber, receiverNumber) {
  if (!(await areFriends(senderNumber, receiverNumber))) return false;
  return !(await isBlockedEitherWay(senderNumber, receiverNumber));
}

export function buildQrPayload(number) {
  return `BUNKER:FRIEND:${normalizeRegNo(number)}`;
}

export function parseQrPayload(payload) {
  if (!payload || typeof payload !== "string") return null;
  const trimmed = payload.trim();
  if (!trimmed.startsWith("BUNKER:FRIEND:")) return null;
  const regNo = normalizeRegNo(trimmed.replace("BUNKER:FRIEND:", ""));
  return regNo || null;
}
