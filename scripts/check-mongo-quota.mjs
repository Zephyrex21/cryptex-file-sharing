import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { galleryPipeline } from "../utils/galleryFeed.js";
import { reserveSharedStorage } from "../utils/sharedQuota.js";
const uri = process.env.MONGO_TEST_URI;
if (!uri || !/^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=[a-zA-Z0-9_-]+$/.test(uri)) {
  throw new Error("MONGO_TEST_URI must point to a dedicated loopback replica set with no database name");
}
const dbName = "cryptex_test_" + randomUUID().replaceAll("-", "");
const one = await mongoose.createConnection(uri, {dbName,serverSelectionTimeoutMS:15000}).asPromise();
let two;
try {
  two = await mongoose.createConnection(uri, {dbName,serverSelectionTimeoutMS:15000}).asPromise();
  const schema = new mongoose.Schema({fileSize:Number});
  const A = one.model("QuotaFile",schema,"files");
  const B = two.model("QuotaFile",schema,"files");
  await A.createCollection();
  await one.createCollection("storage_cleanup");
  await A.create({fileSize:100});
  const result = await Promise.all([reserveSharedStorage(800,A,1000),reserveSharedStorage(800,B,1000)]);
  assert.equal(result.filter(r=>r.ok).length,1,"two connections cannot double-admit");
  const admitted = result.find(r=>r.ok);
  await admitted.track("test-only","canary.bin");
  assert.equal(await one.collection("storage_cleanup").countDocuments({kind:"upload-intent"}),1);
  await admitted.release(false);
  assert.equal(await one.collection("storage_cleanup").countDocuments({kind:"cleanup"}),1);
  assert.equal((await reserveSharedStorage(200,B,1000)).ok,false,"pending cleanup counts toward the cap");
  await one.collection("storage_cleanup").deleteOne({path:"canary.bin"});
  const next = await reserveSharedStorage(800,B,1000);
  assert(next.ok);
  await next.track("test-only","committed.bin");
  await B.create({fileSize:800});
  await next.release(true);
  assert.equal((await reserveSharedStorage(101,A,1000)).ok,false,"committed bytes count toward the cap");
  assert.equal(await one.collection("storage_cleanup").countDocuments({}),0);
  console.log("Real MongoDB replica-set integration: concurrent admission, durable journals, failed and committed reservations passed.");
  const gallery = one.collection("gallery_files"), folders = one.collection("folders");
  const parent = new mongoose.Types.ObjectId();
  await folders.insertOne({_id:parent, visibility:"private"});
  const publicRows = Array.from({length:205},()=>({_id:new mongoose.Types.ObjectId(), visibility:"public", manageKeyHash:"canary"}));
  await gallery.insertMany([...publicRows,
    {_id:new mongoose.Types.ObjectId(),visibility:"private"},
    {_id:new mongoose.Types.ObjectId(),visibility:"public",folderId:parent},
  ]);
  const first = await gallery.aggregate(galleryPipeline("start",100),{maxTimeMS:5000}).toArray();
  assert.equal(first.length,101);
  await gallery.insertOne({_id:new mongoose.Types.ObjectId(),visibility:"public"});
  const second = await gallery.aggregate(galleryPipeline(String(first[99]._id),100)).toArray();
  const third = await gallery.aggregate(galleryPipeline(String(second[99]._id),100)).toArray();
  const seen = [...first.slice(0,100), ...second.slice(0,100), ...third];
  assert.equal(seen.length,205);
  assert.deepEqual(seen.map(x=>String(x._id)).sort(),publicRows.map(x=>String(x._id)).sort());
  assert(seen.every(x=>!x.manageKeyHash&&!x.privateParent));
  console.log("Real MongoDB gallery: bounded pages, private-folder exclusion, no duplication after concurrent insertion.");
} finally {
  await one.dropDatabase(); // generated isolated test DB only, never a configured application database
  await two?.close();
  await one.close();
}
