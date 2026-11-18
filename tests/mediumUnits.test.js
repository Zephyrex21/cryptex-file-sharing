// Regression tests for the MEDIUM audit findings that can be proven without a
// database: metadata validation, token strength, CSP, DNS pinning, indexes, the
// legacy-token migration and the storage content-type rule.
import { describe, it, expect, vi, beforeEach } from "vitest";
import http from "http";
import fs from "fs";
import path from "path";

vi.mock("dns/promises", () => ({ default: { lookup: vi.fn() }, lookup: vi.fn() }));
const dns = (await import("dns/promises")).default;

const root = path.resolve(__dirname, "..");
const { validateEncryptedMeta, isValidV2Size, encVersionOf, ENC_RECORD_BYTES, ENC_CHUNK_BYTES } = await import("../utils/encMeta.js");
const { cspHeaders, STRICT_CSP, BASE_CSP } = await import("../utils/csp.js");
const { generateToken } = await import("../utils/token.js");
const { migrateLegacyTokens } = await import("../utils/migrateLegacyTokens.js");
const { safeLookup, safeFetchHtml } = await import("../controllers/linkPreview.js");
const { storageContentType } = await import("../controllers/fileUpload.js");
const File = (await import("../models/File.js")).default;
const Folder = (await import("../models/Folder.js")).default;

const IV = "AAAAAAAAAAAAAAAA";            // 12 zero bytes, base64
const NAME = "Ym9keQ==";
const meta = (extra = {}) => ({ iv: IV, encryptedName: NAME, encryptedNameIV: IV, encryptedMimeType: NAME, encryptedMimeTypeIV: IV, ...extra });

// ─────────────── SEC-7: encrypted metadata validation ───────────────
describe("validateEncryptedMeta — malformed metadata is refused, well-formed is untouched", () => {
  it("accepts a normal v1 upload", () => expect(validateEncryptedMeta(meta(), 100)).toBeNull());
  it("accepts a v2 upload of whole records (and a short last record)", () => {
    for (const size of [28, 100, ENC_RECORD_BYTES, ENC_RECORD_BYTES + 28, 3 * ENC_RECORD_BYTES + 1000]) {
      expect(validateEncryptedMeta(meta({ iv: undefined, encVersion: "2" }), size)).toBeNull();
    }
  });
  it("v1 needs a 12-byte IV: wrong length, not base64, empty, missing", () => {
    for (const iv of ["a", "AAAA", "AAAAAAAAAAAAAAAAAAAA", "!!!!!!!!!!!!!!!!", "", undefined]) {
      expect(validateEncryptedMeta(meta({ iv }), 100)).toMatch(/Invalid encryption metadata/);
    }
  });
  it("every IV field must be a 12-byte IV, every blob real base64", () => {
    for (const field of ["encryptedNameIV", "encryptedMimeTypeIV"]) expect(validateEncryptedMeta(meta({ [field]: "AAAA" }), 1)).not.toBeNull();
    for (const field of ["encryptedName", "encryptedMimeType"]) {
      expect(validateEncryptedMeta(meta({ [field]: "not base64!" }), 1)).not.toBeNull();
      expect(validateEncryptedMeta(meta({ [field]: "abc" }), 1)).not.toBeNull();   // length % 4
      expect(validateEncryptedMeta(meta({ [field]: "" }), 1)).not.toBeNull();
    }
  });
  it("caps the size of the name/type fields (a megabyte of junk per upload is no longer storable)", () => {
    expect(validateEncryptedMeta(meta({ encryptedName: "A".repeat(2048) }), 1)).toBeNull();
    expect(validateEncryptedMeta(meta({ encryptedName: "A".repeat(2052) }), 1)).not.toBeNull();
    expect(validateEncryptedMeta(meta({ encryptedMimeType: "A".repeat(516) }), 1)).not.toBeNull();
    expect(validateEncryptedMeta(meta({ encryptedName: "A".repeat(1_000_000) }), 1)).not.toBeNull();
  });
  it("v2 rejects a stray IV, impossible sizes, and unknown versions", () => {
    expect(validateEncryptedMeta(meta({ encVersion: "2" }), 100)).not.toBeNull();                   // iv present
    for (const size of [0, 27, ENC_RECORD_BYTES + 5, 2 * ENC_RECORD_BYTES + 27]) {
      expect(isValidV2Size(size)).toBe(false);
      expect(validateEncryptedMeta(meta({ iv: undefined, encVersion: "2" }), size)).toMatch(/Invalid encrypted file data/);
    }
    for (const v of ["3", "0", "abc", "2.0"]) expect(validateEncryptedMeta(meta({ encVersion: v }), 100)).toMatch(/Unsupported/);
  });
  it("encVersionOf defaults to 1", () => {
    expect(encVersionOf({})).toBe(1); expect(encVersionOf({ encVersion: "1" })).toBe(1); expect(encVersionOf({ encVersion: "2" })).toBe(2);
  });
  it("the v2 record size matches what the browser produces (1 MiB chunk + 12-byte IV + 16-byte tag)", () => {
    expect(ENC_RECORD_BYTES).toBe(ENC_CHUNK_BYTES + 28);
    const appJs = fs.readFileSync(path.join(root, "public/js/app.js"), "utf8");
    expect(appJs).toContain("const ENC_CHUNK_BYTES=1048576,ENC_RECORD_OVERHEAD=28;");
  });
});

// ─────────────── SEC-5: token strength ───────────────
describe("share tokens", () => {
  it("new tokens are 10 characters: guessing ANY valid token is no longer feasible", () => {
    // Expected number of hits for ONE IP guessing at the existing 30-per-minute limit for a day.
    const guessesPerDay = 30 * 60 * 24;
    const hitsPerDay = (items, length) => (items * guessesPerDay) / 36 ** length;
    expect(hitsPerDay(5_000, 6)).toBeGreaterThan(0.05);        // before: ~1 in 15 days per IP with just 5,000 private items
    expect(hitsPerDay(1_000_000, 10)).toBeLessThan(1e-4);      // now: <0.01% per day per IP even with a MILLION private items
    expect(hitsPerDay(5_000, 10)).toBeLessThan(1e-7);
    expect(generateToken()).toHaveLength(10);
  });
  it("the typed-token detector accepts old (6), current (10) and original (16) lengths — and nothing in between", () => {
    const appJs = fs.readFileSync(path.join(root, "public/js/app.js"), "utf8");
    const re = /\/\^\(\?:\[a-z0-9\]\{6\}\|\[a-z0-9\]\{10\}\|\[a-z0-9\]\{16\}\)\$\/i/;
    expect(appJs).toMatch(re);
    const rx = /^(?:[a-z0-9]{6}|[a-z0-9]{10}|[a-z0-9]{16})$/i;
    for (const t of ["abc123", "abcdefghij", "0123456789abcdef"]) expect(rx.test(t)).toBe(true);
    for (const t of ["abcde", "abcdefg", "abcdefghijk", "abc 123"]) expect(rx.test(t)).toBe(false);
  });
});

// ─────────────── SEC-9: CSP ───────────────
describe("Content-Security-Policy", () => {
  const dir = (d) => STRICT_CSP.split("; ").find((x) => x.startsWith(d + " ")) || "";
  it("scripts may only come from this origin — no inline <script>, no eval, no other hosts", () => {
    expect(dir("script-src")).toBe("script-src 'self'");
    expect(dir("default-src")).toBe("default-src 'self'");
    expect(STRICT_CSP).not.toMatch(/unsafe-eval/);
    expect(dir("connect-src")).toBe("connect-src 'self'"); // injected script can't exfiltrate to another host
    expect(dir("object-src")).toBe("object-src 'none'");
  });
  it("inline event handlers stay allowed — the UI still uses them (documented remaining gap)", () => {
    expect(dir("script-src-attr")).toBe("script-src-attr 'unsafe-inline'");
  });
  it("storage-hosted images/media, decrypted previews (blob:) and QR codes (data:) still load", () => {
    expect(dir("img-src")).toMatch(/'self' data: blob: https:/);
    expect(dir("media-src")).toMatch(/'self' blob: https:/);
  });
  it("/api-docs (Swagger) keeps only the base rules; report-only mode enforces base and reports strict", () => {
    expect(cspHeaders("/api-docs/")).toEqual([["Content-Security-Policy", BASE_CSP]]);
    expect(cspHeaders("/app")).toEqual([["Content-Security-Policy", STRICT_CSP]]);
    expect(cspHeaders("/app", true)).toEqual([["Content-Security-Policy", BASE_CSP], ["Content-Security-Policy-Report-Only", STRICT_CSP]]);
  });
  it("GUARD: every page is compatible with the policy (no inline <script>, only same-origin scripts/styles)", () => {
    for (const f of ["index.html", "app.html", "404.html"]) {
      const html = fs.readFileSync(path.join(root, "public", f), "utf8");
      expect(html.match(/<script(?![^>]*\bsrc=)[^>]*>/g) || [], `${f}: inline <script>`).toEqual([]);
      for (const m of html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)) expect(m[1], `${f}: script src`).toMatch(/^\//);
      for (const m of html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)) expect(m[1], `${f}: stylesheet`).toMatch(/^\//);
      expect(html, `${f}: third-party font hosts`).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
    }
  });
  it("GUARD: the app's own scripts never use eval / new Function / dynamic script injection / cross-origin fetch", () => {
    for (const f of ["app.js", "home.js", "shared.js", "theme-init.js"]) {
      const js = fs.readFileSync(path.join(root, "public/js", f), "utf8");
      expect(js, f).not.toMatch(/\beval\s*\(|new Function\s*\(|createElement\(['"]script['"]\)|document\.write\(/);
      expect(js, f).not.toMatch(/fetch\(\s*['"`]https?:/);
    }
  });
  it("the theme script moved out of the HTML and still applies the saved theme", () => {
    const js = fs.readFileSync(path.join(root, "public/js/theme-init.js"), "utf8");
    expect(js).toContain("cv-theme");
    expect(fs.readFileSync(path.join(root, "public/index.html"), "utf8")).toMatch(/theme-init\.js"[^>]*data-js-class/);
  });
});

// ─────────────── SEC-8: DNS pinning ───────────────
describe("DNS rebinding — the address that is validated is the address that is connected to", () => {
  beforeEach(() => dns.lookup.mockReset());
  const call = (host, opts) => new Promise((resolve) => safeLookup(host, opts, (...args) => resolve(args)));

  it("a public answer is passed to the socket (array form for happy-eyeballs, tuple form otherwise)", async () => {
    dns.lookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    expect(await call("ok.test", { all: true })).toEqual([null, [{ address: "93.184.216.34", family: 4 }]]);
    expect(await call("ok.test", {})).toEqual([null, "93.184.216.34", 4]);
  });
  it("private, loopback, link-local/metadata and IPv6 local answers are refused at connect time", async () => {
    for (const address of ["127.0.0.1", "10.0.0.5", "192.168.1.1", "169.254.169.254", "100.64.0.1"]) {
      dns.lookup.mockResolvedValue([{ address, family: 4 }]);
      const [err] = await call("evil.test", { all: true });
      expect(err?.message, address).toMatch(/disallowed address/);
    }
    for (const address of ["::1", "fe80::1", "fc00::1"]) {
      dns.lookup.mockResolvedValue([{ address, family: 6 }]);
      expect((await call("evil.test", {}))[0]?.message, address).toMatch(/disallowed address/);
    }
  });
  it("ONE bad address among good ones fails the lookup (an attacker can't hide a private A record in a set)", async () => {
    dns.lookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }]);
    expect((await call("mixed.test", { all: true }))[0]?.message).toMatch(/disallowed/);
  });
  it("resolver errors and empty answers fail closed; the options-less (hostname, cb) form works", async () => {
    dns.lookup.mockRejectedValue(Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }));
    expect((await call("nx.test", {}))[0]?.code).toBe("ENOTFOUND");
    dns.lookup.mockResolvedValue([]);
    expect((await call("empty.test", {}))[0]).toBeInstanceOf(Error);
    dns.lookup.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    const viaTwoArgs = await new Promise((resolve) => safeLookup("ok.test", (...a) => resolve(a)));
    expect(viaTwoArgs).toEqual([null, "93.184.216.34", 4]);
  });

  it("END TO END: DNS says 'public' for the safety check, then 127.0.0.1 for the connection → request refused, local server never touched", async () => {
    let hits = 0;
    const server = await new Promise((resolve) => { const s = http.createServer((q, r) => { hits++; r.end("<title>secret</title>"); }).listen(0, () => resolve(s)); });
    try {
      const port = server.address().port;
      // 1st lookup = isSafeUrl() (public), every later lookup = the connection (rebound to loopback)
      dns.lookup.mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }]).mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
      await expect(safeFetchHtml(`http://rebind.test:${port}/`)).rejects.toThrow();
      expect(hits).toBe(0);
      expect(dns.lookup.mock.calls.length).toBeGreaterThanOrEqual(2); // it really did resolve twice — and caught the second answer
    } finally { server.closeAllConnections?.(); server.close(); }
  });
});

// ─────────────── perf: indexes ───────────────
describe("indexes back the hot queries", () => {
  const has = (model, spec) => model.schema.indexes().some(([keys]) => JSON.stringify(keys) === JSON.stringify(spec));
  it("File: gallery (visibility, folderId, createdAt) and folder membership (folderId)", () => {
    expect(has(File, { visibility: 1, folderId: 1, createdAt: -1 })).toBe(true);
    expect(has(File, { folderId: 1 })).toBe(true);
    expect(has(File, { createdAt: -1 })).toBe(true);
  });
  it("Folder: 'all private folders' no longer scans the collection", () => {
    expect(has(Folder, { visibility: 1, createdAt: -1 })).toBe(true);
  });
  it("File.encVersion defaults to 1 and only allows 1 or 2", () => {
    expect(new File({ originalName: "x" }).encVersion).toBe(1);
    expect(new File({ originalName: "x", encVersion: 3 }).validateSync()?.errors?.encVersion).toBeDefined();
    expect(new File({ originalName: "x", encVersion: 2 }).validateSync()?.errors?.encVersion).toBeUndefined();
  });
});

// ─────────────── perf: reads must not write ───────────────
describe("legacy-token migration runs once at start-up, not inside GET handlers", () => {
  it("gives a token to documents that lack one (missing, null or empty) and reports how many", async () => {
    const mk = (ids) => ({
      find: vi.fn(() => ({ lean: async () => ids.map((_id) => ({ _id })) })),
      updateOne: vi.fn(async () => ({ modifiedCount: 1 })),
    });
    const F = mk(["a", "b"]), Fo = mk(["c"]);
    expect(await migrateLegacyTokens({ File: F, Folder: Fo })).toBe(3);
    const [filter, update] = F.updateOne.mock.calls[0];
    expect(filter._id).toBe("a");
    expect(filter.$or).toEqual([{ shareToken: { $exists: false } }, { shareToken: null }, { shareToken: "" }]); // never overwrites a token set meanwhile
    expect(update.$set.shareToken).toHaveLength(10);
    expect(F.updateOne.mock.calls[1][1].$set.shareToken).not.toBe(update.$set.shareToken);
  });
  it("counts only documents actually modified (a concurrent writer won the race)", async () => {
    const M = { find: () => ({ lean: async () => [{ _id: "a" }, { _id: "b" }] }), updateOne: vi.fn().mockResolvedValueOnce({ modifiedCount: 0 }).mockResolvedValueOnce({ modifiedCount: 1 }) };
    expect(await migrateLegacyTokens({ File: M, Folder: { find: () => ({ lean: async () => [] }), updateOne: vi.fn() } })).toBe(1);
  });
  it("nothing to do → no writes", async () => {
    const M = { find: () => ({ lean: async () => [] }), updateOne: vi.fn() };
    expect(await migrateLegacyTokens({ File: M, Folder: M })).toBe(0);
    expect(M.updateOne).not.toHaveBeenCalled();
  });
});

// ─────────────── SEC-10: active content on the storage domain ───────────────
describe("storageContentType — a public storage URL never renders an uploaded page", () => {
  it("HTML, XML, SVG, scripts and shell are stored as text/plain", () => {
    for (const t of ["text/html", "TEXT/HTML", "application/xhtml+xml", "image/svg+xml", "application/xml", "text/xml",
      "text/javascript", "application/javascript", "text/jsx", "text/typescript", "text/tsx", "application/x-sh", "text/css"]) {
      expect(storageContentType(t), t).toBe("text/plain");
    }
  });
  it("everything else keeps its real type", () => {
    for (const t of ["image/png", "image/jpeg", "video/mp4", "application/pdf", "application/zip", "text/plain", "text/csv", "application/json", "application/octet-stream"]) {
      expect(storageContentType(t), t).toBe(t);
    }
    expect(storageContentType(undefined)).toBeUndefined();
  });
});
