// Regression tests for the high-severity audit findings:
//   S1 upload allowlist bypass via application/octet-stream
//   S2 private folders only hid the listing — their files stayed reachable by id
//   S3 encrypted ciphertext ignored token expiry / regeneration
//   S4 anyone could delete / rename / privatise any public item (ownership keys)
//   P2 streaming proxy: abort on disconnect, timeout, Range
import { describe, it, expect, vi, beforeEach } from "vitest";
import { PassThrough, Readable } from "stream";
import https from "node:https";
import { EventEmitter } from "node:events";
import { ReadableStream } from "stream/web";

const sb = vi.hoisted(() => ({
  upload: vi.fn(async (p) => ({ data: { path: p }, error: null })),
  getPublicUrl: vi.fn((p) => ({ data: { publicUrl: `https://proj.supabase.co/storage/v1/object/public/b/${p}` } })),
  move: vi.fn(async () => ({ error: null })),
  remove: vi.fn(async () => ({ error: null })),
}));
const session = vi.hoisted(() => ({ withTransaction: vi.fn(async (fn) => fn()), endSession: vi.fn(async () => {}) }));
vi.mock("../config/supabase.js", () => ({ default: { storage: { from: () => sb } } }));
vi.mock("mongoose", () => ({ default: { startSession: vi.fn(async () => session) } }));
vi.mock("../models/File.js", () => ({
  default: { create: vi.fn(), findById: vi.fn(), find: vi.fn(), findOne: vi.fn(), findByIdAndUpdate: vi.fn(), updateMany: vi.fn(), updateOne: vi.fn(), bulkWrite: vi.fn() },
}));
vi.mock("../models/Folder.js", () => ({ default: { create: vi.fn(), findById: vi.fn(), find: vi.fn(), findByIdAndUpdate: vi.fn() } }));

// These tests exercise the streaming PROXY; public-file redirects have their own tests.
process.env.REDIRECT_PUBLIC_DOWNLOADS = "false";

const File = (await import("../models/File.js")).default;
const Folder = (await import("../models/Folder.js")).default;
const auth = await import("../middleware/auth.js");
const { uploadFile, createLink, getSingleFile, previewFile, downloadFile, downloadFilesZip, verifyMagicBytes, renameFile, deleteFile, setVisibility } =
  await import("../controllers/fileUpload.js");
const { createFolder, renameFolder, deleteFolder, setFolderVisibility, addFileToFolder } = await import("../controllers/folderController.js");
const { toClientFile, toClientFolder } = await import("../utils/clientView.js");

const mockRes = () => {
  const res = new PassThrough();
  res.headers = {};
  res.setHeader = (k, v) => { res.headers[k.toLowerCase()] = v; };
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
};
const jsonOf = (res) => res.json.mock.calls[0]?.[0];
const req = (extra = {}) => ({ params: { id: "1" }, headers: {}, query: {}, body: {}, ...extra });

beforeEach(() => {
  for (const m of [File, Folder]) Object.values(m).forEach((fn) => fn.mockReset?.());
  sb.upload.mockClear(); sb.move.mockClear(); sb.remove.mockClear();
  sb.move.mockImplementation(async () => ({ error: null }));
  session.withTransaction.mockClear();
});

// ───────────────────────────── S1 ─────────────────────────────
describe("S1 — a plain upload can't dodge the allowlist by claiming application/octet-stream", () => {
  const plain = (name, mimetype, buffer) => ({
    file: { buffer, size: buffer.length, mimetype, originalname: name },
    body: {}, query: {}, headers: {},
  });
  beforeEach(() => { File.create.mockImplementation(async (d) => ({ _id: "f1", ...d })); });

  it("verifyMagicBytes fails CLOSED for a type it has no signature for (it used to return true)", () => {
    expect(verifyMagicBytes(Buffer.from("MZ\x90\x00anything"), "application/octet-stream")).toBe(false);
    expect(verifyMagicBytes(Buffer.from("x"), "application/x-msdownload")).toBe(false);
    expect(verifyMagicBytes(Buffer.from("x"), "constructor")).toBe(false); // no prototype-key tricks
  });

  it("rejects even valid plaintext files in secure production mode", async () => {
    vi.stubEnv("ALLOW_LEGACY_PLAINTEXT_UPLOADS", "false");
    try {
      const res=mockRes();
      await uploadFile(plain("hello.txt","text/plain",Buffer.from("hello")),res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(sb.upload).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); }
  });

  it("an .exe claiming octet-stream → 400, nothing stored", async () => {
    const res = mockRes();
    await uploadFile(plain("setup.exe", "application/octet-stream", Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200, 1)])), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(sb.upload).not.toHaveBeenCalled();
    expect(File.create).not.toHaveBeenCalled();
  });

  it("an extension-less binary claiming octet-stream → 400", async () => {
    const res = mockRes();
    await uploadFile(plain("payload", "application/octet-stream", Buffer.alloc(300, 7)), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(sb.upload).not.toHaveBeenCalled();
  });

  it("a real PNG that the browser typed as octet-stream is still accepted (typed by extension, then content-checked)", async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
    const res = mockRes();
    await uploadFile(plain("pic.png", "application/octet-stream", png), res);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(File.create.mock.calls[0][0].fileType).toBe("image/png");
  });

  it("…but an .exe renamed .png (octet-stream) fails the content check", async () => {
    const res = mockRes();
    await uploadFile(plain("evil.png", "application/octet-stream", Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200, 1)])), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(sb.upload).not.toHaveBeenCalled();
  });
});

// ───────────────────────────── S2 ─────────────────────────────
describe("S2 — a private folder really protects the files inside it", () => {
  const privFolder = { _id: "fo1", visibility: "private", shareToken: "foldtok", tokenExpiresAt: null, files: ["f1"] };
  const pubFileInFolder = (extra = {}) => ({
    _id: "f1", visibility: "public", encrypted: false, shareToken: "filetok", folderId: "fo1", originalName: "a.png", fileType: "image/png",
    fileUrl: "https://s/x", filePath: "x.png", ...extra,
  });

  it("canReadFile: a public file in a private folder needs the FOLDER token (not the bare id, not its own token)", () => {
    const f = pubFileInFolder();
    expect(auth.canReadFile(req(), f, privFolder)).toBe(false);
    expect(auth.canReadFile(req({ query: { token: "filetok" } }), f, privFolder)).toBe(false);
    expect(auth.canReadFile(req({ query: { token: "foldtok" } }), f, privFolder)).toBe(true);
    expect(auth.canReadFile(req({ query: { token: "foldtok" } }), f, { ...privFolder, tokenExpiresAt: new Date(Date.now() - 1) })).toBe(false);
  });
  it("canReadFile: regenerating the folder token revokes it (old token no longer matches)", () => {
    expect(auth.canReadFile(req({ query: { token: "foldtok" } }), pubFileInFolder(), { ...privFolder, shareToken: "NEWtok" })).toBe(false);
  });
  it("canReadFile: public folder / no folder / private-unencrypted file keep their normal rules", () => {
    expect(auth.canReadFile(req(), pubFileInFolder(), { ...privFolder, visibility: "public" })).toBe(true);
    expect(auth.canReadFile(req(), pubFileInFolder({ folderId: null }), null)).toBe(true);
    const priv = pubFileInFolder({ visibility: "private" });
    expect(auth.canReadFile(req({ query: { token: "foldtok" } }), priv, privFolder)).toBe(false); // folder token never overrides a private file
    expect(auth.canReadFile(req({ query: { token: "filetok" } }), priv, privFolder)).toBe(true);
  });

  it("GET /files/:id of such a file → 403 without the folder token; 200 with it, storage URL withheld", async () => {
    File.findById.mockResolvedValue(pubFileInFolder());
    Folder.findById.mockResolvedValue(privFolder);
    let res = mockRes();
    await getSingleFile(req({ params: { id: "f1" } }), res);
    expect(res.status).toHaveBeenCalledWith(403);

    res = mockRes();
    await getSingleFile(req({ params: { id: "f1" }, query: { token: "foldtok" } }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    const { file } = jsonOf(res);
    expect(file.fileUrl).toBeUndefined();
    expect(file.filePath).toBeUndefined();
  });

  it("/download and /preview of such a file → 403 without the folder token, and storage is never contacted", async () => {
    File.findById.mockResolvedValue(pubFileInFolder());
    Folder.findById.mockResolvedValue(privFolder);
    global.fetch = vi.fn();
    for (const fn of [downloadFile, previewFile]) {
      const res = mockRes();
      await fn(req({ params: { id: "f1" } }), res);
      expect(res.status).toHaveBeenCalledWith(403);
    }
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("…and with the folder token it streams, marked private/no-store", async () => {
    File.findById.mockResolvedValue(pubFileInFolder());
    Folder.findById.mockResolvedValue(privFolder);
    global.fetch = vi.fn().mockResolvedValue(new Response("body", { status: 200 }));
    const res = mockRes();
    await previewFile(req({ params: { id: "f1" }, query: { token: "foldtok" } }), res);
    expect(res.headers["cache-control"]).toBe("private, no-store");
  });

  it("the folder lookup is skipped for files that aren't in a folder (no extra query on the common path)", async () => {
    File.findById.mockResolvedValue(pubFileInFolder({ folderId: null }));
    const res = mockRes();
    await getSingleFile(req({ params: { id: "f1" } }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(Folder.findById).not.toHaveBeenCalled();
  });

  it("batch-zip no longer hands out files that sit in a private folder", async () => {
    File.find.mockResolvedValue([
      pubFileInFolder({ _id: "a", folderId: "fo1" }),
      pubFileInFolder({ _id: "b", folderId: null, fileSize: 1 }),
    ]);
    Folder.find.mockResolvedValue([{ _id: "fo1" }]);
    global.fetch = vi.fn(async () => new Response("x"));
    const res = mockRes();
    res.pipe = res.pipe.bind(res);
    await downloadFilesZip({ body: { ids: ["a", "b"] } }, res);
    // only "b" could be fetched
    const urls = global.fetch.mock.calls.map((c) => c[0]);
    expect(urls).toHaveLength(1);
  });

  it("batch-zip with ONLY private-folder files → 404", async () => {
    File.find.mockResolvedValue([pubFileInFolder({ _id: "a", folderId: "fo1" })]);
    Folder.find.mockResolvedValue([{ _id: "fo1" }]);
    const res = mockRes();
    await downloadFilesZip({ body: { ids: ["a"] } }, res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it("toClientFolder hides storage URLs of the files listed in a PRIVATE folder, not in a public one", () => {
    const f = { _id: "f1", visibility: "public", fileUrl: "https://s/x", filePath: "x.png", shareToken: "t" };
    const priv = toClientFolder({ visibility: "private", files: [f], toJSON() { return { visibility: "private", files: [f] }; } });
    expect(priv.files[0].fileUrl).toBeUndefined();
    expect(priv.files[0].filePath).toBeUndefined();
    const pub = toClientFolder({ visibility: "public", files: [f], toJSON() { return { visibility: "public", files: [f] }; } });
    expect(pub.files[0].fileUrl).toBe("https://s/x");
  });

  it("making a public folder private rotates every contained file's storage path (old URLs die)", async () => {
    const folder = { _id: "fo1", visibility: "public", encrypted: false, files: ["f1", "f2"] };
    Folder.findById.mockResolvedValue(folder);
    File.find.mockResolvedValue([
      { _id: "f1", visibility: "public", itemType: "file", filePath: "one.png" },
      { _id: "f2", visibility: "public", itemType: "file", filePath: "two.png" },
      { _id: "f3", visibility: "private", itemType: "file", filePath: "already-rotated.png" }, // untouched
    ]);
    Folder.findByIdAndUpdate.mockResolvedValue({ _id: "fo1", visibility: "private" });
    File.bulkWrite.mockResolvedValue({});
    const res = mockRes();
    await setFolderVisibility(req({ params: { id: "fo1" }, body: { visibility: "private" } }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(sb.move).toHaveBeenCalledTimes(2);
    expect(sb.move.mock.calls.map((c) => c[0]).sort()).toEqual(["one.png", "two.png"]);
    const ops = File.bulkWrite.mock.calls[0][0];
    expect(ops).toHaveLength(2);
    expect(ops[0].updateOne.update.$set.filePath).not.toBe("one.png");
  });

  it("…and fails CLOSED: if storage can't rotate, nothing changes and the client is told", async () => {
    Folder.findById.mockResolvedValue({ _id: "fo1", visibility: "public", encrypted: false, files: ["f1"] });
    File.find.mockResolvedValue([{ _id: "f1", visibility: "public", itemType: "file", filePath: "one.png" }]);
    sb.move.mockResolvedValue({ error: { message: "storage exploded" } });
    const res = mockRes();
    await setFolderVisibility(req({ params: { id: "fo1" }, body: { visibility: "private" } }), res);
    expect(res.status).toHaveBeenCalledWith(502);
    expect(Folder.findByIdAndUpdate).not.toHaveBeenCalled();
  });

  it("a rotation is rolled back if the folder update itself fails", async () => {
    Folder.findById.mockResolvedValue({ _id: "fo1", visibility: "public", encrypted: false, files: ["f1"] });
    File.find.mockResolvedValue([{ _id: "f1", visibility: "public", itemType: "file", filePath: "one.png" }]);
    Folder.findByIdAndUpdate.mockRejectedValue(new Error("db down"));
    const res = mockRes();
    await setFolderVisibility(req({ params: { id: "fo1" }, body: { visibility: "private" } }), res);
    expect(sb.move).toHaveBeenCalledTimes(2); // moved out…
    expect(sb.move.mock.calls[1]).toEqual([expect.any(String), "one.png"]); // …and back
  });

  it("adding a public file to a PRIVATE folder rotates its path", async () => {
    const folder = { _id: "fo1", visibility: "private", encrypted: false, shareToken: "foldtok", tokenExpiresAt: null, files: [], save: vi.fn() };
    const file = { _id: "f1", visibility: "public", encrypted: false, itemType: "file", filePath: "one.png", fileUrl: "https://s/one.png", folderId: null, save: vi.fn() };
    Folder.findById.mockResolvedValue(folder);
    File.findById.mockResolvedValue(file);
    const res = mockRes();
    await addFileToFolder(req({ params: { id: "fo1" }, body: { fileId: "f1" }, query: { token: "foldtok" } }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(sb.move).toHaveBeenCalledTimes(1);
    expect(file.filePath).not.toBe("one.png");
    expect(file.fileUrl).toContain(file.filePath);
  });

  it("adding a file to a PUBLIC folder does not touch storage", async () => {
    const folder = { _id: "fo1", visibility: "public", encrypted: false, files: [], save: vi.fn() };
    const file = { _id: "f1", visibility: "public", encrypted: false, itemType: "file", filePath: "one.png", folderId: null, save: vi.fn() };
    Folder.findById.mockResolvedValue(folder);
    File.findById.mockResolvedValue(file);
    const res = mockRes();
    await addFileToFolder(req({ params: { id: "fo1" }, body: { fileId: "f1" } }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(sb.move).not.toHaveBeenCalled();
  });

  it("deleting a PRIVATE folder turns its files private instead of dumping them into the public gallery", async () => {
    const deleteOne = vi.fn();
    Folder.findById.mockResolvedValue({ _id: "fo1", visibility: "private", shareToken: "foldtok", tokenExpiresAt: null, files: ["f1"], deleteOne });
    const res = mockRes();
    await deleteFolder(req({ params: { id: "fo1" }, query: { token: "foldtok" } }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(File.updateMany.mock.calls[0][1]).toEqual({ $set: { folderId: null, visibility: "private" } });
  });

  it("deleting a PUBLIC folder only unlinks (unchanged)", async () => {
    Folder.findById.mockResolvedValue({ _id: "fo1", visibility: "public", files: ["f1"], deleteOne: vi.fn() });
    const res = mockRes();
    await deleteFolder(req({ params: { id: "fo1" } }), res);
    expect(File.updateMany.mock.calls[0][1]).toEqual({ $set: { folderId: null } });
  });
});

// ───────────────────────────── S3 ─────────────────────────────
describe("S3 — encrypted ciphertext is revocable", () => {
  const enc = (extra = {}) => ({ _id: "e1", visibility: "private", encrypted: true, shareToken: "tok", tokenExpiresAt: null, fileType: "application/octet-stream", originalName: "Encrypted file", fileUrl: "https://s/e", ...extra });

  it("download by bare id → 403 and storage is never contacted", async () => {
    File.findById.mockResolvedValue(enc());
    global.fetch = vi.fn();
    const res = mockRes();
    await downloadFile(req({ params: { id: "e1" } }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(global.fetch).not.toHaveBeenCalled();
  });
  it("an old (regenerated-away) token → 403; the current one → streams", async () => {
    File.findById.mockResolvedValue(enc({ shareToken: "NEW" }));
    global.fetch = vi.fn().mockResolvedValue(new Response("cipher"));
    let res = mockRes();
    await downloadFile(req({ params: { id: "e1" }, query: { token: "tok" } }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    res = mockRes();
    await downloadFile(req({ params: { id: "e1" }, query: { token: "NEW" } }), res);
    expect(res.status).not.toHaveBeenCalledWith(403);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
  it("an expired link's ciphertext is no longer served", async () => {
    File.findById.mockResolvedValue(enc({ tokenExpiresAt: new Date(Date.now() - 1000) }));
    global.fetch = vi.fn();
    const res = mockRes();
    await downloadFile(req({ params: { id: "e1" }, query: { token: "tok" } }), res);
    expect(res.status).toHaveBeenCalledWith(403);
  });
  it("a vault file needs the VAULT's current token (so revoking/expiring the vault link works)", () => {
    const vaultFile = enc({ folderId: "v1", shareToken: "filetok" });
    const vault = { visibility: "private", encrypted: true, shareToken: "vaulttok", tokenExpiresAt: null };
    expect(auth.canReadFile(req(), vaultFile, vault)).toBe(false);
    expect(auth.canReadFile(req({ query: { token: "filetok" } }), vaultFile, vault)).toBe(false);
    expect(auth.canReadFile(req({ query: { token: "vaulttok" } }), vaultFile, vault)).toBe(true);
    expect(auth.canReadFile(req({ query: { token: "vaulttok" } }), vaultFile, { ...vault, tokenExpiresAt: new Date(Date.now() - 1) })).toBe(false);
  });
});

// ───────────────────────────── S4 ─────────────────────────────
describe("S4 — public items belong to whoever created them", () => {
  const KEY = auth.newManageKey();
  const withKey = (k) => ({ headers: { "x-manage-key": k } });
  const owned = (extra = {}) => ({ _id: "1", visibility: "public", encrypted: false, manageKeyHash: auth.hashManageKey(KEY), ...extra });

  it("keys are 256-bit random, base64url; only a SHA-256 hash is ever stored", () => {
    expect(auth.newManageKey()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(auth.newManageKey()).not.toBe(auth.newManageKey());
    expect(auth.hashManageKey("x")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("an owned PUBLIC file can't be renamed / deleted / privatised without the key", () => {
    const f = owned();
    for (const fn of [auth.canMutateFile, auth.canDeleteFile, auth.canMoveFile]) {
      expect(fn(req(), f)).toBe(false);
      expect(fn(req(withKey("wrong")), f)).toBe(false);
      expect(fn(req(withKey(KEY)), f)).toBe(true);
    }
  });
  it("a legacy public file (no hash) stays open exactly as before", () => {
    const f = { visibility: "public", encrypted: false };
    expect(auth.canMutateFile(req(), f)).toBe(true);
    expect(auth.canDeleteFile(req(), f)).toBe(true);
  });
  it("an owned PRIVATE file: only the owner's key can mutate it", () => {
    const f = owned({ visibility: "private", shareToken: "tok", tokenExpiresAt: null });
    expect(auth.canMutateFile(req(), f)).toBe(false);
    expect(auth.canMutateFile(req({ query: { token: "tok" } }), f)).toBe(false);
    expect(auth.canMutateFile(req(withKey(KEY)), f)).toBe(true);
  });
  it("the owner's key rescues an EXPIRED private item (delete/manage), a stranger's expired token does not", () => {
    const f = owned({ visibility: "private", shareToken: "tok", tokenExpiresAt: new Date(Date.now() - 1000) });
    expect(auth.canMutateFile(req(withKey(KEY)), f)).toBe(true);
    expect(auth.canMutateFile(req({ query: { token: "tok" } }), f)).toBe(false);
  });
  it("several keys in one header (file + folder in one request) — any matching one counts; junk is ignored", () => {
    expect(auth.hasManageKey(req(withKey(`junk, ${KEY} ,other`)), owned())).toBe(true);
    expect(auth.hasManageKey(req(withKey("a,b,c,d,e,f," + KEY)), owned())).toBe(false); // only the first 6 are considered
    expect(auth.hasManageKey(req(withKey("x".repeat(500))), owned())).toBe(false);
    expect(auth.hasManageKey({ headers: undefined }, owned())).toBe(false);
    expect(auth.hasManageKey(req(withKey(KEY)), { manageKeyHash: "nothex" })).toBe(false);
    expect(auth.hasManageKey(req(withKey(KEY)), { visibility: "public" })).toBe(false);
  });
  it("folders follow the same rules", () => {
    const fo = owned();
    expect(auth.canMutateFolder(req(), fo)).toBe(false);
    expect(auth.canDeleteFolder(req(), fo)).toBe(false);
    expect(auth.canMutateFolder(req(withKey(KEY)), fo)).toBe(true);
    expect(auth.canLeaveFolder(req(), fo)).toBe(false);
    expect(auth.canLeaveFolder(req(withKey(KEY)), fo)).toBe(true);
    expect(auth.canAccessFolder(req(), fo)).toBe(true); // …but READING a public folder stays open
  });

  it("controllers: a stranger gets 403 and nothing is deleted/renamed/changed", async () => {
    const deleteOne = vi.fn();
    File.findById.mockResolvedValue({ ...owned(), deleteOne });
    let res = mockRes();
    await deleteFile(req(), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(jsonOf(res).message).toMatch(/owner/i);
    expect(deleteOne).not.toHaveBeenCalled();

    res = mockRes();
    await renameFile(req({ body: { name: "pwned.txt" } }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(File.findByIdAndUpdate).not.toHaveBeenCalled();

    res = mockRes();
    await setVisibility(req({ body: { visibility: "private" } }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(sb.move).not.toHaveBeenCalled(); // the hijack: privatise + take the only new token

    Folder.findById.mockResolvedValue(owned({ _id: "fo1", files: [] }));
    res = mockRes();
    await renameFolder(req({ params: { id: "fo1" }, body: { name: "x" } }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    res = mockRes();
    await setFolderVisibility(req({ params: { id: "fo1" }, body: { visibility: "private" } }), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(Folder.findByIdAndUpdate).not.toHaveBeenCalled();
  });
  it("controllers: the owner (key in X-Manage-Key) can", async () => {
    File.findById.mockResolvedValue(owned());
    File.findByIdAndUpdate.mockResolvedValue({ _id: "1", originalName: "new.txt" });
    const res = mockRes();
    await renameFile(req({ ...withKey(KEY), body: { name: "new.txt" } }), res);
    expect(res.status).toHaveBeenCalledWith(200);
  });
  it("controllers: a stranger can't pull an owned public file into their own folder, nor out of someone's", async () => {
    Folder.findById.mockResolvedValue({ _id: "fo1", visibility: "public", encrypted: false, files: [] });
    File.findById.mockResolvedValue({ ...owned({ _id: "f1" }), folderId: null });
    const res = mockRes();
    await addFileToFolder(req({ params: { id: "fo1" }, body: { fileId: "f1" } }), res);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it("creating items hands back the plain key ONCE and never the hash", async () => {
    File.create.mockImplementation(async (d) => ({ _id: "f1", ...d }));
    Folder.create.mockImplementation(async (d) => ({ _id: "fo1", ...d, toJSON() { const { manageKeyHash: _hash, ...rest } = d; return rest; } }));

    let res = mockRes();
    // A public IP literal: isSafeUrl accepts it without needing DNS (this sandbox has none).
    const request = vi.spyOn(https, "request").mockImplementation((_url, _opts, callback) => {
      const stream = Readable.from([Buffer.from("<html><title>t</title></html>")]);
      stream.statusCode = 200; stream.headers = { "content-type": "text/html" }; stream.complete = true;
      const req = new EventEmitter(); req.end = () => callback(stream); return req;
    });
    try { await createLink({ body: { url: "https://93.184.216.34/" }, query: {}, headers: {} }, res); }
    finally { request.mockRestore(); }
    expect(res.status).toHaveBeenCalledWith(201);
    const body = jsonOf(res);
    expect(body.manageKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.file.manageKeyHash).toBeUndefined();
    expect(File.create.mock.calls[0][0].manageKeyHash).toBe(auth.hashManageKey(body.manageKey));
    expect(JSON.stringify(body)).not.toContain(File.create.mock.calls[0][0].manageKeyHash);

    res = mockRes();
    await createFolder({ body: { name: "Docs" }, query: {}, headers: {} }, res);
    expect(res.status).toHaveBeenCalledWith(201);
    const fb = jsonOf(res);
    expect(fb.manageKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Folder.create.mock.calls[0][0].manageKeyHash).toBe(auth.hashManageKey(fb.manageKey));
    expect(JSON.stringify(fb)).not.toContain("manageKeyHash");
  });

  it("toClientFile/toClientFolder strip the hash even from a plain object", () => {
    expect(toClientFile({ _id: "1", visibility: "public", manageKeyHash: "abc" }).manageKeyHash).toBeUndefined();
    expect(toClientFolder({ _id: "1", visibility: "public", files: [], manageKeyHash: "abc" }).manageKeyHash).toBeUndefined();
  });
  it("mutationDeniedMessage says what's actually missing", () => {
    expect(auth.mutationDeniedMessage({ visibility: "private" })).toMatch(/token/);
    expect(auth.mutationDeniedMessage({ visibility: "public" })).toMatch(/owner/);
    expect(auth.mutationDeniedMessage({ visibility: "public" }, "folder")).toMatch(/folder's owner/);
  });
});

// ───────────────────────────── P2 ─────────────────────────────
describe("P2 — the streaming proxy stops when the client goes away, and supports Range", () => {
  const pub = (extra = {}) => ({ _id: "1", visibility: "public", encrypted: false, fileType: "video/mp4", originalName: "v.mp4", fileUrl: "https://s/v", ...extra });

  it("asks storage for an identity encoding (so Content-Length matches) and forwards a simple Range", async () => {
    File.findById.mockResolvedValue(pub());
    global.fetch = vi.fn().mockResolvedValue(new Response("part", { status: 206, headers: { "content-range": "bytes 0-3/100", "content-length": "4" } }));
    const res = mockRes();
    await previewFile(req({ headers: { range: "bytes=0-3" } }), res);
    const [, init] = global.fetch.mock.calls[0];
    expect(init.headers.Range).toBe("bytes=0-3");
    expect(init.headers["Accept-Encoding"]).toBe("identity");
    expect(res.status).toHaveBeenCalledWith(206);
    expect(res.headers["content-range"]).toBe("bytes 0-3/100");
    expect(res.headers["accept-ranges"]).toBe("bytes");
  });
  it("ignores a malformed / multi-range header rather than forwarding it", async () => {
    File.findById.mockResolvedValue(pub());
    global.fetch = vi.fn(async () => new Response("x"));
    for (const range of ["bytes=0-1,5-9", "items=0-1", "bytes=a-b", "bytes=0-1\r\nX-Evil: 1"]) {
      global.fetch.mockClear();
      await previewFile(req({ headers: { range } }), mockRes());
      expect(global.fetch.mock.calls[0][1].headers.Range).toBeUndefined();
    }
  });
  it("passes an unsatisfiable range through as 416", async () => {
    File.findById.mockResolvedValue(pub());
    global.fetch = vi.fn().mockResolvedValue(new Response(null, { status: 416, headers: { "content-range": "bytes */100" } }));
    const res = mockRes();
    await previewFile(req({ headers: { range: "bytes=999-" } }), res);
    expect(res.status).toHaveBeenCalledWith(416);
    expect(res.headers["content-range"]).toBe("bytes */100");
  });
  it("aborts the storage request when the client disconnects (no more bytes pulled into the void)", async () => {
    File.findById.mockResolvedValue(pub());
    let signal;
    global.fetch = vi.fn(async (_u, init) => {
      signal = init.signal;
      return new Response(new ReadableStream({ start() { /* never ends: a huge file */ } }), { status: 200 });
    });
    const res = mockRes();
    await previewFile(req(), res);
    expect(signal.aborted).toBe(false);
    res.destroy(); // browser closed the tab
    await new Promise((r) => setTimeout(r, 20));
    expect(signal.aborted).toBe(true);
  });
  it("a storage request that never answers is cut off (timeout) instead of hanging forever", async () => {
    vi.useFakeTimers();
    try {
      File.findById.mockResolvedValue(pub());
      global.fetch = vi.fn((_u, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted")))));
      const res = mockRes();
      const p = previewFile(req(), res);
      await vi.advanceTimersByTimeAsync(16_000);
      await p;
      expect(res.status).toHaveBeenCalledWith(500);
    } finally { vi.useRealTimers(); }
  });
});
