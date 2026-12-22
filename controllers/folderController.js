import mongoose from "mongoose";
import Folder from "../models/Folder.js";
import File   from "../models/File.js";
import { ZipArchive } from "archiver";
import { Readable } from "stream";
import { storageReadUrl } from "../utils/storageRead.js";
import { once } from "events";
import supabase from "../config/supabase.js";
import {
  canAccessFolder, canMutateFolder, canLeaveFolder, canMutateFile, canDeleteFolder, canMoveFile,
  newManageKey, hashManageKey, mutationDeniedMessage,
} from "../middleware/auth.js";
import { rotateObjectPath, undoRotation } from "../utils/storagePaths.js";
import { generateToken } from "../utils/token.js";
import { toClientFolder } from "../utils/clientView.js";
import { serverError } from "../utils/httpError.js";
import { withTokenRetry } from "../utils/tokenRetry.js";

// Same defense-in-depth as fileUpload.js's sanitizeOriginalName — strip
// control characters and cap length before anything reaches storage.
const BUCKET = process.env.SUPABASE_BUCKET || "cloudvault-files";

const sanitizeFolderName = (name) =>
  // eslint-disable-next-line no-control-regex -- intentional: stripping control chars is the point
  String(name).replace(/[\x00-\x1F\x7F]/g, "").slice(0, 255).trim();

// ── Zip Slip protection ──────────────────────────────────────────────────────
// originalName is client-supplied. A name like "../../evil.sh" used as a raw
// zip entry path could escape the extraction folder on whoever downloads and
// unzips it. Strip any directory components and traversal sequences, keeping
// only a flat, safe basename.
export const sanitizeZipEntryName = (name) => {
  // Take just the last path segment, stripping any / or \ separators —
  // discards "../" and any other directory traversal entirely.
  const base = String(name).split(/[\\/]/).pop() || "file";
  // Belt-and-suspenders: also strip any leftover leading dots/traversal chars.
  return base.replace(/^\.+/, "").trim() || "file";
};

// ── Storage rotation for files that move behind a private folder ─────────────
// A file kept in a private folder may itself be flagged public (that only hides it
// from the gallery). Whatever storage URL it had before was handed out publicly,
// so the object is moved to a fresh random path whenever it goes behind a private
// folder — the same trick setVisibility uses for a single file. Only plain public
// uploads qualify: encrypted blobs never expose a URL, links have no object, and a
// file that is itself private was already rotated when it became private.
const needsFolderRotation = (file) => file && file.visibility !== "private" && !file.encrypted && file.itemType !== "link" && !!file.filePath;

const rotateFiles = async (files) => {
  const done = [];
  try {
    for (const file of files) {
      if (!needsFolderRotation(file)) continue;
      const rotated = await rotateObjectPath(supabase, BUCKET, file);
      if (rotated) done.push({ file, from: file.filePath, rotated });
    }
  } catch (e) {
    await undoRotations(done);
    throw e;
  }
  return done;
};
const rotateFolderFiles = async (folder) => {
  if (!folder.files?.length) return [];
  const files = await File.find({ _id: { $in: folder.files } });
  return rotateFiles(files);
};
// One bulkWrite = one round-trip and no half-applied state to reason about.
const persistRotations = (rotations) =>
  File.bulkWrite(rotations.map(({ file, rotated }) => ({
    updateOne: { filter: { _id: file._id }, update: { $set: { filePath: rotated.filePath, fileUrl: rotated.fileUrl } } },
  })));
const undoRotations = (rotations) =>
  Promise.all(rotations.map(({ from, rotated }) => undoRotation(supabase, BUCKET, from, rotated.filePath)));

// ── CREATE ─────────────────────────────────────────────────────────────────
export const createFolder = async (req, res) => {
  try {
    const { name, visibility, encrypted } = req.body;
    if (typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ message: "Folder name is required" });
    }

    const manageKey = newManageKey();
    const folder = await withTokenRetry(() => Folder.create({
      manageKeyHash: hashManageKey(manageKey),
      name:        sanitizeFolderName(name),
      // An encrypted vault is always private — same reasoning as encrypted
      // files: a public folder nobody has the key for has no purpose.
      visibility:  encrypted ? "private" : (visibility || "public"),
      encrypted:   !!encrypted,
      shareToken:  generateToken(),
    }));

    res.status(201).json({ message: "Folder created!", folder, manageKey });
  } catch (e) { serverError(res, e); }
};

// ── GET ALL ────────────────────────────────────────────────────────────────
// Returns folder metadata only — no file population (lightweight list)
// fileCount virtual is included via toJSON: { virtuals: true } on schema
export const getAllFolders = async (req, res) => {
  try {
    // Only return public folders — private folders are hidden.
    // They are only accessible via their shareToken through GET /token/:token.
    const folders = await Folder.find({ visibility: { $ne: 'private' } }).sort({ createdAt: -1 });
    // (Legacy folders without a token are given one once, at server start — see
    // utils/migrateLegacyTokens.js. A read endpoint must not write.)

    // fileCount intentionally reflects the TOTAL number of files assigned to this
    // folder, regardless of each file's own public/private status. A file made
    // private still belongs to the folder structurally — it's just not rendered
    // inside the folder's contents until unlocked via its own token.
    res.status(200).json({ count: folders.length, folders });
  } catch (e) { serverError(res, e); }
};

// ── GET ONE BY ID ──────────────────────────────────────────────────────────
// Populates the files array so the frontend can render file cards.
// Private folders require the shareToken as a query param (?token=...)
// so external API access is blocked — the frontend passes it automatically.
export const getFolderById = async (req, res) => {
  try {
    // match filter: individually-private files are NEVER returned through a
    // folder listing, regardless of the folder's own visibility. A private
    // file's only access path is its own token — folder access does not
    // override that. The one deliberate exception: encrypted files are
    // ALWAYS private by design (see uploadFile), so excluding them here too
    // would make every encrypted vault appear permanently empty — the `$or`
    // lets an encrypted file through regardless of its visibility field,
    // while still hiding an ordinary private file from a folder it happens
    // to be linked to.
    const folder = await Folder.findById(req.params.id).populate({
      path: "files",
      match: { $or: [{ visibility: { $ne: "private" } }, { encrypted: true }] },
    });
    if (!folder) return res.status(404).json({ message: "Folder not found" });

    // canAccessFolder also re-checks tokenExpiresAt, which this endpoint used
    // to skip entirely — an expired folder link kept working forever through
    // this path even though the token-lookup route correctly rejected it.
    if (!canAccessFolder(req, folder)) {
      return res.status(403).json({ message: "Private folder — a valid, unexpired token is required" });
    }

    res.status(200).json({ folder: toClientFolder(folder) });
  } catch (e) { serverError(res, e); }
};

// ── GET BY TOKEN ── (shared link access) ──────────────────────────────────
// Also populates files so the recipient can see and download them
export const getFolderByToken = async (req, res) => {
  try {
    // Same rule as getFolderById: an individually-private file is hidden even
    // when the folder itself is being unlocked correctly via its token —
    // except encrypted files, which are always private by design and would
    // otherwise make every vault look empty (see the $or there for why).
    const folder = await Folder
      .findOne({ shareToken: req.params.token })
      .populate({ path: "files", match: { $or: [{ visibility: { $ne: "private" } }, { encrypted: true }] } });

    if (!folder) {
      return res.status(404).json({ message: "Invalid token — folder not found" });
    }
    if (folder.tokenExpiresAt && folder.tokenExpiresAt < new Date()) {
      return res.status(410).json({ message: "This token has expired" });
    }
    // Same atomic view-limit enforcement as getFileByToken — see there for
    // why the check and increment happen in one update.
    if (folder.maxViews) {
      const updated = await Folder.findOneAndUpdate(
        { _id: folder._id, viewCount: { $lt: folder.maxViews } },
        { $inc: { viewCount: 1 } },
        { new: true }
      ).populate({ path: "files", match: { $or: [{ visibility: { $ne: "private" } }, { encrypted: true }] } });
      if (!updated) {
        return res.status(410).json({ message: "This link has reached its view limit and is no longer available" });
      }
      return res.status(200).json({ folder: toClientFolder(updated) });
    }

    res.status(200).json({ folder: toClientFolder(folder) });
  } catch (e) { serverError(res, e); }
};

// ── RENAME ─────────────────────────────────────────────────────────────────
export const renameFolder = async (req, res) => {
  try {
    const { name } = req.body;
    if (typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ message: "Name cannot be empty" });
    }

    const existing = await Folder.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: "Folder not found" });
    if (!canMutateFolder(req, existing)) {
      return res.status(403).json({ message: mutationDeniedMessage(existing, "folder") });
    }

    const folder = await Folder.findByIdAndUpdate(
      req.params.id,
      { name: sanitizeFolderName(name) },
      { new: true }
    );
    if (!folder) return res.status(404).json({ message: "Folder not found" });

    res.status(200).json({ message: "Renamed!", folder });
  } catch (e) { serverError(res, e); }
};

// ── SET VISIBILITY ─────────────────────────────────────────────────────────
// Body: { visibility: "public" | "private" }
export const setFolderVisibility = async (req, res) => {
  try {
    const { visibility, expiresIn, maxViews, regenerateToken } = req.body;
    if (!["public", "private"].includes(visibility)) {
      return res.status(400).json({ message: "visibility must be 'public' or 'private'" });
    }

    // Always fetch first — auth depends on the CURRENT (pre-mutation) state,
    // same reasoning as setVisibility in fileUpload.js: a public folder can
    // be freely made private by anyone, but anything changing an already-
    // private folder (including flipping it back to public) needs that
    // folder's own current, unexpired token, checked against `existing`
    // rather than the target visibility.
    const existing = await Folder.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: "Folder not found" });
    if (!canMutateFolder(req, existing)) {
      return res.status(403).json({ message: mutationDeniedMessage(existing, "folder") });
    }

    if (visibility === "public") {
      // Same rule as encrypted files: an encrypted vault nobody outside has
      // the key for has no purpose being public, and enforcing it
      // server-side means the rule holds even against a hand-crafted request.
      if (existing.encrypted) {
        return res.status(400).json({ message: "Encrypted vaults must stay private — share via the encrypted link instead" });
      }
    }

    const update = { visibility };
    if (visibility === "public") {
      update.tokenExpiresAt = null;
      update.maxViews = null;
      update.viewCount = 0;
    } else {
      if (expiresIn !== undefined) {
        update.tokenExpiresAt = expiresIn > 0 ? new Date(Date.now() + expiresIn * 60000) : null;
      }
      if (maxViews !== undefined) {
        update.maxViews = maxViews > 0 ? maxViews : null;
        update.viewCount = 0;
      }
    }
    if (regenerateToken) {
      update.shareToken = generateToken();
      update.viewCount = 0;
    }

    // A folder going public → private: the files inside were publicly listed (their
    // storage URLs handed out) up to now. Move each object to a fresh random path
    // so those old URLs stop working; from here on the folder's files are only
    // reachable through the token-checked routes. Fails closed.
    let rotations = [];
    if (visibility === "private" && existing.visibility !== "private") {
      try {
        rotations = await rotateFolderFiles(existing);
      } catch {
        return res.status(502).json({ message: "Couldn't secure the folder's files in storage — nothing was changed, please try again" });
      }
    }

    let folder;
    try {
      folder = await withTokenRetry(() => {
        if (update.shareToken) update.shareToken = generateToken(); // fresh token if the last one collided
        return Folder.findByIdAndUpdate(req.params.id, update, { new: true });
      });
      if (folder && rotations.length) await persistRotations(rotations);
    } catch (e) {
      await undoRotations(rotations);
      throw e;
    }
    if (!folder) {
      await undoRotations(rotations);
      return res.status(404).json({ message: "Folder not found" });
    }

    res.status(200).json({ message: `Visibility set to ${visibility}`, folder });
  } catch (e) { serverError(res, e); }
};

// ── DELETE ─────────────────────────────────────────────────────────────────
// Deletes the folder only — files are NOT deleted, just unlinked (folderId → null)
export const deleteFolder = async (req, res) => {
  try {
    const folder = await Folder.findById(req.params.id);
    if (!folder) return res.status(404).json({ message: "Folder not found" });
    // Deleting tolerates an expired token (see canDeleteFolder) so an expired
    // private folder can still be cleaned up instead of being stuck forever.
    if (!canDeleteFolder(req, folder)) {
      return res.status(403).json({ message: mutationDeniedMessage(folder, "folder") });
    }

    if (folder.encrypted && folder.files.length) return res.status(409).json({ message: "Remove the files from this vault before deleting it; they need the vault key." });
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        // Unlink every file that was in this folder. If the folder was PRIVATE, its
        // files must not fall out into the public gallery just because the folder
        // went away (they were only hidden by it) — they become private files,
        // each reachable with its own token.
        if (folder.files.length > 0) {
          await File.updateMany(
            { _id: { $in: folder.files } },
            { $set: folder.visibility === "private" ? { folderId: null, visibility: "private" } : { folderId: null } },
            { session }
          );
        }
        if (folder.encrypted) {
          const result = await Folder.deleteOne({ _id: folder._id, files: { $size: 0 } }, { session });
          if (!result.deletedCount) { const error = new Error("Vault is no longer empty"); error.vaultConflict = true; throw error; }
        } else await folder.deleteOne({ session });
      });
    } finally {
      await session.endSession();
    }

    res.status(200).json({ message: "Folder deleted! Files are still in your vault." });
  } catch (e) {
    if (e.vaultConflict) return res.status(409).json({ message: "Vault changed; refresh and remove its files first." });
    serverError(res, e);
  }
};

// ── ADD FILE TO FOLDER ─────────────────────────────────────────────────────
// Body: { fileId: "<File _id>" }
// If the file is already in a DIFFERENT folder, it's moved (not duplicated)
export const addFileToFolder = async (req, res) => {
  try {
    const { fileId } = req.body;
    if (!fileId) return res.status(400).json({ message: "fileId is required" });
    // Must be a plain string — a JSON body like {"fileId":{"$ne":null}} would
    // otherwise reach File.findById as a Mongo operator.
    if (typeof fileId !== "string") return res.status(400).json({ message: "fileId must be a string" });

    const [folder, file] = await Promise.all([
      Folder.findById(req.params.id),
      File.findById(fileId),
    ]);

    if (!folder) return res.status(404).json({ message: "Folder not found" });
    if (!file)   return res.status(404).json({ message: "File not found" });

    // Vault integrity: a vault only ever holds files encrypted with ITS key,
    // which only the uploading client can guarantee (the server never sees
    // keys) — so files enter a vault exclusively through the vault upload path.
    // Adding anything else here would plant a file that can't be decrypted.
    if (folder.encrypted || file.encrypted) {
      return res.status(400).json({
        message: folder.encrypted
          ? "Vaults only accept files uploaded into them directly — existing files can't be added"
          : "Encrypted files can't be moved into ordinary folders",
      });
    }

    // Gated by the FOLDER's own state — you're modifying its membership.
    if (!canMutateFolder(req, folder)) {
      return res.status(403).json({ message: mutationDeniedMessage(folder, "folder") });
    }
    // ...and by the FILE's own state, since this also reassigns file.folderId.
    if (!canMutateFile(req, file)) {
      return res.status(403).json({ message: mutationDeniedMessage(file) });
    }

    // Already in this exact folder?
    if (folder.files.some(f => f.toString() === fileId)) {
      return res.status(400).json({ message: "File is already in this folder" });
    }

    // File was in a different folder — moving it out requires permission on
    // THAT folder too, not just the one it's moving into. Without this
    // check, anyone who could write to ANY folder (a public one, or a
    // private one they hold the token for) could silently pull a file out
    // of someone ELSE's private folder just by knowing that file's bare
    // _id — no token for the source folder needed at all. If the file
    // itself happens to be visibility:'public' (kept out of the gallery
    // only because its folder was private), this could also newly expose
    // it the moment it lands in a folder the mover can see.
    let sourceFolder = null;
    if (file.folderId && file.folderId.toString() !== req.params.id) {
      sourceFolder = await Folder.findById(file.folderId);
      if (sourceFolder && !canLeaveFolder(req, sourceFolder)) {
        return res.status(403).json({
          message: "That file's current folder is private — a valid, unexpired token for it is required to move the file out",
        });
      }
    }

    // Three documents can be touched here (source folder, destination
    // folder, file) — wrapped in a transaction so a failure partway through
    // (a validation error, a dropped connection) can't leave them
    // disagreeing with each other, e.g. the file listed in both folders'
    // arrays, or in neither.
    // Landing in a PRIVATE folder: retire whatever storage URL this file had while
    // it was publicly listed (see the rotation notes above). Fails closed.
    let rotations = [];
    if (folder.visibility === "private") {
      try {
        rotations = await rotateFiles([file]);
      } catch {
        return res.status(502).json({ message: "Couldn't secure the file in storage — nothing was changed, please try again" });
      }
      for (const { file: f, rotated } of rotations) { f.filePath = rotated.filePath; f.fileUrl = rotated.fileUrl; }
    }

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        if (sourceFolder) {
          sourceFolder.files = sourceFolder.files.filter(f => f.toString() !== fileId);
          await sourceFolder.save({ session });
        }
        folder.files.push(fileId);
        file.folderId = folder._id;
        await folder.save({ session });
        await file.save({ session });
      });
    } catch (e) {
      await undoRotations(rotations);
      throw e;
    } finally {
      await session.endSession();
    }

    res.status(200).json({ message: "File added to folder!", folder });
  } catch (e) { serverError(res, e); }
};

// ── REMOVE FILE FROM FOLDER ────────────────────────────────────────────────
// DELETE /api/folders/:id/files/:fileId
export const removeFileFromFolder = async (req, res) => {
  try {
    const { id, fileId } = req.params;

    const [folder, file] = await Promise.all([
      Folder.findById(id),
      File.findById(fileId),
    ]);

    if (!folder) return res.status(404).json({ message: "Folder not found" });
    if (!file)   return res.status(404).json({ message: "File not found" });
    if (!canMutateFolder(req, folder)) {
      return res.status(403).json({ message: mutationDeniedMessage(folder, "folder") });
    }
    // The FILE's own rules apply too — this route changes file.folderId, so it
    // can't be a back door around a private file's token (previously any public
    // folder id + any file id detached a private file with no token at all).
    if (!canMoveFile(req, file)) {
      return res.status(403).json({ message: mutationDeniedMessage(file) });
    }
    // ...and the file must actually belong to THIS folder. Without this, a
    // caller could use an unrelated folder they can write to to pull a file out
    // of a different (private) folder, leaving that folder with a dangling
    // reference and un-hiding public files it was keeping out of the gallery.
    const inFolder = folder.files.some(f => f.toString() === fileId);
    const pointsHere = file.folderId && file.folderId.toString() === id;
    if (!inFolder && !pointsHere) {
      return res.status(404).json({ message: "File is not in this folder" });
    }

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        folder.files = folder.files.filter(f => f.toString() !== fileId);
        if (pointsHere) file.folderId = null; // never clobber membership in some other folder
        await folder.save({ session });
        await file.save({ session });
      });
    } finally {
      await session.endSession();
    }

    res.status(200).json({ message: "File removed from folder", folder });
  } catch (e) { serverError(res, e); }
};

// ── Shared ZIP assembly ────────────────────────────────────────────────────
// Used by both the folder ZIP and the batch "download selected" ZIP.
//
// Entries are streamed ONE AT A TIME: the next file is only appended once the
// previous one has been fully consumed. The previous version fetched every
// file's response up front and queued them all on the archive, which then drained
// the queue sequentially — so a 200-file folder held ~200 open storage responses
// (sockets + buffers) while the first one was still being compressed. Now at most
// two are ever open: the file being written and the next one, whose headers are
// fetched ahead so there is no idle gap between entries.
//
// `signal` ties the work to the client's connection: when it aborts (the browser
// closed the tab / cancelled the download) the loop stops, open storage requests
// are cancelled, and nothing is fetched for files that will never be sent.
export const ZIP_MAX_FILES = Number(process.env.ZIP_MAX_FILES) || 500;
export const ZIP_MAX_BYTES = (Number(process.env.ZIP_MAX_MB) || 1024) * 1024 * 1024;

// Returns an error message if the selection is too big to stream through this
// server, otherwise null. A ZIP of the whole bucket shouldn't be one click away.
export const checkZipLimits = (files) => {
  if (files.length > ZIP_MAX_FILES) return `Too many files for one ZIP (max ${ZIP_MAX_FILES}) — download in smaller groups`;
  const total = files.reduce((sum, f) => sum + (Number(f.fileSize) || 0), 0);
  if (total > ZIP_MAX_BYTES) return `Selection is too large for one ZIP (max ${Math.round(ZIP_MAX_BYTES / 1024 / 1024)} MB) — download in smaller groups`;
  return null;
};

// Already-compressed formats gain nothing from deflate but still burn CPU on it.
const ALREADY_COMPRESSED = /^(image\/(jpeg|png|gif|webp)|video\/|application\/(zip|pdf|vnd\.openxmlformats-officedocument\.))/i;
export const zipEntryOptions = (file, name) =>
  ALREADY_COMPRESSED.test(file.fileType || "") ? { name, store: true } : { name };

const openStorage = async (file, signal) => {
  try {
    const sourceUrl = await storageReadUrl(supabase, BUCKET, file);
    if (!sourceUrl) return null;
    const response = await fetch(sourceUrl, { signal });
    return response.ok && response.body ? response : null;
  } catch {
    // Skip a file that fails to fetch rather than aborting the whole zip
    return null;
  }
};
// Resolves when a Readable has been fully read by its consumer (or died trying).
const consumed = (stream) => once(stream, "close").catch(() => {});

export const appendFilesToZip = async (archive, files, { signal } = {}) => {
  // Guard against two files sharing the same name inside the zip
  const usedNames = new Set();
  let next = files.length ? openStorage(files[0], signal) : null;
  for (let i = 0; i < files.length; i++) {
    const response = await next;
    next = i + 1 < files.length && !signal?.aborted ? openStorage(files[i + 1], signal) : null;
    if (signal?.aborted) { response?.body?.cancel().catch(() => {}); break; }
    if (!response) continue;

    const file = files[i];
    let name = sanitizeZipEntryName(file.originalName || "file");
    if (usedNames.has(name)) {
      const dot = name.lastIndexOf(".");
      const ext = dot > 0 ? name.slice(dot) : "";
      const base = dot > 0 ? name.slice(0, dot) : name;
      let n = 2;
      while (usedNames.has(`${base} (${n})${ext}`)) n++;
      name = `${base} (${n})${ext}`;
    }
    usedNames.add(name);

    const stream = Readable.fromWeb(response.body);
    const onAbort = () => stream.destroy(); // never leave a half-read entry waiting forever
    signal?.addEventListener("abort", onAbort, { once: true });
    archive.append(stream, zipEntryOptions(file, name));
    await consumed(stream); // backpressure: don't open the next body until this one is written
    signal?.removeEventListener("abort", onAbort);
  }
  // A prefetched-but-never-used response must not be left holding a socket open.
  if (next) (await next)?.body?.cancel().catch(() => {});
};

// Wires a ZipArchive to the response and to the client's connection, streams the
// files and finalizes. Shared by both ZIP endpoints.
export const streamZip = async (res, files) => {
  const controller = new AbortController();
  const archive = new ZipArchive({ zlib: { level: 6 } });
  archive.on("error", (err) => {
    controller.abort();
    if (!res.headersSent) serverError(res, err);
    else res.destroy();
  });
  // Client went away before we finished: stop fetching, stop compressing.
  res.once("close", () => {
    if (res.writableFinished) return;
    controller.abort();
    archive.abort();
  });
  archive.pipe(res);
  await appendFilesToZip(archive, files, { signal: controller.signal });
  if (!controller.signal.aborted) await archive.finalize();
};


// ── DOWNLOAD AS ZIP ──────────────────────────────────────────────────────────
// Streams every (non-private) file in the folder as a single .zip — no temp
// files written to disk, everything is piped straight through. Same access
// rule as opening the folder: private folders need their token.
//
// Encrypted files are excluded here on purpose, even now that vault folders
// exist (see models/Folder.js): this endpoint streams raw bytes straight
// into the archive with no decryption step, so a zip full of ciphertext
// would be useless even to someone who has the vault's key. The populate
// match below is intentionally NOT given the vault's $or exception used
// elsewhere, so it still excludes every encrypted file automatically.
export const downloadFolderZip = async (req, res) => {
  try {
    const folder = await Folder.findById(req.params.id).populate({
      path: "files",
      match: { visibility: { $ne: "private" } },
    });
    if (!folder) return res.status(404).json({ message: "Folder not found" });

    if (!canAccessFolder(req, folder)) {
      return res.status(403).json({ message: "Private folder — a valid, unexpired token is required" });
    }

    const files = folder.files || [];
    if (!files.length) {
      return res.status(404).json({ message: "No files available to download in this folder" });
    }

    const tooBig = checkZipLimits(files);
    if (tooBig) return res.status(413).json({ message: tooBig });

    const safeName = (folder.name || "folder").replace(/[^a-z0-9_-]/gi, "_");
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${safeName}.zip"`);

    await streamZip(res, files);
  } catch (e) {
    if (!res.headersSent) serverError(res, e);
  }
};
