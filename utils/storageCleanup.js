import mongoose from "mongoose";
import supabase from "../config/supabase.js";
import File from "../models/File.js";

const jobs = () => mongoose.connection.collection("storage_cleanup");
const RETRY_MS = 60_000;

// Persist the job in the same Mongo transaction as metadata deletion.
// No credentials, filenames, or user identity are stored.
export async function enqueueStorageCleanup(bucket, path, session, bytes = 0) {
  const { insertedId } = await jobs().insertOne({
    bucket, path, bytes: Number.isFinite(bytes) && bytes > 0 ? bytes : 0, createdAt: new Date(), nextAttempt: new Date(Date.now() + RETRY_MS), attempts: 0,
  }, session ? { session } : {});
  return insertedId;
}
export async function finishStorageCleanup(id, bucket, path) {
  try {
    const { error } = await supabase.storage.from(bucket).remove([path]);
    if (error) return false;
    await jobs().deleteOne({ _id: id });
    return true;
  } catch {
    return false;
  }
}

// A bounded worker retries only explicitly recorded paths; never scans or
// deletes unknown objects. Recheck references before removing failed uploads.
export async function retryStorageCleanup({ limit = 20, now = new Date() } = {}) {
  const pending = await jobs().find({ nextAttempt: { $lte: now } }).sort({ nextAttempt: 1 }).limit(limit).toArray();
  let removed = 0, deferred = 0;
  for (const job of pending) {
    try {
      if (await File.exists({ $or: [{ filePath: job.path }, { cloudinaryId: job.path }] })) {
        await jobs().deleteOne({ _id: job._id }); // object is still in use
        continue;
      }
      if (await finishStorageCleanup(job._id, job.bucket, job.path)) { removed++; continue; }
      await jobs().updateOne({ _id: job._id }, {
        $inc: { attempts: 1 },
        $set: { nextAttempt: new Date(now.getTime() + Math.min(3600_000, RETRY_MS * 2 ** Math.min(job.attempts, 6))) },
      });
      deferred++;
    } catch { deferred++; }
  }
  return { removed, deferred };
}

export async function cleanupFailedUpload(bucket, path) {
  // Queue before attempting removal. If a DB write succeeded but the response
  // was lost, leave the referenced object alone rather than corrupting it.
  try {
    const id = await enqueueStorageCleanup(bucket, path);
    if (!(await File.exists({ filePath: path }))) await finishStorageCleanup(id, bucket, path);
  } catch {
    console.warn("Upload cleanup could not be confirmed; inspect storage reconciliation logs.");
  }
}

export async function initStorageCleanup() {
  await jobs().createIndex({ nextAttempt: 1 });
  await mongoose.connection.collection("moderation_audit").createIndex({ at: 1 }, { expireAfterSeconds: 90 * 86400 });
}
