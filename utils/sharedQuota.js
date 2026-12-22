import { randomUUID } from "node:crypto";

const LEASE_MS = 60 * 60_000;
const MAX_RESERVATIONS = 128;
const denied = () => ({ ok: false, release: async () => {} });
export const quotaMode = () => process.env.STORAGE_QUOTA_MODE || (process.env.NODE_ENV === "test" ? "local" : "shared");

// Serialize admission across app processes using a write to one Mongo document
// inside a transaction. Snapshot reads include committed files and active leases.
// An overlap between a committed record and its lease is deliberately conservative.
export async function reserveSharedStorage(incoming, FileModel, capBytes, now = Date.now()) {
  if (!Number.isSafeInteger(incoming) || incoming < 0 || !Number.isFinite(capBytes) || capBytes <= 0) return denied();
  const connection = FileModel.db;
  if (!connection) return denied();
  const ledger = connection.collection("storage_quota");
  const cleanup = connection.collection("storage_cleanup");
  const id = randomUUID();
  const scope = "global";
  let session;
  try {
    // Initialize outside the transaction; existing deployments need no data migration.
    try { await ledger.updateOne({ _id: scope }, { $setOnInsert: { leases: [] } }, { upsert: true }); }
    catch (e) { if (e.code !== 11000) throw e; }
    session = await connection.startSession();
    const admission = await session.withTransaction(async () => {
      const doc = await ledger.findOneAndUpdate({ _id: scope }, { $inc: { revision: 1 } }, { session, returnDocument: "after" });
      const leases = (doc.leases || []).filter(l => l.expiresAt > now);
      const result = await FileModel.aggregate([{ $group: { _id: null, total: { $sum: "$fileSize" } } }]).session(session);
      const pending = await cleanup.aggregate([
        { $match: { $or: [{ kind: { $ne: "upload-intent" } }, { reservedUntil: { $lte: new Date(now) } }] } },
        { $group: { _id: null, total: { $sum: "$bytes" } } },
      ], { session }).toArray();
      const used = (result[0]?.total || 0) + (pending[0]?.total || 0) + leases.reduce((sum, l) => sum + l.bytes, 0);
      if (leases.length >= MAX_RESERVATIONS || used + incoming > capBytes) return denied();
      leases.push({ id, bytes: incoming, expiresAt: now + LEASE_MS });
      await ledger.updateOne({ _id: scope }, { $set: { leases } }, { session });
      return { ok: true, used: used + incoming };
    });
    if (!admission?.ok) return denied();
    let released = false, intentId;
    return { ...admission, async track(bucket, path) {
      // Journal the intended object BEFORE the upload. A process crash will
      // still leave a bounded cleanup job; never scan/delete arbitrary objects.
      const result = await cleanup.insertOne({ bucket, path, bytes: incoming, kind: "upload-intent",
        createdAt: new Date(), reservedUntil: new Date(now + LEASE_MS), nextAttempt: new Date(now + 2 * LEASE_MS), attempts: 0 });
      intentId = result.insertedId;
    }, async release(committed = false) {
      if (released) return;
      released = true;
      try {
        if (intentId) {
          if (committed) await cleanup.deleteOne({ _id: intentId });
          else await cleanup.updateOne({ _id: intentId }, { $set: { kind: "cleanup", nextAttempt: new Date() } });
        }
        await ledger.updateOne({ _id: scope }, { $pull: { leases: { id } } });
      }
      catch { console.warn("Quota lease release deferred until expiry"); }
    } };
  } catch {
    console.warn("Shared storage quota unavailable; denying upload");
    return denied();
  } finally { if (session) await session.endSession(); }
}
