import mongoose from "mongoose";
import supabase from "../config/supabase.js";
import { checkBucketPrivacy } from "./storageHealth.js";
import { quotaMode } from "./sharedQuota.js";

let bucketCache;
let checking;
export async function operationsHealth() {
  const now = Date.now();
  if (!bucketCache || now - bucketCache.at > 60_000) {
    checking ||= checkBucketPrivacy(supabase, process.env.SUPABASE_BUCKET || "cloudvault-files")
      .then(privacy => { bucketCache = { privacy, at: Date.now() }; })
      .finally(() => { checking = undefined; });
    await checking;
  }
  const jobs = mongoose.connection.collection("storage_cleanup");
  const [pending, due] = await Promise.all([
    jobs.countDocuments({}), jobs.countDocuments({ nextAttempt: { $lte: new Date() } }),
  ]);
  return { bucketPrivacy: bucketCache.privacy, checkedAt: new Date(bucketCache.at).toISOString(),
    signedReads: process.env.STORAGE_PRIVATE_MODE !== "false", pendingCleanup: pending, dueCleanup: due, quotaMode: quotaMode() };
}
