import { describe, expect, it, vi } from "vitest";
import { reserveSharedStorage } from "../utils/sharedQuota.js";

function fixture({ committed=0, pending=0, leases=[] }={}) {
  const ledger={updateOne:vi.fn(async()=>({})),findOneAndUpdate:vi.fn(async()=>({leases}))};
  const cleanup={aggregate:vi.fn(()=>({toArray:async()=>[{total:pending}]})),
    insertOne:vi.fn(async()=>({insertedId:"intent"})),deleteOne:vi.fn(async()=>({})),updateOne:vi.fn(async()=>({}))};
  const session={withTransaction:vi.fn(async fn=>await fn()),endSession:vi.fn(async()=>{})};
  const db={collection:name=>name==="storage_quota"?ledger:cleanup,startSession:async()=>session};
  const model={db,aggregate:vi.fn(()=>({session:async()=>[{total:committed}]}))};
  return {ledger,cleanup,session,model};
}
describe("shared quota admission",()=>{
  it("accounts for committed bytes, pending cleanup and live leases",async()=>{
    const {model}=fixture({committed:100,pending:100,leases:[{id:"a",bytes:700,expiresAt:2000}]});
    expect((await reserveSharedStorage(101,model,1000,1000)).ok).toBe(false);
    expect((await reserveSharedStorage(100,model,1000,1000)).ok).toBe(true);
  });
  it("ignores expired leases, journals before upload and releases once after success",async()=>{
    const {model,ledger,cleanup,session}=fixture({leases:[{id:"old",bytes:900,expiresAt:500}]});
    const r=await reserveSharedStorage(800,model,1000,1000);
    expect(r.ok).toBe(true);
    await r.track("bucket","random.bin");
    expect(cleanup.insertOne).toHaveBeenCalledWith(expect.objectContaining({path:"random.bin",bytes:800,kind:"upload-intent"}));
    await r.release(true);await r.release(true);
    expect(cleanup.deleteOne).toHaveBeenCalledTimes(1);
    expect(ledger.updateOne.mock.calls.filter(c=>c[1].$pull)).toHaveLength(1);
    expect(session.endSession).toHaveBeenCalledTimes(1);
  });
  it("expedites the durable intent after failed upload",async()=>{
    const {model,cleanup}=fixture();
    const r=await reserveSharedStorage(10,model,1000);
    await r.track("bucket","random.bin");await r.release(false);
    expect(cleanup.updateOne).toHaveBeenCalledWith({_id:"intent"},{$set:{kind:"cleanup",nextAttempt:expect.any(Date)}});
    expect(cleanup.deleteOne).not.toHaveBeenCalled();
  });
  it("denies uploads when the transaction fails",async()=>{
    const {model,session}=fixture();
    session.withTransaction.mockRejectedValue(new Error("offline"));
    expect((await reserveSharedStorage(10,model,1000)).ok).toBe(false);
    expect(session.endSession).toHaveBeenCalled();
  });
});
