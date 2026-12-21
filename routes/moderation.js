import express from "express";
import rateLimit from "express-rate-limit";
import File from "../models/File.js";
import { requireModerator } from "../middleware/moderationAuth.js";
import { removeFileRecord } from "../utils/removeFileRecord.js";
import { serverError } from "../utils/httpError.js";

const router = express.Router();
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

// No share tokens, encrypted metadata, storage locators, owner keys or private
// plaintext names are returned. Public legacy label only if outside folders.
router.get("/files", async (req, res) => {
  try {
    const cursor = req.query.before;
    if (cursor !== undefined && (typeof cursor !== "string" || !/^[a-f0-9]{24}$/i.test(cursor))) {
      return res.status(400).json({ message: "Invalid cursor" });
    }
    const filter = cursor ? { _id: { $lt: cursor } } : {};
    const records = await File.find(filter)
      .select("_id itemType originalName fileSize encrypted visibility folderId createdAt")
      .sort({ _id: -1 }).limit(51).lean();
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
    const { storageRemoved } = await removeFileRecord(file);
    console.info(JSON.stringify({ event: "moderator_delete", id, storageRemoved, at: new Date().toISOString() }));
    res.json({ deleted: true, storageRemoved, message: storageRemoved ? "Item deleted" : "Record deleted; storage cleanup requires review" });
  } catch (e) { serverError(res, e); }
});

export default router;
