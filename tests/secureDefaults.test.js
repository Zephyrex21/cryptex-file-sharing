import { describe, expect, it, vi } from "vitest";
import { canReadFile, canMutateFile, canDeleteFile, canMoveFile, canMutateFolder, canLeaveFolder, hashManageKey } from "../middleware/auth.js";
import { storageReadUrl } from "../utils/storageRead.js";
import { toClientFile } from "../utils/clientView.js";
import { hasStorageRoom, resetStorageQuotaCache } from "../utils/storageQuota.js";

describe("strict production defaults", () => {
  it("read token cannot change any owned private item", () => {
    const doc = { visibility:"private", shareToken:"read", manageKeyHash:hashManageKey("owner") };
    const req={query:{token:"read", sourceToken:"read",fileToken:"read"},headers:{}};
    expect(canReadFile(req,doc)).toBe(true);
    for(const fn of [canMutateFile,canDeleteFile,canMoveFile,canMutateFolder,canLeaveFolder]){
      expect(fn(req,doc)).toBe(false);
      expect(fn({...req,headers:{"x-manage-key":"owner"}},doc)).toBe(true);
    }
    vi.stubEnv("ALLOW_LEGACY_MUTATION","false");
    try { expect(canMutateFile(req,{ visibility:"public" })).toBe(false); }
    finally { vi.unstubAllEnvs(); }
  });
  it("signs storage paths server-side and never exposes them in gallery metadata", async () => {
    vi.stubEnv("STORAGE_PRIVATE_MODE","true");
    try {
      const sign=vi.fn(async()=>({data:{signedUrl:"https://storage.test/signed"},error:null}));
      const storage={storage:{from:()=>({createSignedUrl:sign})}};
      const file={_id:"1",visibility:"public",filePath:"one.bin",fileUrl:"https://storage.test/public"};
      expect(await storageReadUrl(storage,"bucket",file)).toBe("https://storage.test/signed");
      expect(sign).toHaveBeenCalledWith("one.bin",120);
      expect(toClientFile(file)).not.toHaveProperty("filePath");
      expect(toClientFile(file)).not.toHaveProperty("fileUrl");
      sign.mockResolvedValueOnce({error:{message:"offline"}});
      await expect(storageReadUrl(storage,"bucket",file)).rejects.toThrow("Storage object not available");
    } finally { vi.unstubAllEnvs(); }
  });
  it("serializes quota admissions and counts only one concurrent large request", async()=>{
    vi.stubEnv("MAX_TOTAL_STORAGE_MB","1");
    resetStorageQuotaCache();
    try {
      const model={aggregate:vi.fn(async()=>[{total:0}])};
      const results=await Promise.all([hasStorageRoom(800000,model),hasStorageRoom(800000,model)]);
      expect(results.map(r=>r.ok)).toEqual([true,false]);
      expect(model.aggregate).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllEnvs(); resetStorageQuotaCache(); }
  });
});
