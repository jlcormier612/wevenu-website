import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  activityWindowsCompete,
  anyWindowIncomplete,
  peakConcurrentDemand,
  peakWithPlanUsed,
  remainingForSetup,
  resolveActivityWindow,
  type ActivityWindowInput,
} from "@/lib/inventory/complementary-demand";
import type { StockSharingSettings } from "@/lib/inventory/reservations";

const sameDay: StockSharingSettings = { mode: "same_day", turnaroundMinutes: 180 };
const byTime: StockSharingSettings = { mode: "by_time", turnaroundMinutes: 180 };

function win(partial: ActivityWindowInput, mode: StockSharingSettings["mode"] = "by_time") {
  return resolveActivityWindow(partial, mode);
}

describe("complementary-demand — INV-COMPLEMENT-01", () => {
  it("same_day: overlapping complementary setups peak = sum (no reuse)", () => {
    const windows = [
      win({ setupKey: "cer", setupName: "Ceremony", date: "2039-08-11", startTime: "14:00", endTime: "15:00", used: 100 }, "same_day"),
      win({ setupKey: "rec", setupName: "Reception", date: "2039-08-11", startTime: "18:00", endTime: "23:00", used: 100 }, "same_day"),
    ];
    assert.equal(peakConcurrentDemand(windows, sameDay), 200);
    assert.equal(remainingForSetup({ setupKey: "cer", windows, settings: sameDay, limit: 100 }), 0);
    assert.equal(remainingForSetup({ setupKey: "rec", windows, settings: sameDay, limit: 100 }), 0);
  });

  it("by_time: non-overlapping with turnaround allows reuse — peak = max", () => {
    // Ceremony ends 15:00; turnaround 180 → clear at 18:00; reception 18:00–23:00
    const windows = [
      win({ setupKey: "cer", date: "2039-08-11", startTime: "14:00", endTime: "15:00", used: 100 }),
      win({ setupKey: "rec", date: "2039-08-11", startTime: "18:00", endTime: "23:00", used: 100 }),
    ];
    assert.equal(windows.every((w) => w.windowComplete), true);
    assert.equal(activityWindowsCompete(windows[0]!, windows[1]!, byTime), false);
    assert.equal(peakConcurrentDemand(windows, byTime), 100);
    assert.equal(remainingForSetup({ setupKey: "cer", windows, settings: byTime, limit: 100 }), 0);
    assert.equal(remainingForSetup({ setupKey: "rec", windows, settings: byTime, limit: 100 }), 0);
    // Empty reception can still place up to 100 while ceremony has 100
    const recEmpty = [
      windows[0]!,
      { ...windows[1]!, used: 0 },
    ];
    assert.equal(remainingForSetup({ setupKey: "rec", windows: recEmpty, settings: byTime, limit: 100 }), 100);
  });

  it("by_time: insufficient gap still competes", () => {
    const windows = [
      win({ setupKey: "cer", date: "2039-08-11", startTime: "14:00", endTime: "15:00", used: 100 }),
      win({ setupKey: "rec", date: "2039-08-11", startTime: "16:00", endTime: "22:00", used: 100 }),
    ];
    assert.equal(activityWindowsCompete(windows[0]!, windows[1]!, byTime), true);
    assert.equal(peakConcurrentDemand(windows, byTime), 200);
    assert.equal(remainingForSetup({ setupKey: "rec", windows, settings: byTime, limit: 100 }), 0);
  });

  it("by_time: missing activity times → conservative full-day compete on same date", () => {
    const windows = [
      win({ setupKey: "cer", date: "2039-08-11", startTime: null, endTime: null, used: 100 }),
      win({ setupKey: "rec", date: "2039-08-11", startTime: "18:00", endTime: "23:00", used: 100 }),
    ];
    assert.equal(windows[0]!.windowComplete, false);
    assert.equal(anyWindowIncomplete(windows), true);
    assert.equal(peakConcurrentDemand(windows, byTime), 200);
  });

  it("EO entitlement: overlapping caps total placed across setups to 100", () => {
    const base = [
      win({ setupKey: "cer", date: "2039-08-11", startTime: "14:00", endTime: "16:00", used: 60 }),
      win({ setupKey: "rec", date: "2039-08-11", startTime: "15:00", endTime: "22:00", used: 0 }),
    ];
    // Overlap → remaining on reception = 100 - 60 = 40
    assert.equal(remainingForSetup({ setupKey: "rec", windows: base, settings: byTime, limit: 100 }), 40);
    const both = [
      { ...base[0]!, used: 60 },
      { ...base[1]!, used: 40 },
    ];
    assert.equal(peakConcurrentDemand(both, byTime), 100);
    assert.equal(remainingForSetup({ setupKey: "cer", windows: both, settings: byTime, limit: 100 }), 0);
    assert.equal(remainingForSetup({ setupKey: "rec", windows: both, settings: byTime, limit: 100 }), 0);
  });

  it("EO entitlement: reusable setups each may use full 100 without peak > 100", () => {
    const both = [
      win({ setupKey: "cer", date: "2039-08-11", startTime: "11:00", endTime: "12:00", used: 100 }),
      win({ setupKey: "rec", date: "2039-08-11", startTime: "18:00", endTime: "23:00", used: 100 }),
    ];
    assert.equal(peakConcurrentDemand(both, byTime), 100);
    // Concurrent client placement: adding one more on either exceeds
    assert.equal(remainingForSetup({ setupKey: "cer", windows: both, settings: byTime, limit: 100 }), 0);
    assert.equal(remainingForSetup({ setupKey: "rec", windows: both, settings: byTime, limit: 100 }), 0);
  });

  it("separate days never compete under same_day", () => {
    const windows = [
      win({ setupKey: "reh", date: "2039-08-10", startTime: null, endTime: null, used: 100 }, "same_day"),
      win({ setupKey: "wed", date: "2039-08-11", startTime: null, endTime: null, used: 100 }, "same_day"),
    ];
    assert.equal(activityWindowsCompete(windows[0]!, windows[1]!, sameDay), false);
    assert.equal(peakConcurrentDemand(windows, sameDay), 100);
  });

  it("alternatives are caller-excluded — peak only sees working layouts passed in", () => {
    const workingOnly = [
      win({ setupKey: "rec", date: "2039-08-11", startTime: "18:00", endTime: "23:00", used: 100 }),
    ];
    assert.equal(peakConcurrentDemand(workingOnly, byTime), 100);
  });

  it("three complementary setups with partial overlaps use interval peak (not Math.max)", () => {
    // A 10–14 used 40, B 12–16 used 40, C 15–20 used 40 → peak 80 (A∩B then B∩C), not 120 or max=40
    const windows = [
      win({ setupKey: "a", floorPlanId: "pa", date: "2039-08-11", startTime: "10:00", endTime: "14:00", used: 40 }),
      win({ setupKey: "b", floorPlanId: "pb", date: "2039-08-11", startTime: "12:00", endTime: "16:00", used: 40 }),
      win({ setupKey: "c", floorPlanId: "pc", date: "2039-08-11", startTime: "15:00", endTime: "20:00", used: 40 }),
    ];
    assert.equal(peakConcurrentDemand(windows, { mode: "by_time", turnaroundMinutes: 0 }), 80);
    // Live preview: raise B to 50 → peak becomes 90 (A+B at 12–14)
    assert.equal(
      peakWithPlanUsed(windows, "pb", 50, { mode: "by_time", turnaroundMinutes: 0 }),
      90,
    );
    // Live preview: empty C while A+B still overlap → peak 80
    assert.equal(
      peakWithPlanUsed(windows, "pc", 0, { mode: "by_time", turnaroundMinutes: 0 }),
      80,
    );
  });
});
