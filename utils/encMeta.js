// Validation of the metadata that accompanies a client-side-encrypted upload.
//
// The server can't look inside ciphertext, but it CAN refuse obviously malformed
// metadata. Previously any string up to multer's 1 MB field limit was accepted for
// every field, so anyone could store megabytes of junk per upload in MongoDB and
// create entries no client could ever decrypt. Everything here is checked for shape
// only — never for validity of the cryptography (the key never reaches us).
//
// Three ciphertext formats exist (v3 uses the v2 record layout with metadata binding):
//   v1  one AES-GCM blob (ciphertext + 16-byte tag), its own random IV in `iv`.
//   v2  chunked: a sequence of records, each  IV(12) | AES-GCM(chunk ≤ 1 MiB) , so
//       a large file can be encrypted/decrypted a chunk at a time instead of being
//       held in memory three times over. Chunk index and a last-chunk flag are bound
//       into each record's authenticated data, so reordering, dropping or appending
//       records is detected. `iv` is not used.
export const ENC_CHUNK_BYTES = 1024 * 1024;          // plaintext bytes per v2 record
export const ENC_RECORD_OVERHEAD = 12 + 16;           // IV + GCM tag
export const ENC_RECORD_BYTES = ENC_CHUNK_BYTES + ENC_RECORD_OVERHEAD;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const isBase64 = (s, maxLen) =>
  typeof s === "string" && s.length > 0 && s.length <= maxLen && s.length % 4 === 0 && BASE64.test(s);
const isIv = (s) => isBase64(s, 16) && Buffer.from(s, "base64").length === 12;

// Largest metadata fields we accept: a 255-byte name or a ~100-char MIME type,
// AES-GCM'd (+16) and base64'd, with generous headroom.
export const MAX_ENC_NAME_B64 = 2048;
export const MAX_ENC_MIME_B64 = 512;

// A v2 ciphertext is whole records, the last one possibly short but never smaller
// than IV + tag (an empty final chunk is still 28 bytes).
export const isValidV2Size = (size) =>
  Number.isInteger(size) && size >= ENC_RECORD_OVERHEAD &&
  (size % ENC_RECORD_BYTES === 0 || size % ENC_RECORD_BYTES >= ENC_RECORD_OVERHEAD);

// Returns an error message, or null when the metadata is well-formed.
export const validateEncryptedMeta = (body, ciphertextSize) => {
  const { iv, encryptedName, encryptedNameIV, encryptedMimeType, encryptedMimeTypeIV, encVersion } = body;
  const version = encVersion === undefined || encVersion === "1" ? 1 : encVersion === "2" ? 2 : encVersion === "3" ? 3 : 0;
  if (!version) return "Unsupported encryption format";
  if (!isBase64(encryptedName, MAX_ENC_NAME_B64) || !isBase64(encryptedMimeType, MAX_ENC_MIME_B64)) {
    return "Invalid encryption metadata";
  }
  if (!isIv(encryptedNameIV) || !isIv(encryptedMimeTypeIV)) return "Invalid encryption metadata";
  if (version === 1) {
    if (!isIv(iv)) return "Invalid encryption metadata";
  } else {
    if (iv !== undefined && iv !== "") return "Invalid encryption metadata"; // v2 carries its IVs inside the data
    if (!isValidV2Size(ciphertextSize)) return "Invalid encrypted file data";
  }
  return null;
};
export const encVersionOf = (body) => (body.encVersion === "3" ? 3 : body.encVersion === "2" ? 2 : 1);
