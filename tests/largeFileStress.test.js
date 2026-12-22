import { it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createHash, webcrypto } from "node:crypto";
import { TextEncoder, TextDecoder } from "node:util";

const source = readFileSync(new URL("../public/js/crypto.js", import.meta.url), "utf8");
const C = new Function("crypto", "btoa", "atob", "Blob", "TextEncoder", "TextDecoder",
  source + ";return {genAesKey,encryptFileChunked,decryptChunkedBlob,decryptChunkedStream,encryptedSizeV3,ENC_CHUNK_BYTES};"
)(webcrypto, globalThis.btoa, globalThis.atob, Blob, TextEncoder, TextDecoder);

it("round-trips a near-limit v3 file with bounded chunk reads and detects late corruption", async () => {
  const n = 49 * 1024 * 1024 + 901;
  const key = await C.genAesKey();
  const binding = new Uint8Array(32).fill(11);
  let maxRead = 0, reads = 0;
  const digest = createHash("sha256");
  const file = { size: n, slice(start, end) {
    const length = end - start;
    maxRead = Math.max(maxRead, length); reads++;
    const part = Buffer.alloc(length, (start / C.ENC_CHUNK_BYTES) % 251);
    digest.update(part);
    return new Blob([part]);
  } };
  const before = process.memoryUsage().rss;
  const cipher = await C.encryptFileChunked(key, file, binding);
  const afterEncrypt = process.memoryUsage().rss;
  expect(cipher.size).toBe(C.encryptedSizeV3(n));
  expect(maxRead).toBe(C.ENC_CHUNK_BYTES);
  expect(reads).toBe(Math.ceil(n / C.ENC_CHUNK_BYTES));
  const restored = await C.decryptChunkedStream(key, cipher.stream(), "application/octet-stream", binding);
  expect(restored.size).toBe(n);
  const actual = createHash("sha256");
  for await (const part of restored.stream()) actual.update(part);
  expect(actual.digest("hex")).toBe(digest.digest("hex"));
  const afterDecrypt = process.memoryUsage().rss;
  const tail = new Uint8Array(await cipher.slice(-1).arrayBuffer()); tail[0] ^= 1;
  await expect(C.decryptChunkedStream(key, new Blob([cipher.slice(0,-1),tail]).stream(), undefined,binding)).rejects.toThrow();
  console.log(JSON.stringify({ plaintextMiB:n/1048576,maxReadMiB:maxRead/1048576,records:reads,rssMiB:[before,afterEncrypt,afterDecrypt].map(x=>Math.round(x/1048576)) }));
}, 30000);
