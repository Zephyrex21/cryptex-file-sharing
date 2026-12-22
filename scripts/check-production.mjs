// Low-impact production verification: only GET requests, no credentials,
// mutations, scanning, file contents or access tokens.
import assert from "node:assert/strict";
const origin = "https://cryptex-file-sharing-9243.onrender.com";
const get = path => fetch(origin+path,{redirect:"error",signal:AbortSignal.timeout(90_000)});
const home = await get("/");
assert.equal(home.status,200);
assert.match(home.headers.get("content-security-policy")||"",/default-src 'self'/);
assert.equal(home.headers.get("x-frame-options"),"DENY");
assert.equal(home.headers.get("x-content-type-options"),"nosniff");
assert.equal(home.headers.get("referrer-policy"),"no-referrer");
assert.match(home.headers.get("strict-transport-security")||"",/max-age=\d+/);
await home.body?.cancel();
for(const path of ["/healthz","/readyz"]){
  const res=await get(path);assert.equal(res.status,200);
  console.log(path,(await res.json()).status);
}
const admin=await get("/api/moderation/health");
assert([401,503].includes(admin.status),"Anonymous moderation diagnostics must not be accessible");
assert.match(admin.headers.get("cache-control")||"",/no-store/);
await admin.body?.cancel();
console.log("Security headers and anonymous moderation denial passed. Not a penetration test.");
