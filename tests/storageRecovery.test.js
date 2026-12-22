import { describe, it, expect, vi, beforeEach } from "vitest";
import { hasStorageRoom, resetStorageQuotaCache } from "../utils/storageQuota.js";
const { db, storage, exists } = vi.hoisted(() => ({
  db: { insertOne: vi.fn(), deleteOne: vi.fn(), updateOne: vi.fn(), find: vi.fn() },
  storage: { remove: vi.fn(), getBucket: vi.fn() },
  exists: vi.fn(),
}));
vi.mock("mongoose", () => ({ default: { connection: { collection: () => db } } }));
vi.mock("../config/supabase.js", () => ({ default: { storage: { from: () => storage } } }));
vi.mock("../models/File.js", () => ({ default: { exists } }));
import { enqueueStorageCleanup, finishStorageCleanup, retryStorageCleanup } from "../utils/storageCleanup.js";
import { checkBucketPrivacy } from "../utils/storageHealth.js";

beforeEach(() => vi.resetAllMocks());
describe("durable storage recovery", () => {
  it("enqueues using the deletion transaction and retains the job when storage is unavailable", async () => {
    db.insertOne.mockResolvedValue({ insertedId: "job" });
    storage.remove.mockResolvedValue({ error: { message: "offline" } });
    const session = {};
    expect(await enqueueStorageCleanup("bucket","path",session)).toBe("job");
    expect(db.insertOne).toHaveBeenCalledWith(expect.objectContaining({ bucket:"bucket", path:"path" }), { session });
    expect(await finishStorageCleanup("job","bucket","path")).toBe(false);
    expect(db.deleteOne).not.toHaveBeenCalled();
  });
  it("retries a pending job and clears it after storage removal", async () => {
    db.find.mockReturnValue({sort:()=>({limit:()=>({toArray:async()=>[{_id:"job",bucket:"bucket",path:"path",attempts:0}]})})});
    exists.mockResolvedValue(null);
    storage.remove.mockResolvedValue({error:null});
    expect(await retryStorageCleanup()).toEqual({removed:1,deferred:0});
    expect(db.deleteOne).toHaveBeenCalledWith({_id:"job"});
  });
  it("never deletes an object if a database record references it", async () => {
    db.find.mockReturnValue({sort:()=>({limit:()=>({toArray:async()=>[{_id:"job",bucket:"bucket",path:"path",attempts:0}]})})});
    exists.mockResolvedValue({_id:"file"});
    await retryStorageCleanup();
    expect(storage.remove).not.toHaveBeenCalled();
  });
  it("keeps in-flight reservations across cache refresh and releases failed uploads", async () => {
    vi.stubEnv("MAX_TOTAL_STORAGE_MB","1");
    resetStorageQuotaCache();
    try {
      const model={aggregate:vi.fn(async()=>[])};
      const first=await hasStorageRoom(800000,model,1000);
      expect((await hasStorageRoom(800000,model,50000)).ok).toBe(false);
      first.release(); first.release();
      expect((await hasStorageRoom(800000,model,50001)).ok).toBe(true);
    } finally { resetStorageQuotaCache(); vi.unstubAllEnvs(); }
  });
  it("classifies actual bucket visibility and handles unavailable metadata", async () => {
    const getBucket=vi.fn().mockResolvedValueOnce({data:{public:false}}).mockResolvedValueOnce({data:{public:true}}).mockRejectedValueOnce(new Error("offline"));
    const client={storage:{getBucket}};
    expect(await checkBucketPrivacy(client,"b")).toBe("private");
    expect(await checkBucketPrivacy(client,"b")).toBe("public");
    expect(await checkBucketPrivacy(client,"b")).toBe("unknown");
  });
});
