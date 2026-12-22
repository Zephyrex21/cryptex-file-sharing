// Real Chromium, actual static assets and enforced server CSP. Network/API
// fixtures are local only; no production SaaS or data is touched.
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium } from "playwright";
import { STRICT_CSP } from "../utils/csp.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = express();
app.use((_req, res, next) => { res.set("Content-Security-Policy", STRICT_CSP); next(); });
app.use(express.static(path.join(root, "public")));
app.get("/app", (_req, res) => res.sendFile(path.join(root, "public/app.html")));
app.get("/api/files", (_req,res)=>res.json({ files: [] }));
app.get("/api/folders", (_req,res)=>res.json({ folders: [] }));
const server = app.listen(0, "127.0.0.1");
await new Promise(resolve => server.once("listening", resolve));
let browser;
try {
  browser = await chromium.launch({ headless:true, args:["--no-sandbox"], ...(process.env.CHROMIUM_PATH ? { executablePath:process.env.CHROMIUM_PATH } : {}) });
  const context=await browser.newContext({permissions:["clipboard-read","clipboard-write"],reducedMotion:"reduce"});
  const page=await context.newPage();
  const errors=[];
  page.on("pageerror", err=>errors.push(err.message));
  page.on("console", msg=>{if(msg.type()==="error"&&/Content Security Policy|Refused to execute/i.test(msg.text()))errors.push(msg.text());});
  const base=`http://127.0.0.1:${server.address().port}`;
  await page.goto(base);
  await page.locator("#nl-encryption").click();
  await page.waitForFunction(()=>document.querySelector("#nl-encryption").classList.contains("active"));
  await page.locator("#navCta").click();
  await page.waitForURL("**/app");
  assert.equal(await page.locator("#encToggle").count(),0);
  assert.match(await page.locator(".encryption-required").innerText(),/always on/i);
  await page.locator("#mySharesBtn").click();
  await page.waitForSelector("#mySharesModal.open");
  await page.locator("#mySharesModal .atf-close").click();
  assert.equal(await page.locator("#mySharesModal.open").count(),0);
  let uploads=0;
  await page.route("**/api/files/upload", async route=>{
    const body=route.request().postDataBuffer();
    const text=body.toString("latin1");
    assert.match(text,/name="encrypted"\r\n\r\ntrue/);
    assert.match(text,/filename="encrypted.bin"/);
    assert(!text.includes("secret-plan.txt"));
    assert(!text.includes("CONFIDENTIAL TEST PAYLOAD"));
    const id=(++uploads).toString(16).padStart(24,"0");
    await route.fulfill({status:201,json:{file:{_id:id,encrypted:true,visibility:"private",shareToken:"abcdef1234",originalName:"Encrypted file"},manageKey:"x".repeat(43)}});
  });
  await page.locator("#fInput").setInputFiles([
    {name:"secret-plan.txt",mimeType:"text/plain",buffer:Buffer.from("CONFIDENTIAL TEST PAYLOAD")},
    {name:"secret-plan.txt",mimeType:"text/plain",buffer:Buffer.from("CONFIDENTIAL TEST PAYLOAD")},
  ]);
  await page.waitForSelector("#privRevealModal.open");
  assert.equal(uploads,1,"next upload must wait until the user can save the first link");
  await page.getByRole("button",{name:"Got it"}).click();
  await page.waitForFunction(()=>document.querySelector("#privRevealModal").classList.contains("open"));
  assert.equal(uploads,2);
  await page.getByRole("button",{name:"Got it"}).click();
  assert.equal(await page.locator("#privRevealModal.open").count(),0);
  // The operator interface never caches or stores its credential. Exercise
  // real DOM interactions and confirm only the moderation route receives it.
  const adminKey = "z".repeat(43), adminId = "1".repeat(24), adminId2 = "2".repeat(24);
  let deleted = false;
  let adminDeleted = new Set();
  const itemFixture = [{id:adminId,label:"<script>unsafe label</script>",kind:"file",bytes:42,visibility:"public",encrypted:false},{id:adminId2,label:"Encrypted file",kind:"file",bytes:100,visibility:"private",encrypted:true}];
  await page.route("**/api/moderation/stats", async route => {
    assert.equal(route.request().headers()["x-admin-key"],adminKey);
    await route.fulfill({json:{total:2-adminDeleted.size,encrypted:1,links:0,public:1,bytes:142,capBytes:10000}});
  });
  await page.route("**/api/moderation/files**", async route => {
    const req = route.request();
    assert.equal(req.headers()["x-admin-key"], adminKey);
    if (req.method() === "DELETE") {
      const id = req.url().split("/").at(-1);
      assert(itemFixture.some(i=>i.id===id));
      assert.equal(JSON.parse(req.postData()).confirmId, id);
      adminDeleted.add(id); deleted = true;
      await route.fulfill({json:{deleted:true,storageRemoved:true,message:"Item deleted"}});
    } else { const q = new URL(req.url()).searchParams; await route.fulfill({json:{items:itemFixture.filter(i=>!adminDeleted.has(i.id) && (!q.get("encryption") || i.encrypted === (q.get("encryption")==="encrypted"))),nextCursor:null}}); }
  });
  await page.goto(base + "/admin.html");
  await page.locator("#key").fill(adminKey);
  await page.getByRole("button",{name:"Unlock"}).click();
  await page.locator(".item").first().waitFor();
  assert.equal(await page.locator(".item strong").first().innerText(),"<script>unsafe label</script>");
  assert.equal(await page.locator(".item script").count(),0);
  assert.equal(await page.locator("#key").inputValue(),"");
  assert.equal(await page.evaluate(k=>JSON.stringify([localStorage,sessionStorage]).includes(k),adminKey),false);
  await page.waitForFunction(()=>document.querySelector("#total").textContent==="2");
  await page.getByRole("button",{name:"Details",exact:true}).first().click();
  await page.locator("#details[open]").waitFor();
  assert.match(await page.locator("#detail-fields").innerText(),new RegExp(adminId));
  await page.locator("#close-details").click();
  await page.locator("#encryption").selectOption("encrypted");
  await page.waitForFunction(()=>document.querySelectorAll(".item").length===1);
  assert.match(await page.locator(".item strong").innerText(),/Encrypted file/);
  await page.locator("#filter-reset").click();
  await page.waitForFunction(()=>document.querySelectorAll(".item").length===2);
  await page.locator("#select-all").check();
  assert.equal(await page.locator("#selected-count").innerText(),"2 selected");
  page.once("dialog", dialog => dialog.dismiss());
  await page.getByRole("button",{name:"Delete selected",exact:true}).click();
  assert.equal(deleted,false);
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button",{name:"Delete selected",exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector(".item"));
  assert.equal(deleted,true);
  assert.equal(adminDeleted.size,2);
  await page.getByRole("button",{name:"Lock",exact:true}).click();
  assert.equal(await page.locator("#workspace").isVisible(),false);
  // Large-gallery regression: no user data, no third-party resources.
  const bulk=Array.from({length:1000},(_,i)=>({_id:(i+100).toString(16).padStart(24,"0"),
    originalName:`Sample ${i}.txt`,fileType:"text/plain",fileSize:i+10,visibility:"public",
    createdAt:new Date(1700000000000+i*1000).toISOString()}));
  await page.route(/\/api\/files(?:\?.*)?$/,route=>route.fulfill({json:{files:bulk}}));
  await page.setViewportSize({width:390,height:844});
  const started=Date.now();
  await page.goto(base+"/app");
  await page.waitForFunction(()=>document.querySelectorAll("#fc .fcard").length===60);
  const firstPaintMs=Date.now()-started;
  await page.locator("#showMoreWrap button").click();
  assert.equal(await page.locator("#fc .fcard").count(),120);
  await page.locator("#sInput").fill("Sample 999");
  await page.waitForFunction(()=>document.querySelectorAll("#fc .fcard").length===1);
  await page.locator("#clearSearch").click();
  await page.waitForFunction(()=>document.querySelectorAll("#fc .fcard").length===60);
  await page.locator("#sortBtn").click();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("#sortBtn").getAttribute("aria-expanded"),"false");
  await page.unroute(/\/api\/files(?:\?.*)?$/);
  await page.route(/\/api\/files(?:\?.*)?$/,route=>{
    const cursor=new URL(route.request().url()).searchParams.get("cursor");
    return route.fulfill({json:cursor==="start"?{files:bulk.slice(100,200),nextCursor:"previous"}:{files:bulk.slice(0,100),nextCursor:null}});
  });
  await page.goto(base+"/app");
  await page.locator("#olderFiles").waitFor({state:"visible"});
  assert.match(await page.locator("#badge").textContent(),/100 files loaded/);
  await page.locator("#olderFiles").click();
  await page.locator("#olderFiles").waitFor({state:"hidden"});
  assert.match(await page.locator("#badge").textContent(),/200 files/);
  console.log(JSON.stringify({galleryItems:1000,initialCards:60,localNavigationAndFirstBatchMs:firstPaintMs}));
  assert.deepEqual(errors,[]);
  console.log("Real Chromium: navigation, CSP, modal actions, mandatory E2EE, ciphertext request, multi-file link acknowledgement and moderation console passed.");
} finally {
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
