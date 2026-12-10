import mongoose from "mongoose";

const FriendRequestSchema = new mongoose.Schema(
  {
    fromNumber: {
      type: String,
      required: true,
      uppercase: true,
    },
    toNumber: {
      type: String,
      required: true,
      uppercase: true,
    },
    status: {
      type: String,
      enum: ["pending", "accepted", "rejected"],
      default: "pending",
    },
  },
  { timestamps: true }
);

FriendRequestSchema.index({ fromNumber: 1, toNumber: 1 }, { unique: true });

const FriendRequestModel = mongoose.model("FriendRequest", FriendRequestSchema);
export default FriendRequestModel;
