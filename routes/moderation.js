import express from "express";
import rateLimit from "express-rate-limit";
import File from "../models/File.js";
import { requireModerator } from "../middleware/moderationAuth.js";
import { removeFileRecord } from "../utils/removeFileRecord.js";
import { operationsHealth } from "../utils/operationsHealth.js";
import { serverError } from "../utils/httpError.js";

const router = express.Router();
const idPattern = /^[a-f0-9]{24}$/i;
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const allowed = (v, choices) => v === undefined || choices.includes(v);
router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
router.use(rateLimit({
  windowMs: 15 * 60 * 1000, limit: 12, skipSuccessfulRequests: true,
  standardHeaders: true, legacyHeaders: false,
  message: { message: "Too many moderation attempts; try again later" },
}));
router.use(requireModerator);
router.use(rateLimit({
  windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false,
  message: { message: "Moderation rate limit exceeded" },
}));

// Read-only operational diagnostics, available only after moderator authentication.
router.get("/health", async (_req, res) => {
  try { res.json(await operationsHealth()); }
  catch { res.status(503).json({ message: "Operational diagnostics unavailable" }); }
});

// Summary is based on MongoDB records, not actual Supabase billing/storage.
router.get("/stats", async (_req, res) => {
  try {
    const [summary] = await File.aggregate([{ $group: {
      _id: null,
      total: { $sum: 1 },
      encrypted: { $sum: { $cond: [{ $eq: ["$encrypted", true] }, 1, 0] } },
      links: { $sum: { $cond: [{ $eq: ["$itemType", "link"] }, 1, 0] } },
      public: { $sum: { $cond: [{ $and: [{ $eq: ["$visibility", "public"] }, { $eq: [{ $ifNull: ["$folderId", null] }, null] }] }, 1, 0] } },
      bytes: { $sum: { $ifNull: ["$fileSize", 0] } },
    } }]);
    const cap = Number(process.env.MAX_TOTAL_STORAGE_MB || 800);
    res.json({ total: summary?.total || 0, encrypted: summary?.encrypted || 0,
      links: summary?.links || 0, public: summary?.public || 0,
      bytes: summary?.bytes || 0, capBytes: Number.isFinite(cap) && cap > 0 ? cap * 1048576 : null });
  } catch (e) { serverError(res, e); }
});

// No share tokens, encrypted metadata, storage locators, owner keys or private
// plaintext names are returned. Public legacy label only if outside folders.
router.get("/files", async (req, res) => {
  try {
    const { before: cursor, q, kind, visibility, encryption, sort } = req.query;
    if ((cursor !== undefined && (typeof cursor !== "string" || !idPattern.test(cursor))) ||
        (q !== undefined && (typeof q !== "string" || q.length > 100)) ||
        !allowed(kind, ["file", "link"]) || !allowed(visibility, ["public", "private", "folder"]) ||
        !allowed(encryption, ["encrypted", "plain"]) || !allowed(sort, ["newest", "oldest"])) {
      return res.status(400).json({ message: "Invalid inventory filter" });
    }
    const oldest = sort === "oldest";
    const clauses = [];
    if (cursor) clauses.push({ _id: { [oldest ? "$gt" : "$lt"]: cursor } });
    if (kind) clauses.push({ itemType: kind === "file" ? { $ne: "link" } : "link" });
    if (visibility === "folder") clauses.push({ folderId: { $ne: null } });
    else if (visibility) clauses.push({ visibility, folderId: null });
    if (encryption) clauses.push({ encrypted: encryption === "encrypted" ? true : { $ne: true } });
    const term = q?.trim();
    if (term) {
      const publicName = { originalName: { $regex: escapeRegex(term), $options: "i" },
        visibility: "public", encrypted: { $ne: true }, folderId: null };
      clauses.push(idPattern.test(term) ? { $or: [{ _id: term }, publicName] } : publicName);
    }
    const filter = clauses.length ? { $and: clauses } : {};
    const records = await File.find(filter)
      .select("_id itemType originalName fileSize encrypted visibility folderId createdAt")
      .sort({ _id: oldest ? 1 : -1 }).limit(51).lean();
    const items = records.slice(0, 50).map(f => ({
      id: String(f._id), kind: f.itemType === "link" ? "link" : "file",
      label: f.visibility === "public" && !f.encrypted && !f.folderId ? f.originalName : f.encrypted ? "Encrypted file" : "Private item",
      bytes: f.fileSize || 0, encrypted: Boolean(f.encrypted),
      visibility: f.folderId ? "folder" : f.visibility, createdAt: f.createdAt,
    }));
    res.json({ items, nextCursor: records.length > 50 ? items.at(-1).id : null });
  } catch (e) { serverError(res, e); }
});

router.delete("/files/:id", async (req, res) => {
  try {
    const id = req.params.id;
    if (!/^[a-f0-9]{24}$/i.test(id) || req.body?.confirmId !== id) {
      return res.status(400).json({ message: "Confirm the exact file ID to delete" });
    }
    const file = await File.findById(id);
    if (!file) return res.status(404).json({ message: "Not found" });
    // The same transaction/storage cleanup used by ordinary owner deletion.
    const { storageRemoved } = await removeFileRecord(file, undefined, { moderator: true });
    console.info(JSON.stringify({ event: "moderator_delete", id, storageRemoved, at: new Date().toISOString() }));
    res.json({ deleted: true, storageRemoved, message: storageRemoved ? "Item deleted" : "Record deleted; storage cleanup queued for retry" });
  } catch (e) { serverError(res, e); }
});

export default router;
