import File from "../models/File.js";
import supabase from "../config/supabase.js";
import { serverError } from "../utils/httpError.js";
import { toClientFile } from "../utils/clientView.js";
import { isSafeUrl, safeFetchHtml, safeFetchImage, extractMeta } from "./linkPreview.js";
import { hasStorageRoom } from "../utils/storageQuota.js";
import { newObjectPath } from "../utils/storagePaths.js";
import { cleanupFailedUpload } from "../utils/storageCleanup.js";
import { newManageKey, hashManageKey } from "../middleware/auth.js";
import { sanitizeOriginalName } from "../utils/fileFormats.js";
import { generateToken } from "../utils/token.js";
import { withTokenRetry } from "../utils/tokenRetry.js";
const BUCKET = process.env.SUPABASE_BUCKET || "cloudvault-files";
// ── CREATE LINK ──────────────────────────────────────────────────────────────
// Saves a URL as a shareable item — same token/visibility/folder system as a
// real upload, just no Supabase object behind it. Best-effort fetches a
// title/image/description from the page (see linkPreview.js for the SSRF
// protections on that fetch); if the fetch fails, we still save the link
// with just the URL itself — the person typed a real address, that's enough
// to be useful even without a rich preview.
const THUMB_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
const mirrorLinkImage = async (imageUrl) => {
  let reservation, path;
  try {
    const { buffer, contentType } = await safeFetchImage(imageUrl);
    if (!(reservation = await hasStorageRoom(buffer.length, File)).ok) return null;
    path = newObjectPath(`thumb.${THUMB_EXT[contentType]}`);
    await reservation.track?.(BUCKET, path);
    const { error } = await supabase.storage.from(BUCKET).upload(path, buffer, { contentType, upsert: false });
    if (error) throw new Error(error.message);
    return { path, size: buffer.length, reservation, url: supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl };
  } catch (e) {
    if (path && !reservation?.track) await cleanupFailedUpload(BUCKET, path);
    await reservation?.release();
    console.warn(`Link preview image not mirrored: ${e.message}`);
    return null;
  }
};

export const createLink = async (req, res) => {
  let mirroredPath = null;
  let mirrored, committed = false;
  try {
    const { url, visibility } = req.body;
    if (!url || typeof url !== "string" || !url.trim()) {
      return res.status(400).json({ message: "A URL is required" });
    }

    let parsed;
    try { parsed = new URL(url.trim()); }
    catch { return res.status(400).json({ message: "That doesn't look like a valid URL" }); }

    if (!["http:", "https:"].includes(parsed.protocol)) {
      return res.status(400).json({ message: "Only http and https links are supported" });
    }
    if (!(await isSafeUrl(parsed.toString()))) {
      return res.status(400).json({ message: "That URL can't be reached" });
    }

    let meta = { title: null, image: null, description: null, siteName: null };
    try {
      const html = await safeFetchHtml(parsed.toString());
      meta = extractMeta(html);
    } catch (err) {
      console.warn(`Link preview fetch failed for ${parsed.toString()}: ${err.message}`);
    }

    // Only trust https images — an http image on an https page gets blocked
    // by the browser as mixed content anyway, so there's no point saving it.
    const safeImage = meta.image && meta.image.startsWith("https://") ? meta.image : null;
    const domain = parsed.hostname.replace(/^www\./, "");
    const title = sanitizeOriginalName(meta.title || domain);

    // Mirror the preview image into OUR storage instead of hot-linking it: a
    // third-party <img> makes every viewer's browser contact the linked site
    // (IP/UA tracking by whoever controls it). Best-effort — no image is fine.
    mirrored = safeImage ? await mirrorLinkImage(safeImage) : null;
    mirroredPath = mirrored ? mirrored.path : null;

    const manageKey = newManageKey();
    const file = await withTokenRetry(() => File.create({
      manageKeyHash:   hashManageKey(manageKey),
      itemType:        "link",
      originalName:    title,
      linkUrl:         parsed.toString(),
      linkTitle:       meta.title ? sanitizeOriginalName(meta.title) : null,
      linkDescription: meta.description ? sanitizeOriginalName(meta.description) : null,
      linkImage:       mirrored ? mirrored.url : null,
      filePath:        mirrored ? mirrored.path : undefined, // lets delete/purge clean the thumbnail up too
      linkDomain:      sanitizeOriginalName(domain),
      fileType:        "text/x-url",
      fileSize:        mirrored?.size || 0,
      shareToken:      generateToken(),
      visibility:      visibility === "private" ? "private" : "public",
    }));

    committed = true;
    res.status(201).json({ message: "Link added!", file: toClientFile(file), manageKey });
  } catch (e) {
    if (mirroredPath && !mirrored?.reservation.track) await cleanupFailedUpload(BUCKET, mirroredPath); // don't orphan the thumbnail
    serverError(res, e);
  } finally { await mirrored?.reservation.release(committed); }
};

