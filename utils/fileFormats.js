import path from "path";

// ── Magic-byte verification ─────────────────────────────────────────────────
// The MIME type multer sees comes straight from the client and is trivially
// spoofable (rename evil.html to photo.jpg, lie about Content-Type). This
// checks the file's actual leading bytes against its claimed type so a
// content/type mismatch is rejected before it ever reaches storage.
// Verified against real sample files of every type in ALLOWED — see test run.
//
// Document types don't fit the simple "check the first few bytes" pattern:
//   - Plain text (.txt/.csv) has no magic bytes at all — anything can start
//     with any byte. Verified instead by confirming the content looks like
//     text (no null bytes, valid UTF-8) rather than a binary blob wearing a
//     text extension.
//   - Legacy .doc uses the OLE2 Compound File signature — a fixed byte match
//     like everything else above.
//   - .docx/.xlsx/.pptx are secretly ZIP files (same magic bytes as .zip
//     itself), so a plain .zip renamed to .docx would pass a bytes-only
//     check. Verified by requiring BOTH the ZIP signature AND the presence
//     of that format's specific internal path (e.g. word/document.xml) —
//     ZIP local file headers store entry names uncompressed, so this is a
//     cheap, dependency-free way to confirm which kind of OOXML file it is.
const ZIP_SIGNATURES = [[0x50,0x4B,0x03,0x04],[0x50,0x4B,0x05,0x06],[0x50,0x4B,0x07,0x08]];
export const MAGIC_BYTES = {
  "image/jpeg": [[0xFF, 0xD8, 0xFF]],
  "image/png":  [[0x89, 0x50, 0x4E, 0x47]],
  "image/gif":  [[0x47, 0x49, 0x46, 0x38]],
  "image/webp": "webp",
  "video/webm": [[0x1A, 0x45, 0xDF, 0xA3]],
  "video/ogg":  [[0x4F, 0x67, 0x67, 0x53]],
  "video/x-msvideo": "avi",
  "video/mp4":       "ftyp",
  "video/quicktime": "ftyp",
  "application/pdf": [[0x25, 0x50, 0x44, 0x46]],
  "application/zip":             ZIP_SIGNATURES,
  "application/x-zip-compressed": ZIP_SIGNATURES,
  "text/plain": "text",
  "text/csv":   "text",
  "application/xml": "xml",
  "text/xml":        "xml",
  "application/msword": [[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]],
  "application/vnd.ms-powerpoint": [[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "ooxml:word/document.xml",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":       "ooxml:xl/workbook.xml",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "ooxml:ppt/presentation.xml",
  // code/dev files — text-based, verified via looksLikeText; JSON-shaped
  // ones (.json/.ipynb — a notebook file IS a JSON document) get the
  // slightly stricter looksLikeJson check
  "text/x-python": "text", "text/javascript": "text", "text/jsx": "text",
  "text/typescript": "text", "text/tsx": "text", "text/markdown": "text",
  "text/x-java": "text", "text/x-c": "text", "text/x-c++": "text",
  "text/x-c-header": "text", "text/x-c++-header": "text",
  "text/css": "text", "text/html": "text", "application/sql": "text",
  "text/yaml": "text", "application/x-sh": "text",
  "application/json": "json", "application/x-ipynb+json": "json",
};
const bufferStartsWith = (buffer, bytes) => {
  if (buffer.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) if (buffer[i] !== bytes[i]) return false;
  return true;
};
const isZipSignature = (buffer) => ZIP_SIGNATURES.some(bytes => bufferStartsWith(buffer, bytes));
// No null bytes + valid UTF-8 in a leading sample = looks like real text.
// A renamed binary (exe, image, etc.) will almost always contain a null
// byte or invalid UTF-8 sequences within the first few KB.
const looksLikeText = (buffer) => {
  const sample = buffer.subarray(0, 8000);
  if (sample.includes(0x00)) return false;
  return !sample.toString("utf8").includes("\uFFFD");
};
export const verifyMagicBytes = (buffer, mimetype) => {
  const sig = Object.hasOwn(MAGIC_BYTES, mimetype) ? MAGIC_BYTES[mimetype] : undefined;
  // FAIL CLOSED. This used to return true for any type missing from the table, on
  // the assumption that the multer fileFilter had already restricted uploads to
  // ALLOWED. It hadn't: the filter deliberately lets application/octet-stream
  // through (client-encrypted uploads are opaque), so an UNencrypted upload that
  // claimed octet-stream skipped both the allowlist and the content check and
  // landed in the public gallery as-is.
  if (!sig) return false;
  if (sig === "webp") return bufferStartsWith(buffer, [0x52,0x49,0x46,0x46]) && buffer.slice(8,12).toString("ascii") === "WEBP";
  if (sig === "avi")  return bufferStartsWith(buffer, [0x52,0x49,0x46,0x46]) && buffer.slice(8,12).toString("ascii") === "AVI ";
  if (sig === "ftyp") return buffer.length >= 8 && buffer.slice(4,8).toString("ascii") === "ftyp";
  if (sig === "text") return looksLikeText(buffer);
  if (sig === "json") return looksLikeText(buffer) && /^[{[]/.test(buffer.subarray(0, 200).toString("utf8").trimStart());
  if (sig === "xml") return looksLikeText(buffer) && buffer.subarray(0, 200).toString("utf8").trimStart().startsWith("<");
  if (typeof sig === "string" && sig.startsWith("ooxml:")) {
    const internalPath = sig.slice(6);
    return isZipSignature(buffer) && buffer.includes(Buffer.from(internalPath));
  }
  return sig.some(bytes => bufferStartsWith(buffer, bytes));
};

// Defense in depth: the frontend's esc() already prevents the displayed name
// from causing HTML/script injection, but strip control characters and cap
// length here too, so nothing odd ever lands in storage or logs in the first place.
export const sanitizeOriginalName = (name) =>
  // eslint-disable-next-line no-control-regex -- intentional: stripping control chars is the point
  String(name).replace(/[\x00-\x1F\x7F]/g, "").slice(0, 255).trim() || "file";

// Most OSes have no registered MIME type for these extensions, so the
// browser-reported file.mimetype is unreliable (often an empty string) —
// the extension is the trustworthy signal here, not the claimed type. Only
// used to pick which canonical type to verify/store; the actual bytes are
// still checked against that type via verifyMagicBytes below, so a
// mismatched upload (e.g. a binary renamed to .py) is still rejected.
const CODE_EXT_TO_MIME = {
  ".py": "text/x-python", ".ipynb": "application/x-ipynb+json",
  ".js": "text/javascript", ".jsx": "text/jsx",
  ".ts": "text/typescript", ".tsx": "text/tsx",
  ".json": "application/json", ".md": "text/markdown",
  ".java": "text/x-java", ".c": "text/x-c", ".cpp": "text/x-c++",
  ".h": "text/x-c-header", ".hpp": "text/x-c++-header",
  ".css": "text/css", ".html": "text/html", ".sql": "application/sql",
  ".yml": "text/yaml", ".yaml": "text/yaml", ".sh": "application/x-sh",
};
// Browsers (notably on Linux, or for less common formats) often send
// application/octet-stream for files they can't type — including perfectly
// ordinary .docx/.pdf/.jpg uploads. Since octet-stream is no longer accepted as a
// type of its own for plain uploads, fall back to the extension for the allowed
// non-code formats too; the magic-byte check below still verifies the content.
const EXT_TO_MIME = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp",
  ".mp4": "video/mp4", ".webm": "video/webm", ".ogv": "video/ogg", ".mov": "video/quicktime", ".avi": "video/x-msvideo",
  ".pdf": "application/pdf", ".zip": "application/zip",
  ".txt": "text/plain", ".csv": "text/csv", ".xml": "application/xml",
  ".doc": "application/msword", ".ppt": "application/vnd.ms-powerpoint",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
export const resolveEffectiveMimetype = (originalname, reportedMimetype) => {
  const ext = path.extname(originalname).toLowerCase();
  if (CODE_EXT_TO_MIME[ext]) return CODE_EXT_TO_MIME[ext];
  if (!reportedMimetype || reportedMimetype === "application/octet-stream") return EXT_TO_MIME[ext] || reportedMimetype;
  return reportedMimetype;
};

