import { describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { createUploadGuard } from "../middleware/uploadGuard.js";
import { galleryPipeline, validGalleryCursor } from "../utils/galleryFeed.js";
const response = () => Object.assign(new EventEmitter(), {
  status: vi.fn().mockReturnThis(), json: vi.fn(), setHeader: vi.fn(),
});
const request = bytes => ({headers:{"content-length":String(bytes)}});

describe("weighted upload admission", () => {
  it("admits small requests but applies aggregate backpressure before buffering", () => {
    const guard = createUploadGuard({maxConcurrent:4,maxBufferedBytes:100});
    const next=vi.fn(), a=response(), b=response(), c=response();
    guard(request(65),a,next);
    guard(request(30),b,next);
    guard(request(10),c,next);
    expect(c.status).toHaveBeenCalledWith(503);
    expect(guard.inFlightBytes()).toBe(95);
    a.emit("finish");a.emit("close");
    expect(guard.inFlightBytes()).toBe(30);
    guard(request(70),response(),next);
    expect(next).toHaveBeenCalledTimes(3);
    expect(guard.inFlightBytes()).toBe(100);
  });
  it("holds capacity after client disconnect until the controller settles", () => {
    const guard=createUploadGuard({maxBufferedBytes:100});
    const req=request(80),res=response();
    guard(req,res,vi.fn());
    const release=guard.hold(req);
    res.emit("close");
    expect(guard.inFlightBytes()).toBe(80);
    release();release();
    expect(guard.inFlightBytes()).toBe(0);
    expect(guard.inFlight()).toBe(0);
  });
  it("rejects a request exceeding the whole budget", () => {
    const guard=createUploadGuard({maxBufferedBytes:100});
    const res=response(),next=vi.fn();
    guard(request(101),res,next);
    expect(res.status).toHaveBeenCalledWith(413);
    expect(next).not.toHaveBeenCalled();
  });
});

describe("gallery cursor", () => {
  it("accepts only start or a valid ObjectId", () => {
    expect(validGalleryCursor("start")).toBe(true);
    expect(validGalleryCursor("123456789012345678901234")).toBe(true);
    for(const bad of [undefined,["start"],"bad","$ne",{}])expect(validGalleryCursor(bad)).toBe(false);
  });
  it("uses indexed keyset boundaries and limits only after excluding private parents", () => {
    const stages=galleryPipeline("123456789012345678901234",20);
    expect(String(stages[0].$match._id.$lt)).toBe("123456789012345678901234");
    expect(stages[0].$match.visibility).toEqual({$ne:"private"});
    expect(stages[1]).toEqual({$sort:{_id:-1}});
    expect(stages[2].$lookup.pipeline[0]).toEqual({$match:{visibility:"private"}});
    expect(stages[3]).toEqual({$match:{"privateParent.0":{$exists:false}}});
    expect(stages[4]).toEqual({$limit:21});
    expect(stages[5].$unset).toContain("manageKeyHash");
  });
});
