// Default 800 MB global quota, with serialized, fail-closed admission.
const WINDOW_MS = 30_000;
let cache = { total: 0, at: 0 };
let admissions = Promise.resolve();

export const resetStorageQuotaCache = () => { cache = { total: 0, at: 0 }; };

const checkStorageRoom = async (incomingBytes, FileModel, now = Date.now()) => {
  const capMb = Number(process.env.MAX_TOTAL_STORAGE_MB || 800);
  if (capMb === 0 && process.env.NODE_ENV === "test") return { ok: true };
  if (!Number.isFinite(capMb) || capMb <= 0 || !Number.isFinite(incomingBytes) || incomingBytes < 0) return { ok: false };
  try {
    if (now - cache.at > WINDOW_MS) {
      const r = await FileModel.aggregate([{ $group: { _id: null, total: { $sum: "$fileSize" } } }]);
      cache = { total: r[0]?.total || 0, at: now };
    }
  } catch (e) {
    console.warn(`Storage quota unavailable: ${e.message}`);
    return { ok: false };
  }
  const ok = cache.total + incomingBytes <= capMb * 1024 * 1024;
  if (ok) cache.total += incomingBytes;
  return { ok, used: cache.total };
};

// A single instance must not double-admit concurrent requests while a fresh
// aggregate is pending. Multi-instance deployments require a shared quota ledger.
export function hasStorageRoom(incomingBytes, FileModel, now = Date.now()) {
  const admission = admissions.then(() => checkStorageRoom(incomingBytes, FileModel, now));
  admissions = admission.catch(() => {});
  return admission;
}
