import mongoose from "mongoose";
import Folder from "../models/Folder.js";
import supabase from "../config/supabase.js";

// Caller must authorize deletion before invoking this function.
export async function removeFileRecord(file, bucket = process.env.SUPABASE_BUCKET || "cloudvault-files") {
  // Order matters: the DB record goes FIRST, the storage object AFTER. If the
  // transaction fails nothing has been touched (the file is intact and can be
  // retried). The old order removed the bytes first, so a failing transaction
  // left a record pointing at a file that no longer existed — a broken entry.
  // The reverse failure (record gone, object removal fails) only strands an
  // unreferenced object, which is logged and harmless to users.
  const storagePath = file.filePath || file.cloudinaryId;
  let storageRemoved = !storagePath && file.itemType === "link";

  // Pull this file's id out of its folder's files array AND delete the
  // file record as one atomic unit — otherwise a failure between the two
  // could leave the Folder document with a dangling reference to a File
  // that no longer exists (or vice versa: file gone, folder still thinks
  // it's there).
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      if (file.folderId) {
        await Folder.findByIdAndUpdate(file.folderId, { $pull: { files: file._id } }, { session });
      }
      await file.deleteOne({ session });
    });
  } finally {
    await session.endSession();
  }

  // Best-effort and outside the transaction: an external network call has no
  // business inside a DB transaction, and a storage hiccup must not make a
  // successful delete look like a failure.
  if (storagePath) {
    try {
      const { error } = await supabase.storage.from(bucket).remove([storagePath]);
      if (error) console.warn(`Storage removal failed for file ${file._id}, path ${storagePath}: ${error.message}`);
      else storageRemoved = true;
    } catch (e) {
      console.warn(`Storage removal failed for file ${file._id}, path ${storagePath}: ${e.message}`);
    }
  }
  return { storageRemoved };
}
