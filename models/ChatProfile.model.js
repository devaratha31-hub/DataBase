import mongoose from "mongoose";

const ChatProfileSchema = new mongoose.Schema(
  {
    number: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
    },
    isPrivate: {
      type: Boolean,
      default: false,
    },
    isOnline: {
      type: Boolean,
      default: false,
    },
    lastSeen: {
      type: Date,
      default: Date.now,
    },
    profilePictureUrl: {
      type: String,
      default: null,
    },
  },
  { timestamps: true }
);

const ChatProfileModel = mongoose.model("ChatProfile", ChatProfileSchema);
export default ChatProfileModel;
