import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";

const html = await readFile(new URL("../public/admin.html",import.meta.url),"utf8");
const script = await readFile(new URL("../public/js/admin.js",import.meta.url),"utf8");
const dom = new JSDOM(html,{url:"https://example.test/admin", runScripts:"outside-only"});
const {window:w}=dom;
const $=id=>w.document.getElementById(id);
const key="Z".repeat(43), ids=["1".repeat(24),"2".repeat(24)];
const rows=[{id:ids[0],label:"<script>public</script>",bytes:30,kind:"file",visibility:"public",encrypted:false},{id:ids[1],label:"Encrypted file",bytes:42,kind:"file",visibility:"private",encrypted:true}];
const deleted=new Set();
let confirmed=false;
w.matchMedia=()=>({matches:false});
w.confirm=()=>confirmed;
w.fetch=async (url,options)=>{
  assert.equal(options.headers["X-Admin-Key"],key);
  assert.equal(options.credentials,"omit");
  const parsed=new URL(url,w.location.href);
  let data;
  if(parsed.pathname.endsWith("/health")) data={bucketPrivacy:"private",signedReads:true,pendingCleanup:2,dueCleanup:1,quotaMode:"shared",checkedAt:new Date().toISOString()};
  else if(parsed.pathname.endsWith("/stats")) data={total:rows.length-deleted.size,encrypted:1,links:0,public:1,bytes:72,capBytes:100};
  else if(options.method==="DELETE"){
    const id=parsed.pathname.split("/").at(-1);
    assert.equal(JSON.parse(options.body).confirmId,id);deleted.add(id);
    data={deleted:true,storageRemoved:id===ids[0]};
  } else data={items:rows.filter(row=>!deleted.has(row.id)&&(!parsed.searchParams.get("encryption")||row.encrypted===(parsed.searchParams.get("encryption")==="encrypted"))),nextCursor:null};
  return {ok:true,json:async()=>data};
};
if (!w.HTMLDialogElement.prototype.showModal) w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute("open","");};
if (!w.HTMLDialogElement.prototype.close) w.HTMLDialogElement.prototype.close=function(){this.removeAttribute("open");this.dispatchEvent(new w.Event("close"));};
const wait=async fn=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,10));}throw Error("Timed out waiting for dashboard update");};
try {
  w.eval(script); $("key").value=key; $("unlock").dispatchEvent(new w.Event("submit",{cancelable:true}));
  await wait(()=>$("total").textContent==="2"&&!$("refresh").disabled);
  assert.equal($("workspace").hidden,false);assert.equal($("key").value,"");
  $("check-health").click();await wait(()=>$("health-fields").textContent.includes("Shared MongoDB"));
  assert($("health-fields").textContent.includes("Private"));
  assert(!JSON.stringify([w.localStorage,w.sessionStorage]).includes(key));
  assert.equal($("items").querySelector("strong").textContent,"<script>public</script>");
  assert.equal($("items").querySelector("script"),null);
  $("items").querySelector("button").click();assert($("details").open);assert($("detail-fields").textContent.includes(ids[0]));
  $("close-details").click();
  $("encryption").value="encrypted";$("encryption").dispatchEvent(new w.Event("change"));
  await wait(()=>$("items").children.length===1&&!$("refresh").disabled);
  assert.equal($("items").querySelector("strong").textContent,"Encrypted file");
  $("filter-reset").click();await wait(()=>$("items").children.length===2&&!$("refresh").disabled);
  $("select-all").click();assert.equal($("selected-count").textContent,"2 selected");
  $("bulk-delete").click();assert.equal(deleted.size,0);
  confirmed=true;$("bulk-delete").click();await wait(()=>deleted.size===2&&!$("refresh").disabled);
  assert.equal($("items").children.length,0);
  assert.match($("status").textContent,/2 deleted.*1 require storage cleanup/);
  assert.match($("activity-list").textContent,/Cleanup required/);
  $("lock").click();assert($("workspace").hidden);assert.equal($("total").textContent,"—");assert.equal($("activity-list").textContent,"No actions yet.");assert(! $("health-fields").textContent.includes("Shared MongoDB"));
  console.log("Moderation DOM: authentication, privacy, details, filters, reset, selection, cancellation, bulk delete, cleanup warning and lock passed.");
} finally { w.close(); }
