import { describe, it, expect, vi, afterEach } from "vitest";
import { ReadableStream } from "stream/web";

vi.mock("../models/File.js", () => ({ default: {} }));
vi.mock("../models/Folder.js", () => ({ default: {} }));
vi.mock("mongoose", () => ({ default: {} }));
const { appendFilesToZip, zipEntryOptions, checkZipLimits, ZIP_MAX_FILES } = await import("../controllers/folderController.js");

const body = () => new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1, 2, 3])); c.close(); } });
const file = (n, extra = {}) => ({ originalName: n, fileUrl: `https://storage.test/${n}`, ...extra });
// A stand-in for the real archiver: it consumes each appended stream, like the real one does.
const mockArchive = () => ({ append: vi.fn((stream) => { stream.resume(); }) });

afterEach(() => vi.unstubAllGlobals());

describe("appendFilesToZip — one entry at a time, same output as the old loop", () => {
  it("keeps the original file order in the archive even when fetches finish out of order", async () => {
    // earlier files respond SLOWER than later ones
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      const delay = url.endsWith("a.txt") ? 30 : url.endsWith("b.txt") ? 20 : 1;
      await new Promise((r) => setTimeout(r, delay));
      return { ok: true, body: body() };
    }));
    const archive = mockArchive();
    await appendFilesToZip(archive, [file("a.txt"), file("b.txt"), file("c.txt")]);
    expect(archive.append.mock.calls.map((c) => c[1].name)).toEqual(["a.txt", "b.txt", "c.txt"]);
  });

  it("de-duplicates identical names exactly like before: a.txt, a (2).txt, a (3).txt", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, body: body() })));
    const archive = mockArchive();
    await appendFilesToZip(archive, [file("a.txt", { fileUrl: "https://s/1" }), file("a.txt", { fileUrl: "https://s/2" }), file("a.txt", { fileUrl: "https://s/3" })]);
    expect(archive.append.mock.calls.map((c) => c[1].name)).toEqual(["a.txt", "a (2).txt", "a (3).txt"]);
  });

  it("skips files that fail to fetch (network error, non-OK, no URL) without aborting the zip", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      if (url.endsWith("boom.txt")) throw new Error("network");
      if (url.endsWith("404.txt")) return { ok: false, body: null };
      return { ok: true, body: body() };
    }));
    const archive = mockArchive();
    await appendFilesToZip(archive, [file("ok1.txt"), file("boom.txt"), file("404.txt"), { originalName: "nourl.txt" }, file("ok2.txt")]);
    expect(archive.append.mock.calls.map((c) => c[1].name)).toEqual(["ok1.txt", "ok2.txt"]);
  });

  it("never runs more than ONE file ahead of the archive: at most 2 storage responses are open at once", async () => {
    // Regression: the old version fetched every file's response up front and queued
    // them all, so a big folder held hundreds of open storage responses at once.
    const archive = mockArchive();
    let fetched = 0, maxLead = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      fetched++;
      maxLead = Math.max(maxLead, fetched - archive.append.mock.calls.length);
      await new Promise((r) => setTimeout(r, 5));
      return { ok: true, body: body() };
    }));
    await appendFilesToZip(archive, Array.from({ length: 25 }, (_, i) => file(`f${i}.txt`)));
    expect(archive.append).toHaveBeenCalledTimes(25);
    expect(maxLead).toBeLessThanOrEqual(2);
    expect(maxLead).toBeGreaterThanOrEqual(1); // …but the next file's headers ARE prefetched (no idle gap)
  });

  it("waits for each entry to be fully consumed before appending the next (backpressure)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, body: body() })));
    const consumedAt = [];
    const archive = { append: vi.fn((stream) => { setTimeout(() => { consumedAt.push(archive.append.mock.calls.length); stream.resume(); }, 15); }) };
    await appendFilesToZip(archive, [file("a"), file("b"), file("c")]);
    // each entry finished being read while it was still the LAST one appended
    expect(consumedAt).toEqual([1, 2, 3]);
  });

  it("stops fetching and cancels what it opened when the client aborts mid-zip", async () => {
    const controller = new AbortController();
    const fetchFn = vi.fn(async () => ({ ok: true, body: body() }));
    vi.stubGlobal("fetch", fetchFn);
    const archive = { append: vi.fn((stream) => { stream.resume(); if (archive.append.mock.calls.length === 2) controller.abort(); }) };
    await appendFilesToZip(archive, Array.from({ length: 40 }, (_, i) => file(`f${i}`)), { signal: controller.signal });
    expect(archive.append.mock.calls.length).toBeLessThanOrEqual(3);
    expect(fetchFn.mock.calls.length).toBeLessThanOrEqual(5); // nowhere near 40
  });

  it("falls back to the legacy cloudinaryUrl when a file has no fileUrl", async () => {
    const f = vi.fn(async () => ({ ok: true, body: body() }));
    vi.stubGlobal("fetch", f);
    await appendFilesToZip(mockArchive(), [{ originalName: "old.pdf", cloudinaryUrl: "https://legacy/old.pdf" }]);
    expect(f).toHaveBeenCalledWith("https://legacy/old.pdf", expect.anything());
  });
});

describe("zipEntryOptions — don't deflate what is already compressed", () => {
  it("stores jpg/png/mp4/zip/pdf/docx uncompressed", () => {
    for (const fileType of ["image/jpeg", "image/png", "video/mp4", "application/zip", "application/pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"]) {
      expect(zipEntryOptions({ fileType }, "x")).toEqual({ name: "x", store: true });
    }
  });
  it("still deflates text and other compressible types", () => {
    for (const fileType of ["text/plain", "text/csv", "application/json", "image/bmp", undefined]) {
      expect(zipEntryOptions({ fileType }, "x")).toEqual({ name: "x" });
    }
  });
});

describe("checkZipLimits — a ZIP can't be an unbounded stream through the server", () => {
  it("allows a normal selection", () => {
    expect(checkZipLimits([{ fileSize: 5 * 1024 * 1024 }, { fileSize: 10 }])).toBeNull();
  });
  it("rejects too many files", () => {
    expect(checkZipLimits(Array.from({ length: ZIP_MAX_FILES + 1 }, () => ({ fileSize: 1 })))).toMatch(/Too many files/);
  });
  it("rejects a selection whose total size is over the cap", () => {
    expect(checkZipLimits([{ fileSize: 600 * 1024 * 1024 }, { fileSize: 600 * 1024 * 1024 }])).toMatch(/too large/);
  });
});
