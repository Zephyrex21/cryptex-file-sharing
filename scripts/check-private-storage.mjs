// Explicit integration check for a DEDICATED test bucket, never the live bucket.
// Creates only its own random canary and removes it in finally. No keys printed.
import dotenv from "dotenv";
import crypto from "node:crypto";
import assert from "node:assert/strict";
dotenv.config();
const bucket=process.env.SUPABASE_TEST_BUCKET;
if(!bucket || bucket===process.env.SUPABASE_BUCKET || bucket==="cloudvault-files"){
  throw new Error("Set SUPABASE_TEST_BUCKET to a dedicated private integration-test bucket");
}
const {default:supabase}=await import("../config/supabase.js");
const {data:info,error:infoError}=await supabase.storage.getBucket(bucket);
if(infoError || info?.public!==false)throw new Error("Integration bucket must exist and be private");
const storage=supabase.storage.from(bucket), object=`integration-${crypto.randomUUID()}.bin`;
const expected=crypto.randomBytes(128);
const {error}=await storage.upload(object,expected,{contentType:"application/octet-stream",upsert:false});
if(error)throw new Error("Test object upload failed");
try {
  const unauth=await fetch(storage.getPublicUrl(object).data.publicUrl);
  assert([400,401,403,404].includes(unauth.status),"Private bucket must reject anonymous object URL");
  const {data,error}=await storage.createSignedUrl(object,60);
  if(error||!data?.signedUrl)throw new Error("Signed storage read failed");
  const signed=await fetch(data.signedUrl);
  assert(signed.ok);
  assert.deepEqual(Buffer.from(await signed.arrayBuffer()),expected);
  console.log("Private Supabase integration: upload, anonymous denial, signed round-trip passed.");
} finally {
  const {error}=await storage.remove([object]);
  if(error){ console.error("Test canary cleanup failed"); process.exitCode=1; }
  else {
    const {data,error: signError}=await storage.createSignedUrl(object,60);
    if (!signError && data?.signedUrl) {
      const result=await fetch(data.signedUrl,{cache:"no-store"});
      assert([400,401,403,404].includes(result.status),"Deleted canary must not be readable");
    }
    console.log("Private Supabase integration: canary removed.");
  }
}
