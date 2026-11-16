import crypto from "crypto";

// ── Item access rules ────────────────────────────────────────────────────────
// This app has no login/user system — it's a personal, share-by-link drop box,
// so access is capability-based:
//
//   • PRIVATE items need their own current, unexpired share token everywhere the
//     _id could be used: reading, downloading AND mutating.
//   • PUBLIC items are readable by anyone (they're in the gallery). Changing one
//     needs the creator's MANAGE KEY (see below) — except items that predate
//     ownership, which stay open exactly as they were.
//   • Files inside a private folder, and encrypted files, are token-gated too
//     (see canReadFile).
//
// Revocation has to be real: a token is always compared against the CURRENT,
// freshly-loaded document, so regenerating it (the app's "revoke") takes effect
// on the very next request.
//
// maxViews is deliberately NOT re-checked in the by-id routes. It limits how many
// times the *share link itself* can be opened (enforced atomically in
// getFileByToken/getFolderByToken, where viewCount is incremented) — not how many
// follow-up requests one legitimately-opened view may make; re-checking it there
// would break open-then-download the moment maxViews was 1.

// ── Ownership ("manage key") ─────────────────────────────────────────────────
// There are still no accounts, but every item created from now on is born with
// a random 256-bit MANAGE KEY. Only its SHA-256 hash is stored; the plain key is
// returned once, to the creator, and kept by their browser. For a PUBLIC item
// that carries a hash, rename/delete/visibility/folder changes now require that
// key — so a stranger can no longer delete a public file or flip it private and
// walk off with the only token. Public items created BEFORE this existed have no
// hash and stay open exactly as before (the server can't know who owns them).
// Private items keep their original rule (the current share token is enough);
// the manage key is accepted there too, so an owner never gets locked out.
//
// The key travels in the X-Manage-Key header (never in a URL, so it can't end up
// in access logs). The client may send several keys, comma-separated, when one
// request touches more than one item (e.g. moving a file between folders).
export const newManageKey = () => crypto.randomBytes(32).toString("base64url");
export const hashManageKey = (key) => crypto.createHash("sha256").update(String(key)).digest("hex");

const MAX_MANAGE_KEYS = 6;
const providedManageKeys = (req) => {
  const raw = req.headers?.["x-manage-key"];
  const text = Array.isArray(raw) ? raw.join(",") : String(raw || "");
  return text.split(",").map((k) => k.trim()).filter((k) => k && k.length <= 200).slice(0, MAX_MANAGE_KEYS);
};
export const hasManageKey = (req, doc) => {
  if (!doc || typeof doc.manageKeyHash !== "string") return false;
  const want = Buffer.from(doc.manageKeyHash, "hex");
  if (want.length !== 32) return false;
  for (const key of providedManageKeys(req)) {
    const got = crypto.createHash("sha256").update(key).digest();
    if (crypto.timingSafeEqual(got, want)) return true;
  }
  return false;
};
const isOwned = (doc) => typeof doc?.manageKeyHash === "string" && doc.manageKeyHash.length > 0;

// Error text for a refused change. A private item is refused for want of its
// token; a public, owned one for want of the owner's key.
export const mutationDeniedMessage = (doc, noun = "file") =>
  doc?.visibility === "private"
    ? (noun === "folder"
        ? "Private folder — a valid, unexpired token is required"
        : "This file is private — a valid share token is required")
    : `Only this ${noun}'s owner can change it — the management key stays in the browser that created it`;

// Token match + expiry re-check against a *specific, freshly-loaded*
// document — freshly-loaded matters, because it means a regenerated token
// (the app's own "revoke" mechanism) is compared against the CURRENT
// shareToken, not a stale one a caller might be holding on to.
//
// Deliberately does NOT re-check maxViews here. maxViews is a limit on how
// many times the *share link itself* can be opened (enforced atomically in
// getFileByToken/getFolderByToken, where viewCount is incremented) — not a
// cap on how many follow-up requests one legitimately-opened view is allowed
// to make. Re-checking it here would break the normal flow (open the link,
// then download/preview/manage what it unlocked) the moment maxViews was
// set to 1.
const tokenMatches = (token, doc, { allowExpired = false } = {}) => {
  if (!token || token !== doc.shareToken) return false;
  if (!allowExpired && doc.tokenExpiresAt && doc.tokenExpiresAt < new Date()) return false;
  return true;
};
const hasValidToken = (req, doc, opts) =>
  tokenMatches(req.query.token || req.headers["x-share-token"], doc, opts);

// FILES — reading bytes/metadata (getSingleFile/previewFile/downloadFile).
//
//  • A private, UNENCRYPTED file needs its own current, unexpired token.
//  • An ENCRYPTED file used to be served to anyone holding its bare id (the key
//    was "the real protection"). That made expiry, view limits and "regenerate
//    token" decorative: an old link kept working forever. The ciphertext now
//    needs a valid token too — the file's own, or, for a file inside a vault,
//    the vault's. Sending the token doesn't weaken E2E: it was never the key.
//  • A PUBLIC file that sits inside a PRIVATE folder is only hidden from the
//    gallery, its URL used to work for anyone who had ever seen the id. It now
//    needs the folder's current, unexpired token (so regenerating or expiring
//    the folder token really revokes its contents).
//
// `folder` is the file's parent folder document (or null). Pass it whenever
// file.folderId is set — see loadParentFolder in controllers/fileUpload.js.
export const canReadFile = (req, file, folder = null) => {
  const inPrivateFolder = !!folder && folder.visibility === "private";
  if (file.encrypted) return inPrivateFolder ? hasValidToken(req, folder) : hasValidToken(req, file);
  if (file.visibility === "private") return hasValidToken(req, file);
  return inPrivateFolder ? hasValidToken(req, folder) : true;
};
// Kept for callers that have no folder context: identical to canReadFile with no
// parent folder (note: encrypted files now need their token here as well).
export const canAccessFile = (req, file) => canReadFile(req, file, null);

// FILES — mutating (rename/delete/visibility). There's no encrypted bypass:
// the content being unreadable doesn't make deleting or re-sharing it harmless.
//   owner's manage key  → always
//   private file        → its current, unexpired token
//   public file         → open only if it predates ownership (no manageKeyHash)
export const canMutateFile = (req, file) => {
  if (hasManageKey(req, file)) return true;
  if (file.visibility === "private") return hasValidToken(req, file);
  return !isOwned(file);
};

// DELETING. Same as canMutateFile except an EXPIRED token still works for a
// private item — expiry exists to stop *reading* a link, and it must not strand
// an owner's own data. The token must still be the CURRENT one.
export const canDeleteFile = (req, file) => {
  if (hasManageKey(req, file)) return true;
  if (file.visibility === "private") return hasValidToken(req, file, { allowExpired: true });
  return !isOwned(file);
};

// FOLDERS — reading (listing / zip). A folder's name/metadata is always plain
// text, even for an encrypted vault, so there's no encrypted bypass: a private
// folder always needs a real token match. Public folders are readable by all.
export const canAccessFolder = (req, folder) => {
  if (folder.visibility !== "private") return true;
  return hasValidToken(req, folder);
};

// FOLDERS — mutating (rename/visibility/membership/upload-into-vault). Reading a
// public folder is open to everyone; changing one is not, once it has an owner.
export const canMutateFolder = (req, folder) => {
  if (hasManageKey(req, folder)) return true;
  if (folder.visibility === "private") return hasValidToken(req, folder);
  return !isOwned(folder);
};
export const canDeleteFolder = (req, folder) => {
  if (hasManageKey(req, folder)) return true;
  if (folder.visibility === "private") return hasValidToken(req, folder, { allowExpired: true });
  return !isOwned(folder);
};

// Changing a FILE's folder membership (e.g. removing it from a folder). The
// request's single ?token= normally belongs to the FOLDER, so the file's own
// token may arrive separately as ?fileToken= (or X-File-Token).
export const canMoveFile = (req, file) => {
  if (hasManageKey(req, file)) return true;
  if (file.visibility === "private") {
    return hasValidToken(req, file) || tokenMatches(req.query.fileToken || req.headers["x-file-token"], file);
  }
  return !isOwned(file);
};

// The folder a file is being moved OUT of. Moving a file between two private
// folders involves two different tokens, but a request only has one ?token= —
// so the source folder's token can arrive separately as ?sourceToken= (or an
// X-Source-Token header). The destination's token is accepted too, which covers
// the common case of one token being enough.
export const canLeaveFolder = (req, folder) => {
  if (canMutateFolder(req, folder)) return true;
  return tokenMatches(req.query.sourceToken || req.headers["x-source-token"], folder);
};
