import crypto from "crypto";

// Accountless capability model: share tokens grant reads; random creator
// management keys grant mutations. Historical items lacking a management key
// are read-only in production. The old behavior exists only in test fixtures.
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
export const mutationDeniedMessage = (_doc, noun = "file") =>
  `Only this ${noun}'s owner can change it — a read token is not a management key`;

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
const legacyMutation = (req, doc, options) => process.env.NODE_ENV === "test" && process.env.ALLOW_LEGACY_MUTATION === "true" &&
  !isOwned(doc) && (doc.visibility !== "private" || hasValidToken(req, doc, options));

export const canMutateFile = (req, file) => hasManageKey(req, file) || legacyMutation(req, file);
export const canDeleteFile = (req, file) => hasManageKey(req, file) || legacyMutation(req, file, { allowExpired: true });

// FOLDERS — reading (listing / zip). A folder's name/metadata is always plain
// text, even for an encrypted vault, so there's no encrypted bypass: a private
// folder always needs a real token match. Public folders are readable by all.
export const canAccessFolder = (req, folder) => {
  if (folder.visibility !== "private") return true;
  return hasValidToken(req, folder);
};

// FOLDERS — mutating (rename/visibility/membership/upload-into-vault). Reading a
// public folder is open to everyone; changing one is not, once it has an owner.
export const canMutateFolder = (req, folder) => hasManageKey(req, folder) || legacyMutation(req, folder);
export const canDeleteFolder = (req, folder) => hasManageKey(req, folder) || legacyMutation(req, folder, { allowExpired: true });
export const canMoveFile = (req, file) => canMutateFile(req, file) ||
  (process.env.NODE_ENV === "test" && process.env.ALLOW_LEGACY_MUTATION === "true" && !isOwned(file) &&
    tokenMatches(req.query.fileToken || req.headers["x-file-token"], file));
export const canLeaveFolder = (req, folder) => canMutateFolder(req, folder) ||
  (process.env.NODE_ENV === "test" && process.env.ALLOW_LEGACY_MUTATION === "true" && !isOwned(folder) &&
    tokenMatches(req.query.sourceToken || req.headers["x-source-token"], folder));
