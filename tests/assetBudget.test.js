import { describe, expect, it } from "vitest";
import { gzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import path from "node:path";
import { buildVault, vaultModules } from "../scripts/build-vault.mjs";
describe("compressed first-party asset budgets", () => {
  it("the deployed bundle exactly matches authored modules",()=>{
    expect(readFileSync(path.join(__dirname,"../public/js/app.js"),"utf8")).toBe(buildVault());
  });
  it("no authored Vault module exceeds 550 lines",()=>{
    for(const name of vaultModules)expect(readFileSync(path.join(__dirname,"../public/js",name),"utf8").split("\n").length).toBeLessThanOrEqual(550);
  });
  for (const [asset, max] of [["js/app.js", 48],["css/app.css", 16],["js/home.js", 9],["js/crypto.js", 5]]) {
    it(asset + " remains within " + max + " KiB gzip", () => {
      expect(gzipSync(readFileSync(path.join(__dirname,"../public",asset))).length).toBeLessThanOrEqual(max*1024);
    });
  }
});
