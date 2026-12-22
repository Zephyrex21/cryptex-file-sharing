import { quotaMode, reserveSharedStorage } from "./sharedQuota.js";

// Single-instance quota: committed bytes + live reservations. Reservations
// survive cache refresh and are released exactly once after commit or failure.
const WINDOW_MS = 30_000;
let cache = { total: 0, at: 0 };
let reserved = 0;
let revision = 0;
let admissions = Promise.resolve();

export const resetStorageQuotaCache = () => { cache = { total: 0, at: 0 }; reserved = 0; revision++; };
const noRelease = () => {};
const checkStorageRoom = async (incomingBytes, FileModel, now) => {
  const capMb = Number(process.env.MAX_TOTAL_STORAGE_MB || 800);
  if (capMb === 0 && process.env.NODE_ENV === "test") return { ok: true, release: noRelease };
  if (!Number.isFinite(capMb) || capMb <= 0 || !Number.isFinite(incomingBytes) || incomingBytes < 0) return { ok: false, release: noRelease };
  try {
    if (!cache.at || now - cache.at > WINDOW_MS) {
      let r, start;
      do {
        start = revision;
        r = await FileModel.aggregate([{ $group: { _id: null, total: { $sum: "$fileSize" } } }]);
      } while (start !== revision);
      cache = { total: r[0]?.total || 0, at: now };
    }
  } catch (e) {
    console.warn(`Storage quota unavailable: ${e.message}`);
    return { ok: false, release: noRelease };
  }
  if (cache.total + reserved + incomingBytes > capMb * 1048576) return { ok: false, release: noRelease };
  reserved += incomingBytes;
  let released = false;
  return { ok: true, used: cache.total + reserved, release() {
    if (released) return;
    released = true;
    reserved -= incomingBytes;
    // Refresh committed usage on the next admission, whether the upload
    // finished or failed. Never carry a failed reservation for 30 seconds.
    cache.at = 0;
    revision++;
  } };
};
export function hasStorageRoom(incomingBytes, FileModel, now = Date.now()) {
  if (quotaMode() === "shared") return reserveSharedStorage(incomingBytes, FileModel, Number(process.env.MAX_TOTAL_STORAGE_MB || 800) * 1048576, now);
  if (quotaMode() !== "local") return Promise.resolve({ ok: false, release: noRelease });
  const admission = admissions.then(() => checkStorageRoom(incomingBytes, FileModel, now));
  admissions = admission.catch(() => {});
  return admission;
}
