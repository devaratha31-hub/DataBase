import mongoose from "mongoose";

const PublicLikeSchema = new mongoose.Schema(
  {
    messageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PublicMessage",
      required: true,
      index: true,
    },
    redgNo: {
      type: String,
      required: true,
      uppercase: true,
    },
  },
  { timestamps: true }
);

PublicLikeSchema.index({ messageId: 1, redgNo: 1 }, { unique: true });
PublicLikeSchema.index({ createdAt: 1 }, { expireAfterSeconds: 86400 });

const PublicLikeModel = mongoose.model("PublicLike", PublicLikeSchema);
export default PublicLikeModel;
