import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampCenterInRoom,
  rotatedAabbHalfExtents,
} from "@/lib/floor-plans/pointer-canvas";

describe("rotatedAabbHalfExtents", () => {
  it("matches axis-aligned half size at 0°", () => {
    assert.deepEqual(rotatedAabbHalfExtents(40, 20, 0), { halfW: 20, halfH: 10 });
  });

  it("swaps extents at 90°", () => {
    const e = rotatedAabbHalfExtents(40, 20, 90);
    assert.ok(Math.abs(e.halfW - 10) < 1e-9);
    assert.ok(Math.abs(e.halfH - 20) < 1e-9);
  });
});

describe("clampCenterInRoom", () => {
  it("allows flush placement against all four walls for axis-aligned objects", () => {
    const roomW = 200;
    const roomH = 100;
    const w = 40;
    const h = 20;
    assert.deepEqual(clampCenterInRoom(0, 50, w, h, 0, roomW, roomH), { x: 20, y: 50 });
    assert.deepEqual(clampCenterInRoom(200, 50, w, h, 0, roomW, roomH), { x: 180, y: 50 });
    assert.deepEqual(clampCenterInRoom(100, 0, w, h, 0, roomW, roomH), { x: 100, y: 10 });
    assert.deepEqual(clampCenterInRoom(100, 100, w, h, 0, roomW, roomH), { x: 100, y: 90 });
  });

  it("does not invent an inward margin beyond the footprint", () => {
    const c = clampCenterInRoom(20, 10, 40, 20, 0, 200, 100);
    assert.equal(c.x, 20);
    assert.equal(c.y, 10);
  });

  it("uses rotated footprint so corners can still reach walls", () => {
    const { halfW, halfH } = rotatedAabbHalfExtents(40, 20, 90);
    const c = clampCenterInRoom(0, 0, 40, 20, 90, 200, 100);
    assert.equal(c.x, halfW);
    assert.equal(c.y, halfH);
  });
});
