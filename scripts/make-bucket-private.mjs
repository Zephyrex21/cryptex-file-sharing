// Operator-only migration: run AFTER the signed-read version is deployed and
// verified. Changes bucket visibility, not its objects, tokens or metadata.
import dotenv from "dotenv";
dotenv.config();
if(!process.env.SUPABASE_BUCKET)throw new Error("Set SUPABASE_BUCKET explicitly");
const bucket=process.env.SUPABASE_BUCKET;
const {default:supabase}=await import("../config/supabase.js");
const {data,error}=await supabase.storage.getBucket(bucket);
if(error || !data)throw new Error("Unable to inspect configured storage bucket");
console.log(`Bucket ${bucket}: ${data.public?"public":"private"}`);
if(!process.argv.includes("--apply")){
  console.log("Dry run. After verifying signed reads and links in production, rerun with --apply.");
}else if(data.public){
  const {error}=await supabase.storage.updateBucket(bucket,{public:false});
  if(error)throw new Error("Bucket privacy update failed");
  const checked=await supabase.storage.getBucket(bucket);
  if(checked.error || checked.data?.public!==false)throw new Error("Bucket privacy could not be verified");
  console.log("Verified private bucket. Existing object paths remain unchanged.");
}
