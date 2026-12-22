import { describe, expect, it } from "vitest";
import { gzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import path from "node:path";
describe("compressed first-party asset budgets", () => {
  for (const [asset, max] of [["js/app.js", 48],["css/app.css", 16],["js/home.js", 9],["js/crypto.js", 5]]) {
    it(asset + " remains within " + max + " KiB gzip", () => {
      expect(gzipSync(readFileSync(path.join(__dirname,"../public",asset))).length).toBeLessThanOrEqual(max*1024);
    });
  }
});
