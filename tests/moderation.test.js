import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import { createHash } from "node:crypto";
import { once } from "node:events";

const mock = vi.hoisted(() => ({ find: vi.fn(), findById: vi.fn(), remove: vi.fn(), aggregate: vi.fn(), health: vi.fn() }));
vi.mock("../utils/operationsHealth.js", () => ({ operationsHealth: mock.health }));
vi.mock("../models/File.js", () => ({ default: { find: mock.find, findById: mock.findById, aggregate: mock.aggregate } }));
vi.mock("../utils/removeFileRecord.js", () => ({ removeFileRecord: mock.remove }));
const { default: moderation } = await import("../routes/moderation.js");
const { canReadFile, canDeleteFile, canMutateFolder } = await import("../middleware/auth.js");
const id = "0123456789abcdef01234567";
const key = "A".repeat(43);
const hash = createHash("sha256").update(key).digest("hex");
const old = process.env.ADMIN_MODERATION_KEY_HASH;
let server, base;
beforeAll(async () => {
  const app = express(); app.use(express.json()); app.use("/api/moderation", moderation);
  server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  base = "http://127.0.0.1:" + server.address().port + "/api/moderation";
});
afterAll(async () => {
  if (old === undefined) delete process.env.ADMIN_MODERATION_KEY_HASH; else process.env.ADMIN_MODERATION_KEY_HASH = old;
  await new Promise(resolve => server.close(resolve));
});
const request = (path, opts = {}, credential = key) => fetch(base + path, {
  ...opts, headers: { "Content-Type": "application/json", ...(credential ? { "X-Admin-Key": credential } : {}), ...opts.headers },
});
beforeEach(() => {
  process.env.ADMIN_MODERATION_KEY_HASH = hash;
  vi.clearAllMocks();
  mock.find.mockReturnValue({ select: vi.fn().mockReturnThis(), sort: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
    lean: vi.fn().mockResolvedValue([{ _id: id, encrypted: true, originalName: "SECRET", visibility: "private", fileSize: 42,
      shareToken: "token-secret", manageKeyHash: "hash-secret", filePath: "path-secret", encryptedName: "name-secret" }]) });
  mock.aggregate.mockResolvedValue([{ total: 5, encrypted: 3, links: 1, public: 2, bytes: 12345 }]);
  mock.findById.mockResolvedValue({ _id: id, encrypted: true, visibility: "private" });
  mock.remove.mockResolvedValue({ storageRemoved: true });
});
describe("moderation boundary", () => {
  it("is disabled by default", async () => {
    delete process.env.ADMIN_MODERATION_KEY_HASH;
    const res = await request("/files"); expect(res.status).toBe(503); expect(mock.find).not.toHaveBeenCalled();
  });
  it("rejects missing or wrong header, including query credentials", async () => {
    const a = await request("/files?key=" + key, {}, ""); expect(a.status).toBe(401);
    const b = await request("/files", {}, "B".repeat(43)); expect(b.status).toBe(401);
    expect(mock.find).not.toHaveBeenCalled();
  });
  it("does not accept share or management keys", async () => {
    const res = await request("/files", { headers: { "X-Share-Token": key, "X-Manage-Key": key } }, "");
    expect(res.status).toBe(401);
  });
  it("returns minimal metadata and no private filename or secrets", async () => {
    const res = await request("/files"); expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const data = await res.json();
    expect(data.items[0]).toEqual({ id, kind: "file", label: "Encrypted file", bytes: 42, encrypted: true, visibility: "private" });
    expect(JSON.stringify(data)).not.toContain("secret"); expect(JSON.stringify(data)).not.toContain("SECRET");
  });
  it("requires authorization for inventory totals", async () => {
    expect((await request("/stats", {}, "")).status).toBe(401);
    expect(mock.aggregate).not.toHaveBeenCalled();
    const response = await request("/stats");
    expect(await response.json()).toMatchObject({ total: 5, encrypted: 3, links: 1, public: 2, bytes: 12345 });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("protects storage diagnostics and returns only operational fields", async () => {
    mock.health.mockResolvedValue({ bucketPrivacy:"private", signedReads:true, pendingCleanup:2, dueCleanup:1, quotaMode:"shared" });
    expect((await request("/health", {}, "")).status).toBe(401);
    expect(mock.health).not.toHaveBeenCalled();
    const r = await request("/health");
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ bucketPrivacy:"private", signedReads:true, pendingCleanup:2, dueCleanup:1, quotaMode:"shared" });
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
  it("limits name search to public plaintext labels and escapes regex", async () => {
    expect((await request("/files?q=" + encodeURIComponent("a.*[b]") + "&kind=file&encryption=plain&sort=oldest")).status).toBe(200);
    const filter = mock.find.mock.calls[0][0];
    expect(filter.$and).toContainEqual({ originalName: { $regex: "a\\.\\*\\[b\\]", $options: "i" },
      visibility: "public", encrypted: { $ne: true }, folderId: null });
    expect(filter.$and).toContainEqual({ itemType: { $ne: "link" } });
    expect(mock.find.mock.results[0].value.sort).toHaveBeenCalledWith({ _id: 1 });
  });
  it("supports exact ID search even for restricted items", async () => {
    await request("/files?q=" + id + "&visibility=folder&before=" + id + "&sort=oldest");
    expect(mock.find.mock.calls[0][0].$and).toContainEqual({ _id: { $gt: id } });
    expect(mock.find.mock.calls[0][0].$and).toContainEqual({ folderId: { $ne: null } });
    expect(mock.find.mock.calls[0][0].$and.at(-1).$or[0]).toEqual({ _id: id });
  });
  it("rejects malformed filter values instead of injecting query objects", async () => {
    expect((await request("/files?kind=bad")).status).toBe(400);
    expect((await request("/files?q=" + "a".repeat(101))).status).toBe(400);
  });
  it("rejects malformed cursor", async () => { expect((await request("/files?before=x")).status).toBe(400); });
  it("rejects deletion without matching confirmation and unauthorized deletion", async () => {
    expect((await request("/files/" + id, { method: "DELETE", body: "{}" })).status).toBe(400);
    expect((await request("/files/" + id, { method: "DELETE", body: JSON.stringify({ confirmId: id }) }, "")).status).toBe(401);
    expect(mock.remove).not.toHaveBeenCalled();
  });
  it("deletes private/legacy records without needing their creator or read keys", async () => {
    const res = await request("/files/" + id, { method: "DELETE", body: JSON.stringify({ confirmId: id }) });
    expect(res.status).toBe(200); expect(await res.json()).toMatchObject({ deleted: true, storageRemoved: true });
    expect(mock.remove).toHaveBeenCalledWith(expect.objectContaining({ _id: id }), undefined, { moderator: true });
  });
  it("reports partial cleanup instead of claiming storage was removed", async () => {
    mock.remove.mockResolvedValue({ storageRemoved: false });
    const res = await request("/files/" + id, { method: "DELETE", body: JSON.stringify({ confirmId: id }) });
    expect(await res.json()).toMatchObject({ deleted: true, storageRemoved: false });
  });
  it("moderator credential cannot download, preview, or mutate via normal auth", () => {
    const req = { headers: { "x-admin-key": key }, query: {} };
    const file = { encrypted: true, visibility: "private", shareToken: "secret", manageKeyHash: "a".repeat(64) };
    expect(canReadFile(req, file)).toBe(false); expect(canDeleteFile(req, file)).toBe(false);
    expect(canMutateFolder(req, file)).toBe(false);
  });
});
