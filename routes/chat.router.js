import { Router } from "express";
import { uploadChatImage, uploadFriendAttachment } from "../middleware/multerChat.js";
import { authenticateStudent } from "../middleware/auth.middleware.js";
import {
  getPublicMessages,
  getPublicReplies,
  postPublicMessage,
  postPublicReply,
  togglePublicLike,
  uploadPublicFile,
  deletePublicMessage,
} from "../controllers/publicChat.controller.js";
import {
  getChatProfile,
  updateChatProfile,
  heartbeat,
  goOffline,
  getFriends,
  getFriendRequests,
  sendFriendRequest,
  sendFriendRequestByQr,
  respondFriendRequest,
  getFriendMessages,
  postFriendMessage,
  uploadFriendFile,
  deleteFriendMessage,
  markFriendMessagesRead,
  getBlockedAccounts,
  blockUser,
  unblockUser,
  uploadProfilePicture,
} from "../controllers/friendsChat.controller.js";
import { storePushToken } from "../controllers/push.controller.js";

const chatRouter = Router();

// device token registration (the app posts here from syncPushToken)
chatRouter.post("/push-token", authenticateStudent, storePushToken);

chatRouter.get("/public/messages", getPublicMessages);
chatRouter.get("/public/messages/:messageId/replies", getPublicReplies);
chatRouter.post("/public/messages", authenticateStudent, postPublicMessage);
chatRouter.post("/public/messages/:messageId/replies", authenticateStudent, postPublicReply);
chatRouter.post("/public/messages/:messageId/like", authenticateStudent, togglePublicLike);
chatRouter.delete("/public/messages/:messageId", authenticateStudent, deletePublicMessage);
chatRouter.post("/public/upload", uploadChatImage, authenticateStudent, uploadPublicFile);

chatRouter.get("/profile", authenticateStudent, getChatProfile);
chatRouter.put("/profile", authenticateStudent, updateChatProfile);
chatRouter.post("/profile/picture", uploadChatImage, authenticateStudent, uploadProfilePicture);
chatRouter.post("/heartbeat", authenticateStudent, heartbeat);
chatRouter.post("/offline", authenticateStudent, goOffline);

chatRouter.get("/friends", authenticateStudent, getFriends);
chatRouter.get("/friends/requests", authenticateStudent, getFriendRequests);
chatRouter.post("/friends/request", authenticateStudent, sendFriendRequest);
chatRouter.post("/friends/request/qr", authenticateStudent, sendFriendRequestByQr);
chatRouter.put("/friends/request/:id", authenticateStudent, respondFriendRequest);

chatRouter.get("/blocked", authenticateStudent, getBlockedAccounts);
chatRouter.post("/block", authenticateStudent, blockUser);
chatRouter.delete("/block/:targetNumber", authenticateStudent, unblockUser);

chatRouter.get("/friends/:friendNumber/messages", authenticateStudent, getFriendMessages);
chatRouter.post("/friends/:friendNumber/messages/read", authenticateStudent, markFriendMessagesRead);
chatRouter.post("/friends/:friendNumber/messages", authenticateStudent, postFriendMessage);
chatRouter.delete("/friends/:friendNumber/messages/:messageId", authenticateStudent, deleteFriendMessage);
chatRouter.post("/friends/upload", uploadFriendAttachment, authenticateStudent, uploadFriendFile);

export default chatRouter;
