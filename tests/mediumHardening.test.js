// MEDIUM audit fixes that live in the controllers: public downloads redirect to the
// storage CDN (token-gated ones never do), reads don't write, vault membership is
// atomic and cleaned up on failure.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PassThrough } from "stream";

const sb = vi.hoisted(() => ({
  upload: vi.fn(async (p) => ({ data: { path: p }, error: null })),
  getPublicUrl: vi.fn((p) => ({ data: { publicUrl: `https://proj.supabase.co/storage/v1/object/public/b/${p}` } })),
  move: vi.fn(async () => ({ error: null })),
  remove: vi.fn(async () => ({ error: null })),
}));
vi.mock("../config/supabase.js", () => ({ default: { storage: { from: () => sb } } }));
vi.mock("mongoose", () => ({ default: { connection: { collection: () => ({ insertOne: async () => ({ insertedId: "job" }), deleteOne: async () => {} }) }, startSession: vi.fn(async () => ({ withTransaction: async (f) => f(), endSession: async () => {} })) } }));
vi.mock("../models/File.js", () => ({
  default: { exists: async () => null, create: vi.fn(), findById: vi.fn(), find: vi.fn(), findOne: vi.fn(), deleteOne: vi.fn(), updateOne: vi.fn(), countDocuments: vi.fn() },
}));
vi.mock("../models/Folder.js", () => ({ default: { create: vi.fn(), findById: vi.fn(), find: vi.fn(), updateOne: vi.fn() } }));

const File = (await import("../models/File.js")).default;
const Folder = (await import("../models/Folder.js")).default;
const { previewFile, downloadFile, getAllFiles, uploadFile } = await import("../controllers/fileUpload.js");
const { getAllFolders } = await import("../controllers/folderController.js");

const mockRes = () => {
  const res = new PassThrough();
  res.headers = {};
  res.setHeader = (k, v) => { res.headers[k.toLowerCase()] = v; };
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.redirect = vi.fn().mockReturnValue(res);
  return res;
};
const req = (extra = {}) => ({ params: { id: "1" }, headers: {}, query: {}, body: {}, ...extra });
const URL_ = "https://proj.supabase.co/storage/v1/object/public/b/abc.png";
const pub = (extra = {}) => ({ _id: "1", visibility: "public", encrypted: false, fileType: "image/png", originalName: "pic.png", fileUrl: URL_, ...extra });

beforeEach(() => {
  [File, Folder].forEach((m) => Object.values(m).forEach((fn) => fn.mockReset?.()));
  sb.remove.mockClear(); sb.upload.mockClear();
  delete process.env.REDIRECT_PUBLIC_DOWNLOADS;
  global.fetch = vi.fn(async () => new Response("bytes"));
});
afterEach(() => { delete process.env.REDIRECT_PUBLIC_DOWNLOADS; });

describe("public files are served by a redirect to storage, not proxied through this server", () => {
  it("an inline-safe type (image) previews via a 302 to the storage URL — the server never touches the bytes", async () => {
    File.findById.mockResolvedValue(pub());
    const res = mockRes();
    await previewFile(req(), res);
    expect(res.redirect).toHaveBeenCalledWith(302, URL_);
    expect(global.fetch).not.toHaveBeenCalled();
  });
  it("a download redirects with ?download=<name> so storage sends Content-Disposition: attachment (name is URL-encoded)", async () => {
    File.findById.mockResolvedValue(pub({ originalName: "my résumé & notes.png" }));
    const res = mockRes();
    await downloadFile(req(), res);
    const [status, target] = res.redirect.mock.calls[0];
    expect(status).toBe(302);
    expect(target).toBe(`${URL_}?download=${encodeURIComponent("my résumé & notes.png")}`);
    expect(new URL(target).searchParams.get("download")).toBe("my résumé & notes.png");
  });
  it("a type that must never render inline (html) is redirected as a forced DOWNLOAD even from /preview", async () => {
    File.findById.mockResolvedValue(pub({ fileType: "text/html", originalName: "page.html" }));
    const res = mockRes();
    await previewFile(req(), res);
    expect(res.redirect.mock.calls[0][1]).toMatch(/\?download=page\.html$/);
  });
  it("a URL that already has a query string gets &download=", async () => {
    File.findById.mockResolvedValue(pub({ fileUrl: URL_ + "?v=2" }));
    const res = mockRes();
    await downloadFile(req(), res);
    expect(res.redirect.mock.calls[0][1]).toBe(`${URL_}?v=2&download=pic.png`);
  });
  it("the redirect is only cached briefly and privately", async () => {
    File.findById.mockResolvedValue(pub());
    const res = mockRes();
    await previewFile(req(), res);
    expect(res.headers["cache-control"]).toBe("private, max-age=60");
  });
  it("a public file in a PUBLIC folder is redirected too", async () => {
    File.findById.mockResolvedValue(pub({ folderId: "fo1" }));
    Folder.findById.mockResolvedValue({ _id: "fo1", visibility: "public" });
    const res = mockRes();
    await previewFile(req(), res);
    expect(res.redirect).toHaveBeenCalled();
  });

  it("NEVER for gated files: private, encrypted, or inside a private folder are still proxied (their storage URL must stay hidden)", async () => {
    const cases = [
      [pub({ visibility: "private", shareToken: "tok", tokenExpiresAt: null }), null, { token: "tok" }],
      [pub({ visibility: "private", encrypted: true, shareToken: "tok", tokenExpiresAt: null, fileType: "application/octet-stream" }), null, { token: "tok" }],
      [pub({ folderId: "fo1" }), { _id: "fo1", visibility: "private", shareToken: "ftok", tokenExpiresAt: null }, { token: "ftok" }],
    ];
    for (const [file, folder, query] of cases) {
      global.fetch.mockClear();
      File.findById.mockResolvedValue(file); Folder.findById.mockResolvedValue(folder);
      const res = mockRes();
      await previewFile(req({ query }), res);
      expect(res.redirect, JSON.stringify(file)).not.toHaveBeenCalled();
      expect(global.fetch).toHaveBeenCalledTimes(1);
    }
  });
  it("a refused request is still refused (no redirect before the access check)", async () => {
    File.findById.mockResolvedValue(pub({ visibility: "private", shareToken: "tok", tokenExpiresAt: null }));
    const res = mockRes();
    await previewFile(req(), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.redirect).not.toHaveBeenCalled();
  });
  it("legacy files without a storage URL fall back to proxying; REDIRECT_PUBLIC_DOWNLOADS=false turns the feature off", async () => {
    File.findById.mockResolvedValue(pub({ fileUrl: undefined, cloudinaryUrl: "https://legacy/x.png" }));
    let res = mockRes(); await previewFile(req(), res);
    expect(res.redirect).not.toHaveBeenCalled(); expect(global.fetch).toHaveBeenCalled();

    global.fetch.mockClear();
    process.env.REDIRECT_PUBLIC_DOWNLOADS = "false";
    File.findById.mockResolvedValue(pub());
    res = mockRes(); await previewFile(req(), res);
    expect(res.redirect).not.toHaveBeenCalled(); expect(global.fetch).toHaveBeenCalled();
  });
});

describe("read endpoints do not write", () => {
  const chain = (rows) => { const q = { select: vi.fn(() => q), sort: vi.fn(() => q), skip: vi.fn(() => q), limit: vi.fn(() => q), lean: vi.fn(() => q), then: (ok, bad) => Promise.resolve(rows).then(ok, bad) }; return q; };

  it("GET files: a legacy document with no token is returned as-is — no save, no update (it used to write during the read)", async () => {
    Folder.find.mockReturnValue({ lean: async () => [] });
    const q = chain([{ _id: "a", visibility: "public", originalName: "old.png", createdAt: new Date() }]);
    File.find.mockReturnValue(q);
    const res = mockRes();
    await getAllFiles(req({ query: {} }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(File.updateOne).not.toHaveBeenCalled();
    expect(File.create).not.toHaveBeenCalled();
    expect(res.json.mock.calls[0][0].files).toHaveLength(1);
  });
  it("GET files uses lean() and never selects the owner's key hash", async () => {
    Folder.find.mockReturnValue({ lean: async () => [] });
    const q = chain([]); File.find.mockReturnValue(q);
    await getAllFiles(req({ query: {} }), mockRes());
    expect(q.lean).toHaveBeenCalled();
    expect(q.select).toHaveBeenCalledWith("-manageKeyHash");
  });
  it("GET files: lean rows still serialise correctly — private fields stripped, hash never present", async () => {
    Folder.find.mockReturnValue({ lean: async () => [] });
    File.find.mockReturnValue(chain([{ _id: "a", visibility: "public", fileUrl: "https://s/a", manageKeyHash: "deadbeef", shareToken: "t" }]));
    const res = mockRes();
    await getAllFiles(req({ query: {} }), res);
    const f = res.json.mock.calls[0][0].files[0];
    expect(f.fileUrl).toBe("https://s/a");
    expect(f.manageKeyHash).toBeUndefined();
  });
  it("GET folders: a legacy folder with no token is returned as-is — no save", async () => {
    const save = vi.fn();
    Folder.find.mockReturnValue({ sort: async () => [{ _id: "f", name: "Old", visibility: "public", files: [], save, toJSON() { return { _id: "f", name: "Old" }; } }] });
    const res = mockRes();
    await getAllFolders(req(), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(save).not.toHaveBeenCalled();
  });
});

describe("vault membership is atomic and cleaned up on failure", () => {
  const IV = "AAAAAAAAAAAAAAAA";
  const vaultReq = () => ({
    file: { buffer: Buffer.alloc(40), size: 40, mimetype: "application/octet-stream", originalname: "e.bin" },
    body: { encrypted: "true", iv: IV, encryptedName: "Ym9keQ==", encryptedNameIV: IV, encryptedMimeType: "Ym9keQ==", encryptedMimeTypeIV: IV, vaultFolderId: "v1" },
    query: { token: "vt" }, headers: {},
  });
  const vault = { _id: "v1", encrypted: true, visibility: "private", shareToken: "vt", tokenExpiresAt: null, files: [] };

  it("uses one $addToSet — it never rewrites the whole folder document", async () => {
    Folder.findById.mockResolvedValue({ ...vault, save: vi.fn() });
    File.create.mockImplementation(async (d) => ({ _id: "f1", ...d }));
    const res = mockRes();
    await uploadFile(vaultReq(), res);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(Folder.updateOne).toHaveBeenCalledWith({ _id: "v1" }, { $addToSet: { files: "f1" } });
  });
  it("if recording membership fails, the new file record AND the stored object are removed (no invisible orphan)", async () => {
    Folder.findById.mockResolvedValue({ ...vault, save: vi.fn() });
    File.create.mockImplementation(async (d) => ({ _id: "f1", ...d }));
    Folder.updateOne.mockRejectedValue(new Error("db down"));
    File.deleteOne.mockResolvedValue({});
    const res = mockRes();
    await uploadFile(vaultReq(), res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(File.deleteOne).toHaveBeenCalledWith({ _id: "f1" });
    expect(sb.remove).toHaveBeenCalled();
  });
  it("non-string multipart fields (operator smuggling) are refused outright", async () => {
    const r = vaultReq(); r.body.vaultFolderId = { $ne: null };
    const res = mockRes();
    await uploadFile(r, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(Folder.findById).not.toHaveBeenCalled();
    const r2 = vaultReq(); r2.body.encVersion = ["2"];
    const res2 = mockRes(); await uploadFile(r2, res2);
    expect(res2.status).toHaveBeenCalledWith(400);
  });
});
