import File from "../models/File.js";
import Folder from "../models/Folder.js";
import { serverError } from "../utils/httpError.js";
import { toClientFile } from "../utils/clientView.js";
import { canReadFile } from "../middleware/auth.js";
import { galleryPipeline, validGalleryCursor } from "../utils/galleryFeed.js";
import { loadParentFolder } from "../utils/fileParent.js";
// ── GET ALL ────────────────────────────────────────────
const GALLERY_MAX_ITEMS = Math.max(1, Number(process.env.GALLERY_MAX_ITEMS) || 1000);
export const getAllFiles = async (req, res) => {
  try {
    if (req.query.cursor !== undefined) {
      const { cursor } = req.query;
      const rawLimit = req.query.limit ?? "100";
      const limit = Number(rawLimit);
      if (!validGalleryCursor(cursor) || typeof rawLimit !== "string" ||
          !/^\d+$/.test(rawLimit) || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        return res.status(400).json({ message: "Invalid gallery cursor or limit (1–100)" });
      }
      const rows = await File.aggregate(galleryPipeline(cursor, limit)).option({ maxTimeMS: 5000 });
      const hasMore = rows.length > limit;
      const files = rows.slice(0, limit);
      return res.status(200).json({
        count: files.length, files: files.map(f => toClientFile(f)),
        hasMore, nextCursor: hasMore ? String(files.at(-1)._id) : null,
      });
    }
    // Find IDs of all private folders so we can hide their files from the gallery.
    const privateFolderIds = await Folder.find({ visibility: 'private' }, '_id').lean();
    const privateFolderIdArr = privateFolderIds.map(f => f._id);

    // Build the query:
    //   - exclude individually-private files
    //   - exclude files that belong to a private folder
    const query = { visibility: { $ne: 'private' } };
    if (privateFolderIdArr.length > 0) {
      // $nin correctly handles null/undefined folderId (they're not in the array → included)
      query.folderId = { $nin: privateFolderIdArr };
    }

    // Pagination is opt-in via ?page=&limit= — omitting both keeps the exact
    // existing behavior (every matching file, one response) so the current
    // frontend gallery keeps working unchanged. Provide either param to get
    // a bounded page back instead, which is what a client built for scale
    // (or just a much bigger library than a demo ever has) would use.
    const hasPaging = req.query.page !== undefined || req.query.limit !== undefined;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));

    const total = hasPaging ? await File.countDocuments(query) : undefined;
    // .lean(): up to 1,000 plain objects instead of 1,000 hydrated Mongoose
    // documents (change tracking, getters, a prototype chain per row) — this
    // endpoint only ever serialises them. The owner's key hash is never selected.
    let filesQuery = File.find(query).select("-manageKeyHash").sort({ createdAt: -1 });
    if (hasPaging) filesQuery = filesQuery.skip((page - 1) * limit).limit(limit);
    else filesQuery = filesQuery.limit(GALLERY_MAX_ITEMS); // safety cap — see below
    const files = await filesQuery.lean();

    // (Legacy documents without a token are given one once, at server start —
    // see utils/migrateLegacyTokens.js. A read endpoint must not write.)
    const clientFiles = files.map((f) => toClientFile(f));
    // Unpaged requests keep their old shape (one response, newest first) but are
    // bounded so a huge library can't turn one GET into an unbounded memory and
    // bandwidth hit. `truncated` is only present when the cap actually bit; use
    // ?page=&limit= to walk the rest. Raise it with GALLERY_MAX_ITEMS.
    const truncated = !hasPaging && files.length >= GALLERY_MAX_ITEMS;
    if (hasPaging) {
      return res.status(200).json({
        count: files.length, files: clientFiles, total, page, limit,
        hasMore: page * limit < total,
      });
    }
    res.status(200).json({ count: files.length, files: clientFiles, ...(truncated ? { truncated: true } : {}) });
  } catch (e) { serverError(res, e); }
};

// ── GET BY TOKEN ── (no auth needed — used for shared links) ───────────────
export const getFileByToken = async (req, res) => {
  try {
    const file = await File.findOne({ shareToken: req.params.token });
    if (!file) return res.status(404).json({ message: "Invalid token — file not found" });
    if (file.tokenExpiresAt && file.tokenExpiresAt < new Date()) {
      return res.status(410).json({ message: "This token has expired" });
    }
    // Atomic: only increments if still under the limit at update time, so two
    // near-simultaneous requests on the very last remaining view can't both
    // slip through (a plain read-then-write here would allow exactly that).
    if (file.maxViews) {
      const updated = await File.findOneAndUpdate(
        { _id: file._id, viewCount: { $lt: file.maxViews } },
        { $inc: { viewCount: 1 } },
        { new: true }
      );
      if (!updated) {
        return res.status(410).json({ message: "This link has reached its view limit and is no longer available" });
      }
      return res.status(200).json({ file: toClientFile(updated) });
    }
    res.status(200).json({ file: toClientFile(file) });
  } catch (e) { serverError(res, e); }
};

// ── GET ONE ────────────────────────────────────────────────────────────────
export const getSingleFile = async (req, res) => {
  try {
    const file = await File.findById(req.params.id);
    if (!file) return res.status(404).json({ message: "Not found" });
    // Private + unencrypted: bare id access used to work forever, even after
    // the token expired or was regenerated. Now it needs the item's current
    // token. See middleware/auth.js for why encrypted files are exempt.
    const folder = await loadParentFolder(file);
    if (!canReadFile(req, file, folder)) {
      return res.status(403).json({ message: "This file is private — a valid share token is required" });
    }
    res.status(200).json({ file: toClientFile(file, { hideStorage: folder?.visibility === "private" }) });
  } catch (e) { serverError(res, e); }
};

