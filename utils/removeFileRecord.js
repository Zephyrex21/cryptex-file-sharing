import mongoose from "mongoose";
import Folder from "../models/Folder.js";
import { enqueueStorageCleanup, finishStorageCleanup } from "./storageCleanup.js";

// Authorized callers only. A durable cleanup job commits atomically with
// metadata deletion, then storage removal runs outside the transaction.
export async function removeFileRecord(file, bucket = process.env.SUPABASE_BUCKET || "cloudvault-files", { moderator = false } = {}) {
  const storagePath = file.filePath || file.cloudinaryId;
  let jobId;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      if (file.folderId) {
        await Folder.findByIdAndUpdate(file.folderId, { $pull: { files: file._id } }, { session });
      }
      if (storagePath) jobId = await enqueueStorageCleanup(bucket, storagePath, session, file.fileSize);
      await file.deleteOne({ session });
      if (moderator) await mongoose.connection.collection("moderation_audit").insertOne({
        event: "moderator_delete", itemId: String(file._id), at: new Date(),
      }, { session });
    });
  } finally { await session.endSession(); }

  const storageRemoved = storagePath
    ? await finishStorageCleanup(jobId, bucket, storagePath)
    : file.itemType === "link";
  if (!storageRemoved) console.warn(`Storage cleanup pending for file ${file._id}`);
  return { storageRemoved };
}
