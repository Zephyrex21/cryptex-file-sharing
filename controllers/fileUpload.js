import File from "../models/File.js";
import Folder from "../models/Folder.js";
import supabase from "../config/supabase.js";
import { checkKnownMalwareHash, isScanConfigured } from "../utils/malwareScan.js";
import { streamZip, checkZipLimits } from "./folderController.js";
import {
  canMutateFolder,
  newManageKey, hashManageKey,
} from "../middleware/auth.js";
import { generateToken } from "../utils/token.js";
import { newObjectPath } from "../utils/storagePaths.js";
import { validateEncryptedMeta, encVersionOf } from "../utils/encMeta.js";
import { toClientFile } from "../utils/clientView.js";
import { serverError } from "../utils/httpError.js";
export { previewFile, downloadFile } from "./fileDelivery.js";
import { hasStorageRoom } from "../utils/storageQuota.js";
import { withTokenRetry } from "../utils/tokenRetry.js";
import { cleanupFailedUpload } from "../utils/storageCleanup.js";

const BUCKET = process.env.SUPABASE_BUCKET || "cloudvault-files";

import { MAGIC_BYTES, resolveEffectiveMimetype, verifyMagicBytes, sanitizeOriginalName } from "../utils/fileFormats.js";
export { verifyMagicBytes, sanitizeOriginalName };

// ── Upload buffer to Supabase Storage ─────────────────────────────────────
// Types a browser will EXECUTE or render as a page if they're served with their
// real Content-Type. Public objects are reachable directly at their storage URL
// (the gallery uses it), on a domain that carries your project's name — so an
// uploaded .html there is a ready-made phishing page. These are stored as
// text/plain instead: the bytes are untouched and our own /download and /preview
// routes still report the true type (it lives in the database), but opening the
// raw storage URL shows source text rather than running it.
const ACTIVE_CONTENT_TYPES = new Set([
  "text/html", "application/xhtml+xml", "image/svg+xml",
  "application/xml", "text/xml",
  "text/javascript", "application/javascript", "text/jsx", "text/typescript", "text/tsx",
  "application/x-sh", "text/css",
]);
export const storageContentType = (mimetype) =>
  ACTIVE_CONTENT_TYPES.has(String(mimetype || "").toLowerCase()) ? "text/plain" : mimetype;

const uploadToSupabase = async (buffer, originalname, mimetype, onPath) => {
  // Unguessable 128-bit random object path (see utils/storagePaths.js) — the
  // original name only lives in the DB, never in the storage URL.
  const filePath = newObjectPath(originalname);
  await onPath(filePath);

  const { data, error } = await supabase.storage
    .from(BUCKET)
    .upload(filePath, buffer, { contentType: storageContentType(mimetype), upsert: false });

  if (error) throw new Error(`Supabase upload failed: ${error.message}`);

  const { data: urlData } = supabase.storage
    .from(BUCKET)
    .getPublicUrl(data.path);

  return { publicUrl: urlData.publicUrl, filePath: data.path };
};

// ── UPLOAD ─────────────────────────────────────────────────────────────────
export const uploadFile = async (req, res) => {
  let filePath = null;
  let reservation, committed = false;

  try {
    if (!req.file) return res.status(400).json({ message: "No file provided" });

    // Global storage cap (MAX_TOTAL_STORAGE_MB, default 800 MB).
    if (!(reservation = await hasStorageRoom(req.file.size, File)).ok) {
      return res.status(507).json({ message: "Storage is full right now — please try again later" });
    }

    const isEncrypted = req.body.encrypted === "true";
    if (!isEncrypted && !(process.env.NODE_ENV === "test" && process.env.ALLOW_LEGACY_PLAINTEXT_UPLOADS === "true")) return res.status(400).json({ message: "End-to-end encryption is required for new files" });

    // ── Client-side-encrypted (zero-knowledge) upload ─────────────────────
    // req.file.buffer is AES-256-GCM ciphertext produced entirely in the
    // browser — the plaintext bytes, real filename, and real MIME type never
    // reach this server. That makes verifyMagicBytes structurally impossible
    // to run here (ciphertext will never match a known signature, by
    // definition — that's expected, not a gap). What we validate instead is
    // that the required encryption metadata was actually sent, so this path
    // can't be used as a backdoor around content validation for *unencrypted*
    // uploads pretending to be octet-stream.
    if (isEncrypted) {
      const { iv, encryptedName, encryptedNameIV, encryptedMimeType, encryptedMimeTypeIV, encVersion, vaultFolderId } = req.body;
      // multer expands `field[$gt]=x` into objects. Every field must be a plain
      // string, otherwise an attacker can smuggle Mongo operators into the
      // folder lookup below (and non-string metadata is never legitimate).
      const metaFields = [iv, encryptedName, encryptedNameIV, encryptedMimeType, encryptedMimeTypeIV, encVersion, vaultFolderId];
      if (metaFields.some((v) => v !== undefined && typeof v !== "string")) {
        return res.status(400).json({ message: "Invalid upload fields" });
      }
      const version = encVersionOf(req.body);
      if (!encryptedName || !encryptedNameIV || !encryptedMimeType || !encryptedMimeTypeIV || (version === 1 && !iv)) {
        return res.status(400).json({ message: "Missing encryption metadata for encrypted upload" });
      }
      // Shape check only (base64, 12-byte IVs, sane lengths, whole v2 records): a
      // stored value no client could ever decrypt, or a megabyte of junk per
      // upload, is never legitimate.
      const metaError = validateEncryptedMeta(req.body, req.file.size);
      if (metaError) return res.status(400).json({ message: metaError });
      if (req.file.mimetype !== "application/octet-stream") {
        return res.status(400).json({ message: "Encrypted uploads must be sent as application/octet-stream" });
      }

      // Uploading directly into a vault folder: the client already used
      // that folder's shared key to encrypt (we have no way to check that —
      // the key never reaches us — but we DO verify the target actually is
      // an encrypted vault, so this can't be used to sneak a file into an
      // arbitrary ordinary folder's file list under false pretenses).
      let vaultFolder = null;
      if (vaultFolderId) {
        vaultFolder = await Folder.findById(vaultFolderId);
        if (!vaultFolder || !vaultFolder.encrypted) {
          return res.status(400).json({ message: "Target vault folder not found" });
        }
        // The vault's _id is not a secret, so it can't authorize writes. The
        // vault's own current, unexpired share token must accompany the upload
        // (?token= or X-Share-Token) — otherwise anyone could drop junk
        // ciphertext into somebody else's vault.
        if (!canMutateFolder(req, vaultFolder)) {
          return res.status(403).json({ message: "Only the vault owner can upload into it" });
        }
      }

      const result = await uploadToSupabase(
        req.file.buffer,
        "encrypted.bin", // extension hint only — the storage path itself is random
        "application/octet-stream",
        async p => { filePath = p; await reservation.track?.(BUCKET, p); }
      );
      filePath = result.filePath;

      const manageKey = newManageKey();
      const file = await withTokenRetry(() => File.create({
        manageKeyHash: hashManageKey(manageKey),
        originalName: "Encrypted file", // placeholder; the real name only exists as ciphertext below
        fileUrl:      result.publicUrl,
        filePath:     result.filePath,
        fileType:     "application/octet-stream",
        fileSize:     req.file.size,
        storageType:  "supabase",
        shareToken:   generateToken(),
        // Always private: a public gallery entry nobody can decrypt (no key
        // ever reaches this server) has no purpose and can't be displayed
        // meaningfully anyway. See setVisibility below for the same rule
        // enforced against later attempts to flip this to public.
        visibility:   "private",
        encrypted:         true,
        encVersion:        version,
        encryptionIV:      version === 1 ? iv : null, // v2 keeps a fresh IV inside every record
        encryptedName,
        encryptedNameIV,
        encryptedMimeType,
        encryptedMimeTypeIV,
        folderId:     vaultFolder ? vaultFolder._id : null,
      }));

      if (vaultFolder) {
        // One atomic $addToSet instead of load → push → save(): concurrent uploads
        // into the same vault can't overwrite each other's membership, and a
        // failure can't leave a file whose folderId points at a folder that
        // doesn't list it (which would hide the file from everyone).
        try {
          const membership = await Folder.updateOne({ _id: vaultFolder._id }, { $addToSet: { files: file._id } });
          if (membership?.matchedCount === 0) throw new Error("Vault was removed during upload");
        } catch (membershipError) {
          await File.deleteOne({ _id: file._id }).catch(() => {}); // storage object is removed by the catch below
          throw membershipError;
        }
      }

      committed = true;
      return res.status(201).json({ message: "Uploaded (end-to-end encrypted)!", file: toClientFile(file), manageKey });
    }

    // ── Ordinary upload — unchanged ─────────────────────────────────────────
    // Browser-reported mimetype is unreliable for code/dev extensions (see
    // CODE_EXT_TO_MIME above) — resolve the canonical type once, up front,
    // and use it consistently everywhere below instead of the raw claim.
    const effectiveMimetype = resolveEffectiveMimetype(req.file.originalname, req.file.mimetype);

    // The multer filter lets application/octet-stream through for the encrypted
    // path. A plain upload must resolve to one of the allowed, content-verifiable
    // types — an unknown binary is not a type, whatever it calls itself.
    if (!Object.hasOwn(MAGIC_BYTES, effectiveMimetype)) {
      return res.status(400).json({ message: "That file type isn't supported" });
    }
    if (!verifyMagicBytes(req.file.buffer, effectiveMimetype)) {
      return res.status(400).json({
        message: `File content doesn't match its declared type (${effectiveMimetype}) — upload rejected`,
      });
    }

    // Best-effort malware pre-screen (see utils/malwareScan.js for what this
    // does and doesn't catch). Runs after the free local magic-byte check,
    // before paying for a network round-trip. checked=false means no
    // verdict was possible — fail open, don't block the upload over a
    // third-party outage or missing API key.
    const scan = await checkKnownMalwareHash(req.file.buffer);
    if (scan.flagged) {
      return res.status(400).json({ message: `Upload rejected: ${scan.reason}` });
    }
    if (!scan.checked && isScanConfigured()) {
      // A key is configured but no verdict was reached (VT down / rate-limited).
      // Default: fail open and say so in the log. Set VIRUSTOTAL_FAIL_CLOSED=true
      // if you'd rather refuse uploads than accept them unchecked.
      console.warn("Malware pre-screen could not reach a verdict for an upload (VirusTotal unavailable or rate-limited)");
      if (process.env.VIRUSTOTAL_FAIL_CLOSED === "true") {
        return res.status(503).json({ message: "Couldn't run the malware check right now — please try again shortly" });
      }
    }

    const result = await uploadToSupabase(
      req.file.buffer,
      req.file.originalname,
      effectiveMimetype,
      async p => { filePath = p; await reservation.track?.(BUCKET, p); }
    );
    filePath = result.filePath;

    // Explicitly generate shareToken — don't rely on schema default,
    // which can silently fail on some Mongoose versions with sparse unique indexes.
    const manageKey = newManageKey();
    const file = await withTokenRetry(() => File.create({
      manageKeyHash: hashManageKey(manageKey),
      originalName: sanitizeOriginalName(req.file.originalname),
      fileUrl:      result.publicUrl,
      filePath:     result.filePath,
      fileType:     effectiveMimetype,
      fileSize:     req.file.size,
      storageType:  "supabase",
      shareToken:   generateToken(),
      visibility:   "public",
    }));

    committed = true;
    res.status(201).json({ message: "Uploaded!", file: toClientFile(file), manageKey });
  } catch (e) {
    if (filePath && !reservation?.track) {
      await cleanupFailedUpload(BUCKET, filePath);
    }
    serverError(res, e);
  } finally { await reservation?.release(committed); }
};

export { createLink } from "./fileLinks.js";
export { getAllFiles, getFileByToken, getSingleFile } from "./fileQueries.js";
export { renameFile, setVisibility, deleteFile } from "./fileManagement.js";

// ── BULK: DOWNLOAD SELECTED FILES AS ZIP ────────────────────────────────────
// Same streaming-archive approach as downloadFolderZip in folderController.js
// (no temp files, piped straight through), just driven by an arbitrary list
// of file IDs from the bulk-select UI instead of a folder's membership.
// Encrypted files are silently skipped — bundling raw ciphertext into a zip
// with no key attached isn't useful, same reasoning as the folder version.
export const downloadFilesZip = async (req, res) => {
  try {
    const ids = Array.isArray(req.body.ids) ? req.body.ids.slice(0, 200) : [];
    if (!ids.length) return res.status(400).json({ message: "No file IDs provided" });

    const found = await File.find({
      _id: { $in: ids },
      visibility: { $ne: "private" },
      encrypted: { $ne: true },
      itemType: "file",
    });
    // A file kept in a PRIVATE folder is only "public" in name — it is hidden from
    // the gallery, and its bytes need that folder's token. This endpoint takes bare
    // ids, so it must not hand such files out (use the folder's own ZIP instead).
    const folderIds = [...new Set(found.filter((f) => f.folderId).map((f) => String(f.folderId)))];
    const privateFolders = folderIds.length
      ? new Set((await Folder.find({ _id: { $in: folderIds }, visibility: "private" }, "_id")).map((f) => String(f._id)))
      : new Set();
    const files = found.filter((f) => !f.folderId || !privateFolders.has(String(f.folderId)));
    if (!files.length) return res.status(404).json({ message: "No downloadable files found for the given IDs" });

    const tooBig = checkZipLimits(files);
    if (tooBig) return res.status(413).json({ message: tooBig });

    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="cryptex-selected-${Date.now()}.zip"`);

    await streamZip(res, files);
  } catch (e) {
    if (!res.headersSent) serverError(res, e);
  }
};
