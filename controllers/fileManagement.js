import File from "../models/File.js";
import supabase from "../config/supabase.js";
import { serverError } from "../utils/httpError.js";
import { toClientFile } from "../utils/clientView.js";
import { canMutateFile, canDeleteFile, mutationDeniedMessage } from "../middleware/auth.js";
import { sanitizeOriginalName } from "../utils/fileFormats.js";
import { generateToken } from "../utils/token.js";
import { withTokenRetry } from "../utils/tokenRetry.js";
import { rotateObjectPath, undoRotation } from "../utils/storagePaths.js";
import { removeFileRecord } from "../utils/removeFileRecord.js";
const BUCKET = process.env.SUPABASE_BUCKET || "cloudvault-files";
// ── RENAME ─────────────────────────────────────────────────────────────────
export const renameFile = async (req, res) => {
  try {
    const { name } = req.body;
    if (!name?.trim()) return res.status(400).json({ message: "Name cannot be empty" });

    const existing = await File.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: "Not found" });
    // A public file can be renamed by anyone (see middleware/auth.js) — a
    // private one needs its own current, unexpired share token. This used
    // to be completely unchecked here.
    if (!canMutateFile(req, existing)) {
      return res.status(403).json({ message: mutationDeniedMessage(existing) });
    }
    // The real name of an encrypted file only exists as ciphertext the server
    // can't read — writing a plaintext name here would leak exactly the
    // metadata the encryption is meant to hide, so renaming is disabled.
    if (existing.encrypted) {
      return res.status(400).json({ message: "Encrypted files can't be renamed — the filename is end-to-end encrypted" });
    }

    const file = await File.findByIdAndUpdate(
      req.params.id,
      { originalName: sanitizeOriginalName(name) },
      { new: true }
    );
    if (!file) return res.status(404).json({ message: "Not found" });
    res.status(200).json({ message: "Renamed!", file: toClientFile(file) });
  } catch (e) { serverError(res, e); }
};

// ── SET VISIBILITY ─────────────────────────────────────────────────────────
// Body: { visibility: "public" | "private" }
export const setVisibility = async (req, res) => {
  try {
    const { visibility, expiresIn, maxViews, regenerateToken } = req.body;
    if (!["public", "private"].includes(visibility)) {
      return res.status(400).json({ message: "visibility must be 'public' or 'private'" });
    }

    // Always fetch first now — not just for the "going public" encrypted
    // check below, but because auth depends on the CURRENT (pre-mutation)
    // state: a public file can be freely made private by anyone (that's
    // what "public" means here), but changing anything about an ALREADY
    // private file — including flipping it back to public — needs that
    // file's own current, unexpired token. Checking against `existing`
    // rather than the target state is what stops a stranger from quietly
    // privatizing someone else's public file and keeping the new token for
    // themselves.
    const existing = await File.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: "Not found" });
    if (!canMutateFile(req, existing)) {
      return res.status(403).json({ message: mutationDeniedMessage(existing) });
    }

    if (visibility === "public") {
      // An encrypted file can never usefully be "public" — nobody browsing
      // the gallery has the key, so it would just be an inert, unlabeled
      // entry. Keeping this server-enforced (not just hidden in the UI)
      // means the rule holds even if a request is crafted by hand.
      if (existing.encrypted) {
        return res.status(400).json({ message: "Encrypted files must stay private — share via the encrypted link instead" });
      }
    }

    const update = { visibility };
    if (visibility === "public") {
      // Expiry/view-limits only mean something while a token is actually
      // gating access.
      update.tokenExpiresAt = null;
      update.maxViews = null;
      update.viewCount = 0;
    } else {
      // expiresIn is in minutes. 0/null/falsy → never expires.
      if (expiresIn !== undefined) {
        update.tokenExpiresAt = expiresIn > 0 ? new Date(Date.now() + expiresIn * 60000) : null;
      }
      // A new view limit always restarts the count from zero — setting
      // "3 views" should mean 3 views from now, not 3 minus however many
      // this link already had before the setting changed.
      if (maxViews !== undefined) {
        update.maxViews = maxViews > 0 ? maxViews : null;
        update.viewCount = 0;
      }
    }
    if (regenerateToken) {
      update.shareToken = generateToken();
      update.viewCount = 0; // a rotated token is a clean slate for its view budget too
    }

    // Revoke any storage URL that was ever exposed: going public → private, or
    // rotating the token of a private file, moves the object to a fresh random
    // path. Fails closed — if storage can't be rotated we do NOT report success.
    let rotated = null;
    const needsRotation =
      (visibility === "private" && existing.visibility === "public") ||
      (visibility === "private" && regenerateToken);
    if (needsRotation) {
      try {
        rotated = await rotateObjectPath(supabase, BUCKET, existing);
      } catch {
        return res.status(502).json({ message: "Couldn't secure the file in storage — nothing was changed, please try again" });
      }
      if (rotated) {
        update.filePath = rotated.filePath;
        update.fileUrl = rotated.fileUrl;
      }
    }

    let file;
    try {
      file = await withTokenRetry(() => {
        if (update.shareToken) update.shareToken = generateToken(); // fresh token if the last one collided
        return File.findByIdAndUpdate(req.params.id, update, { new: true });
      });
    } catch (e) {
      if (rotated) await undoRotation(supabase, BUCKET, existing.filePath, rotated.filePath);
      throw e;
    }
    if (!file) {
      if (rotated) await undoRotation(supabase, BUCKET, existing.filePath, rotated.filePath);
      return res.status(404).json({ message: "Not found" });
    }
    res.status(200).json({ message: `Visibility set to ${visibility}`, file: toClientFile(file) });
  } catch (e) { serverError(res, e); }
};

// ── DELETE ─────────────────────────────────────────────────────────────────
export const deleteFile = async (req, res) => {
  try {
    const file = await File.findById(req.params.id);
    if (!file) return res.status(404).json({ message: "Not found" });
    // Only the creator management key authorizes ordinary deletion.
    if (!canDeleteFile(req, file)) {
      return res.status(403).json({ message: mutationDeniedMessage(file) });
    }

    await removeFileRecord(file, BUCKET);

    res.status(200).json({ message: "Deleted!" });
  } catch (e) { serverError(res, e); }
};

