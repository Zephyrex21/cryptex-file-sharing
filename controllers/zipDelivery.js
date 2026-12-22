import { ZipArchive } from "archiver";
import { Readable } from "stream";
import { once } from "events";
import supabase from "../config/supabase.js";
import { storageReadUrl } from "../utils/storageRead.js";
import { serverError } from "../utils/httpError.js";
const BUCKET = process.env.SUPABASE_BUCKET || "cloudvault-files";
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


