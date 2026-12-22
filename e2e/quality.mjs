import assert from "node:assert/strict";
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium, firefox, webkit } from "playwright";
import axe from "axe-core";
import { STRICT_CSP } from "../utils/csp.js";

const engine = process.env.BROWSER_ENGINE || "chromium";
const type = { chromium, firefox, webkit }[engine];
assert(type, "Unsupported browser engine");
const root = fileURLToPath(new URL("../public/", import.meta.url));
const output = path.resolve(process.env.QUALITY_OUTPUT || "quality-results", engine);
await mkdir(output, { recursive: true });
const fixture = Array.from({ length: 65 }, (_, i) => ({
  _id: (i + 1).toString(16).padStart(24, "0"), originalName: `Synthetic document ${i}.txt`,
  fileType: "text/plain", fileSize: 1024, visibility: "public", createdAt: "2025-01-01T00:00:00Z"
}));
const app = express();
app.use((_req, res, next) => { res.set("Content-Security-Policy", STRICT_CSP); next(); });
app.use(express.static(root));
app.get("/app", (_req, res) => res.sendFile(path.join(root, "app.html")));
app.get("/admin", (_req, res) => res.sendFile(path.join(root, "admin.html")));
app.get("/api/files", (_req, res) => res.json({ files: fixture }));
app.get("/api/folders", (_req, res) => res.json({ folders: [] }));
const server = app.listen(0, "127.0.0.1");
await new Promise(resolve => server.once("listening", resolve));
let browser;
const results = [];
const errors = [];
try {
  browser = await type.launch({ headless: true, ...(process.env.CHROME_PATH && engine === "chromium" ? { executablePath: process.env.CHROME_PATH, args: ["--no-sandbox", "--disable-dev-shm-usage"] } : {}) });
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport, colorScheme: theme, reducedMotion: "reduce", bypassCSP: true });
    await context.addInitScript(theme => localStorage.setItem("cv-theme", theme), theme);
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    for (const [name, route] of [["home", "/"], ["vault", "/app"], ["admin", "/admin"]]) {
      await page.goto(`http://127.0.0.1:${server.address().port}${route}`, { waitUntil: "load" });
      if (name === "vault") await page.locator("#fc .fcard").first().waitFor();
      await page.evaluate(async () => { await document.fonts.ready; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
      await page.screenshot({ path: path.join(output, `${name}-${viewport.width}-${theme}.png`), fullPage: true, animations: "disabled" });
      await page.evaluate(axe.source);
      const audit = await page.evaluate(async () => window.axe.run({ runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } }));
      results.push({ name, width: viewport.width, theme, overflow, violations: audit.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary })) })) });
      console.log(name, viewport.width, theme, "overflow:", overflow, "axe:", audit.violations.map(v => v.id).join(",") || "none");
      if (audit.violations.length) console.log(JSON.stringify(results.at(-1).violations));
    }
    await context.close();
  }
} finally {
  await writeFile(path.join(output, "audit.json"), JSON.stringify({ engine, results, errors }, null, 2));
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
assert.deepEqual(errors, []);
assert.equal(results.some(r => r.overflow), false, "Horizontal page overflow");
assert.equal(results.some(r => r.violations.some(v => v.impact === "critical" || v.impact === "serious")), false, "Serious or critical accessibility violations");
