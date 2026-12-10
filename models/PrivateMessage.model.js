import mongoose from "mongoose";

const PrivateMessageSchema = new mongoose.Schema(
  {
    chatType: {
      type: String,
      enum: ["friend"],
      required: true,
    },
    roomId: {
      type: String,
      required: true,
    },
    senderNumber: {
      type: String,
      required: true,
      uppercase: true,
    },
    receiverNumber: {
      type: String,
      required: true,
      uppercase: true,
    },
    text: {
      type: String,
      default: "",
    },
    fileUrl: {
      type: String,
      default: null,
    },
    fileName: {
      type: String,
      default: null,
    },
    fileType: {
      type: String,
      default: null,
    },
    replyToId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PrivateMessage",
      default: null,
    },
    deliveredAt: {
      type: Date,
      default: null,
    },
    readAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

PrivateMessageSchema.index({ roomId: 1, createdAt: -1 });
PrivateMessageSchema.index({ createdAt: 1 }, { expireAfterSeconds: 86400 });

const PrivateMessageModel = mongoose.model("PrivateMessage", PrivateMessageSchema);
export default PrivateMessageModel;
