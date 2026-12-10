import mongoose from "mongoose";

const PublicMessageSchema = new mongoose.Schema(
  {
    senderNumber: {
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
    storagePath: {
      type: String,
      default: null,
    },
    parentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PublicMessage",
      default: null,
      index: true,
    },
  },
  { timestamps: true }
);

PublicMessageSchema.index({ createdAt: -1 });
PublicMessageSchema.index({ createdAt: 1 }, { expireAfterSeconds: 86400 });
PublicMessageSchema.index({ parentId: 1, createdAt: 1 });

const PublicMessageModel = mongoose.model("PublicMessage", PublicMessageSchema);
export default PublicMessageModel;
