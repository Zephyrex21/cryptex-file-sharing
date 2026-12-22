import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { TextEncoder, TextDecoder } from "node:util";
import { ReadableStream } from "node:stream/web";

const source = readFileSync(new URL("../public/js/crypto.js", import.meta.url), "utf8");
const C = new Function("crypto", "btoa", "atob", "Blob", "TextEncoder", "TextDecoder",
  source + ";return {genAesKey,encryptFileChunked,decryptChunkedStream,decryptFileResponse,metadataBinding,ENC_CHUNK_BYTES,ENC_RECORD_BYTES};"
)(webcrypto, globalThis.btoa, globalThis.atob, Blob, TextEncoder, TextDecoder);
const stream = (bytes, stride) => {
  let offset=0;
  return new ReadableStream({ pull(controller) {
    if(offset===bytes.length){controller.close();return;}
    const end=Math.min(bytes.length,offset+stride);
    controller.enqueue(bytes.subarray(offset,end));offset=end;
  } });
};
describe("authenticated network streaming", () => {
  it.each([0,1,1048576,1048577,2097152])("handles arbitrary network boundaries for %i bytes", async size => {
    const key=await C.genAesKey(), binding=new Uint8Array(32).fill(7);
    const plain=Buffer.alloc(size,37);
    const encrypted=await C.encryptFileChunked(key,new Blob([plain]),binding);
    const bytes=new Uint8Array(await encrypted.arrayBuffer());
    const restored=await C.decryptChunkedStream(key,stream(bytes,13711),"text/plain",binding);
    expect(Buffer.from(await restored.arrayBuffer()).equals(plain)).toBe(true);
  });
  it("uses response body, not complete ciphertext blob; accepts a legacy v2 record", async () => {
    const key=await C.genAesKey(), plain=new Blob(["streamed"]);
    const cipher=await C.encryptFileChunked(key,plain);
    const blob=await C.decryptFileResponse(key,{body:cipher.stream(),blob:()=>{throw Error("buffered entire ciphertext");}},{encVersion:2},"text/plain");
    expect(await blob.text()).toBe("streamed");
  });
  it("rejects truncation, trailing bytes, wrong binding and swapped records", async()=>{
    const key=await C.genAesKey(), binding=new Uint8Array(32).fill(1);
    const blob=await C.encryptFileChunked(key,new Blob([Buffer.alloc(C.ENC_CHUNK_BYTES*2+13,3)]),binding);
    const bytes=new Uint8Array(await blob.arrayBuffer()),rec=C.ENC_RECORD_BYTES;
    const corrupt=[bytes.subarray(0,bytes.length-1),bytes.subarray(0,rec),new Uint8Array([...bytes.subarray(0,64)]),Buffer.concat([bytes,Buffer.from([1])]),Buffer.concat([bytes.subarray(rec,rec*2),bytes.subarray(0,rec),bytes.subarray(rec*2)])];
    for(const payload of corrupt)await expect(C.decryptChunkedStream(key,stream(payload,rec),undefined,binding)).rejects.toThrow();
    await expect(C.decryptChunkedStream(key,stream(bytes,rec),undefined,new Uint8Array(32))).rejects.toThrow();
  });
});
