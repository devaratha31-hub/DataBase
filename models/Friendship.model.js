import mongoose from "mongoose";

const FriendshipSchema = new mongoose.Schema(
  {
    userA: {
      type: String,
      required: true,
      uppercase: true,
    },
    userB: {
      type: String,
      required: true,
      uppercase: true,
    },
  },
  { timestamps: true }
);

FriendshipSchema.index({ userA: 1, userB: 1 }, { unique: true });
FriendshipSchema.index({ userA: 1 });
FriendshipSchema.index({ userB: 1 });

const FriendshipModel = mongoose.model("Friendship", FriendshipSchema);
export default FriendshipModel;
