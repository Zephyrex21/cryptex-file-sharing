// Drives the REAL router over HTTP to prove the upload limits hold against hostile
// multipart bodies (audit: multer's defaults were unlimited fields/parts at 1 MB
// each, and a request with no Content-Length skipped the size pre-check).
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import net from "net";

const stored = vi.hoisted(() => ({ uploads: [] }));
vi.mock("../config/supabase.js", () => ({
  default: { storage: { from: () => ({
    upload: async (p, _b, opts) => { stored.uploads.push({ p, opts }); return { data: { path: p }, error: null }; },
    getPublicUrl: (p) => ({ data: { publicUrl: `https://proj.supabase.co/storage/v1/object/public/b/${p}` } }),
    move: async () => ({ error: null }), remove: async () => ({ error: null }),
  }) } },
}));
vi.mock("../models/File.js", () => ({ default: { create: vi.fn(async (d) => ({ _id: "f1", ...d })), findById: vi.fn(), deleteOne: vi.fn() } }));
vi.mock("../models/Folder.js", () => ({ default: { updateOne: vi.fn(), findById: vi.fn() } }));

let srv, port, base;
beforeAll(async () => {
  const router = (await import("../routes/FileUpload.js")).default;
  const app = express();
  app.use(express.json());
  app.use("/api/files", router);
  srv = app.listen(0);
  port = srv.address().port;
  base = `http://127.0.0.1:${port}/api/files`;
});
afterAll(() => srv?.close());

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
const png = () => new Blob([PNG], { type: "image/png" });
const post = (fd) => fetch(`${base}/upload`, { method: "POST", body: fd });
const IV = "AAAAAAAAAAAAAAAA";
const encFields = (fd) => { for (const [k, v] of Object.entries({ iv: IV, encryptedName: "Ym9keQ==", encryptedNameIV: IV, encryptedMimeType: "Ym9keQ==", encryptedMimeTypeIV: IV })) fd.append(k, v); };

describe("multer limits (fields / parts / field size / files)", () => {
  it("a normal upload still works", async () => {
    const fd = new FormData(); fd.append("file", png(), "p.png");
    expect((await post(fd)).status).toBe(201);
  });
  it("a normal ENCRYPTED upload (the most fields we ever send) still works", async () => {
    const fd = new FormData(); fd.append("encrypted", "true"); encFields(fd);
    fd.append("vaultFolderId", "x".repeat(24)); fd.append("encVersion", "1");
    fd.append("file", new Blob([new Uint8Array(40)], { type: "application/octet-stream" }), "e.bin");
    const r = await post(fd);
    expect([201, 400, 403, 404]).toContain(r.status); // reached the controller: not stopped by a limit
    expect(r.status).not.toBe(413);
  });
  it("hundreds of junk text fields → refused before they are buffered", async () => {
    const fd = new FormData(); fd.append("file", png(), "p.png");
    for (let i = 0; i < 300; i++) fd.append(`junk${i}`, "x");
    expect((await post(fd)).status).toBeGreaterThanOrEqual(400);
  });
  it("a text field bigger than 8 KB → refused (it used to be allowed up to 1 MB each)", async () => {
    const fd = new FormData(); fd.append("file", png(), "p.png"); fd.append("encryptedName", "A".repeat(20_000));
    expect((await post(fd)).status).toBeGreaterThanOrEqual(400);
  });
  it("more than one file part → refused", async () => {
    const fd = new FormData(); fd.append("file", png(), "a.png"); fd.append("file", png(), "b.png");
    expect((await post(fd)).status).toBeGreaterThanOrEqual(400);
  });
  it("an encrypted upload with junk metadata is refused by validation, never stored", async () => {
    stored.uploads.length = 0;
    const fd = new FormData(); fd.append("encrypted", "true");
    for (const [k, v] of Object.entries({ iv: "a", encryptedName: "b", encryptedNameIV: "c", encryptedMimeType: "d", encryptedMimeTypeIV: "e" })) fd.append(k, v);
    fd.append("file", new Blob([new Uint8Array(40)], { type: "application/octet-stream" }), "e.bin");
    const r = await post(fd);
    expect(r.status).toBe(400);
    expect(stored.uploads).toHaveLength(0);
  });
  it("a valid v2 (chunked) upload is accepted when the size is whole records, refused when it isn't", async () => {
    const mk = (size) => { const fd = new FormData(); fd.append("encrypted", "true"); fd.append("encVersion", "2");
      for (const [k, v] of Object.entries({ encryptedName: "Ym9keQ==", encryptedNameIV: IV, encryptedMimeType: "Ym9keQ==", encryptedMimeTypeIV: IV })) fd.append(k, v);
      fd.append("file", new Blob([new Uint8Array(size)], { type: "application/octet-stream" }), "e.bin"); return fd; };
    const ok = await post(mk(28 + 100)); const bad = await post(mk(10));
    expect(ok.status).toBe(201);
    const body = await ok.json();
    expect(body.file.encVersion).toBe(2);
    expect(body.manageKey).toBeTruthy();
    expect(bad.status).toBe(400);
  });
});

describe("Content-Length is required (chunked bodies used to skip the size pre-check)", () => {
  const raw = (head, body = "") => new Promise((resolve, reject) => {
    const s = net.connect(port, "127.0.0.1", () => s.write(head + body));
    let out = ""; s.on("data", (d) => { out += d; if (/\r\n\r\n/.test(out)) { s.destroy(); resolve(out); } });
    s.on("error", reject); setTimeout(() => { s.destroy(); resolve(out); }, 2000);
  });
  it("a chunked upload without Content-Length → 411", async () => {
    const head = `POST /api/files/upload HTTP/1.1\r\nHost: x\r\nContent-Type: multipart/form-data; boundary=b\r\nTransfer-Encoding: chunked\r\n\r\n`;
    const res = await raw(head, "0\r\n\r\n");
    expect(res).toMatch(/^HTTP\/1\.1 411/);
  });
  it("a declared size over the limit → 413 before any body is read", async () => {
    const head = `POST /api/files/upload HTTP/1.1\r\nHost: x\r\nContent-Type: multipart/form-data; boundary=b\r\nContent-Length: ${60 * 1024 * 1024}\r\n\r\n`;
    expect(await raw(head)).toMatch(/^HTTP\/1\.1 413/);
  });
});

describe("storage never receives a renderable page", () => {
  it("an uploaded .html is stored with Content-Type text/plain (its real type stays in the database)", async () => {
    stored.uploads.length = 0;
    const fd = new FormData(); fd.append("file", new Blob(["<html><body>phish</body></html>"], { type: "text/html" }), "login.html");
    const r = await post(fd); const j = await r.json();
    expect(r.status).toBe(201);
    expect(stored.uploads[0].opts.contentType).toBe("text/plain");
    expect(j.file.fileType).toBe("text/html");
  });
  it("a PNG keeps image/png", async () => {
    stored.uploads.length = 0;
    const fd = new FormData(); fd.append("file", png(), "p.png"); await post(fd);
    expect(stored.uploads[0].opts.contentType).toBe("image/png");
  });
});
