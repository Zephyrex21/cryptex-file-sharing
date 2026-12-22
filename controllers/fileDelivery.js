import File from "../models/File.js";
import supabase from "../config/supabase.js";
import { Readable, pipeline } from "stream";
import { canReadFile } from "../middleware/auth.js";
import { serverError } from "../utils/httpError.js";
import { loadParentFolder } from "../utils/fileParent.js";
import { privateStorageEnabled, storageReadUrl } from "../utils/storageRead.js";
const BUCKET = process.env.SUPABASE_BUCKET || "cloudvault-files";

// ── Shared streaming helper ────────────────────────────────────────────────
const INLINE_SAFE_TYPES = new Set([
  "image/jpeg", "image/png", "image/gif", "image/webp",
  "video/mp4", "video/webm", "video/ogg", "video/quicktime", "video/x-msvideo",
  "application/pdf",
]);
// Storage is a different host: never let one slow response hold a request open
// forever. This bounds time-to-first-byte only; the body streams under normal
// backpressure.
const UPSTREAM_TIMEOUT_MS = 15_000;
// Only a single, simple byte range is forwarded (that's all <video>/PDF viewers send).
const SINGLE_RANGE = /^bytes=\d*-\d*$/;

const streamFile = async (req, res, disposition) => {
  const file = await File.findById(req.params.id);
  if (!file) return res.status(404).json({ message: "Not found" });
  // Same rule as getSingleFile: a private, unencrypted file's bytes need that
  // file's own current, unexpired token; an encrypted file's ciphertext needs its
  // token (or its vault's); a public file inside a private folder needs the
  // folder's. See canReadFile in middleware/auth.js.
  const folder = await loadParentFolder(file);
  if (!canReadFile(req, file, folder)) {
    return res.status(403).json({ message: "This file is private — a valid share token is required" });
  }

  const sourceUrl = await storageReadUrl(supabase, BUCKET, file);
  if (!sourceUrl) return res.status(404).json({ message: "File URL missing" });

  // A PUBLIC file's bytes are already served straight from storage's CDN (the gallery
  // links to that URL), so there is no reason to haul them through this server — on a
  // small host, every download would otherwise cost this process the file's full size
  // in bandwidth, CPU and an open socket. Redirect instead: the browser fetches from
  // storage directly, Range/seek included. Token-gated files (private, encrypted,
  // or behind a private folder) are NEVER redirected — their storage URL must not be
  // handed out, so they keep streaming through here after the token check.
  // `?download=` makes storage send Content-Disposition: attachment, which preserves
  // the forced-download rule for anything that isn't inline-safe. Set
  // REDIRECT_PUBLIC_DOWNLOADS=false to keep proxying everything.
  const gatedFile = file.visibility === "private" || file.encrypted || folder?.visibility === "private";
  if (!privateStorageEnabled() && !gatedFile && file.fileUrl && process.env.REDIRECT_PUBLIC_DOWNLOADS !== "false") {
    const mimeType = (file.fileType || "application/octet-stream").toLowerCase();
    const inline = disposition === "inline" && INLINE_SAFE_TYPES.has(mimeType);
    const target = inline
      ? file.fileUrl
      : `${file.fileUrl}${file.fileUrl.includes("?") ? "&" : "?"}download=${encodeURIComponent(file.originalName)}`;
    res.setHeader("Cache-Control", "private, max-age=60");
    return res.redirect(302, target);
  }

  // One AbortController ties the storage request to THIS client's connection:
  // if the browser goes away (closed tab, seek in a video, navigation) we stop
  // pulling bytes from storage immediately instead of downloading the rest of a
  // large file into the void. 'close' also fires after a normal finish — then
  // there is nothing left to abort.
  const controller = new AbortController();
  const abortUpstream = () => controller.abort();
  res.once("close", abortUpstream);
  const timer = setTimeout(abortUpstream, UPSTREAM_TIMEOUT_MS);

  const upstreamHeaders = {
    // fetch() transparently decompresses; asking for identity keeps the upstream
    // Content-Length equal to what we actually send (a mismatch truncates the body).
    "Accept-Encoding": "identity",
  };
  const range = req.headers?.range;
  if (typeof range === "string" && SINGLE_RANGE.test(range)) upstreamHeaders.Range = range;

  let response;
  try {
    response = await fetch(sourceUrl, { signal: controller.signal, headers: upstreamHeaders });
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 416) {
    res.setHeader("Content-Range", response.headers.get("content-range") || "bytes */*");
    return res.status(416).end();
  }
  if (!response.ok) throw new Error(`Storage returned ${response.status}`);
  if (!response.body) throw new Error("Empty response body from storage");

  const encoded  = encodeURIComponent(file.originalName).replace(/'/g, "%27");
  const fallback = file.originalName.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");

  // Only formats a browser can't execute script from may render inline on our
  // origin. Everything else (html, xml, svg, js, text…) is forced to download
  // and sandboxed — an uploaded .html served inline here would be same-origin
  // stored XSS with access to every visitor's saved share tokens.
  const mime = file.itemType === "link" ? ({ png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" }[file.filePath?.split(".").pop()] || "application/octet-stream") : (file.fileType || "application/octet-stream").toLowerCase();
  const inlineOk = disposition === "inline" && INLINE_SAFE_TYPES.has(mime);
  res.setHeader("Content-Disposition",
    `${inlineOk ? "inline" : "attachment"}; filename="${fallback}"; filename*=UTF-8''${encoded}`);
  res.setHeader("Content-Type", mime);
  res.setHeader("X-Content-Type-Options", "nosniff");
  // Chrome's built-in PDF viewer refuses to render sandboxed documents, and PDF
  // can't script our origin anyway; everything else gets a full sandbox.
  if (mime !== "application/pdf") res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");

  // Range support: lets video seek and PDF viewers fetch pages without
  // downloading the whole file first.
  res.setHeader("Accept-Ranges", "bytes");
  if (response.status === 206) {
    res.status(206);
    const cr = response.headers.get("content-range");
    if (cr) res.setHeader("Content-Range", cr);
  }
  const cl = response.headers.get("content-length");
  if (cl) res.setHeader("Content-Length", cl);
  // Token-gated bytes must not sit in shared caches after the token is revoked —
  // and that includes a public file that lives in a private folder.
  const gated = gatedFile;
  res.setHeader("Cache-Control", (gated || privateStorageEnabled()) ? "private, no-store" : "public, max-age=3600");

  // pipeline() (unlike a bare .pipe()) tears the source down when the client
  // disconnects, so no socket or buffer is left dangling on either side.
  pipeline(Readable.fromWeb(response.body), res, (err) => {
    if (err && !res.headersSent) serverError(res, err);
  });
};

// ── PREVIEW ────────────────────────────────────────────────────────────────
export const previewFile = async (req, res) => {
  try {
    await streamFile(req, res, "inline");
  } catch (e) {
    if (!res.headersSent) serverError(res, e);
  }
};

// ── DOWNLOAD ───────────────────────────────────────────────────────────────
export const downloadFile = async (req, res) => {
  try {
    await streamFile(req, res, "attachment");
  } catch (e) {
    if (!res.headersSent) serverError(res, e);
  }
};

