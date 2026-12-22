import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium, firefox, webkit } from "playwright";
import { STRICT_CSP } from "../utils/csp.js";
const engine=process.env.BROWSER_ENGINE||"chromium";
const type={chromium,firefox,webkit}[engine];
assert(type,"Unsupported browser engine");
const app=express();
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../public");
app.use((_req,res,next)=>{res.set("Content-Security-Policy",STRICT_CSP);next();});
app.use(express.static(root));
app.get("/app",(_req,res)=>res.sendFile(path.join(root,"app.html")));
app.get("/api/files",(_req,res)=>res.json({files:[]}));
app.get("/api/folders",(_req,res)=>res.json({folders:[]}));
const server=app.listen(0,"127.0.0.1");
await new Promise(resolve=>server.once("listening",resolve));
let browser;
try {
  browser=await type.launch({headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:"reduce"});
  const errors=[];
  page.on("pageerror",err=>errors.push(err.message));
  const base="http://127.0.0.1:"+server.address().port;
  await page.goto(base+"/app");
  assert(await page.locator(".encryption-required").isVisible());
  assert.equal(await page.locator("#encToggle").count(),0);
  await page.goto(base+"/admin.html");
  assert(await page.locator("#key").isVisible());
  assert.equal(await page.locator("#workspace").isVisible(),false);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),"Admin mobile horizontal overflow");
  const secure=await page.evaluate(async()=>{
    const key=await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const plaintext=new TextEncoder().encode("cryptex browser canary");
    const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,plaintext);
    const result=await crypto.subtle.decrypt({name:"AES-GCM",iv},key,cipher);
    return new TextDecoder().decode(result)==="cryptex browser canary";
  });
  assert(secure);
  assert.deepEqual(errors,[]);
  console.log(engine+": mobile admin, mandatory encryption and WebCrypto smoke passed");
} finally {
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
