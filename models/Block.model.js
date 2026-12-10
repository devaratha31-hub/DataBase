import mongoose from "mongoose";

const BlockSchema = new mongoose.Schema(
  {
    blockerNumber: {
      type: String,
      required: true,
      uppercase: true,
    },
    blockedNumber: {
      type: String,
      required: true,
      uppercase: true,
    },
  },
  { timestamps: true }
);

BlockSchema.index({ blockerNumber: 1, blockedNumber: 1 }, { unique: true });
BlockSchema.index({ blockerNumber: 1 });

export default mongoose.model("Block", BlockSchema);
