import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import {
  clampPortalFloorPlanZoom,
  fitCanvasZoom,
  PORTAL_FLOOR_PLAN_ZOOM,
} from "@/lib/floor-plans/portal-canvas-view";

describe("fitCanvasZoom", () => {
  it("fits a large room into a smaller viewport (the oversized portal bug)", () => {
    // Room ~40×30 ft in inches → 480×360; viewport ~360×280 after pad.
    const zoom = fitCanvasZoom({
      canvasW: 480,
      canvasH: 360,
      availW: 360,
      availH: 280,
    });
    assert.ok(zoom < 1, `expected zoomed-out fit, got ${zoom}`);
    assert.equal(zoom, Math.min(360 / 480, 280 / 360, PORTAL_FLOOR_PLAN_ZOOM.fitMax));
  });

  it("does not exceed fitMax for tiny canvases", () => {
    const zoom = fitCanvasZoom({
      canvasW: 100,
      canvasH: 80,
      availW: 800,
      availH: 600,
    });
    assert.equal(zoom, PORTAL_FLOOR_PLAN_ZOOM.fitMax);
  });

  it("respects minZoom when the viewport is tiny", () => {
    const zoom = fitCanvasZoom({
      canvasW: 2000,
      canvasH: 2000,
      availW: 40,
      availH: 40,
      minZoom: 0.25,
    });
    assert.equal(zoom, 0.25);
  });
});

describe("clampPortalFloorPlanZoom", () => {
  it("clamps manual zoom to [min, max]", () => {
    assert.equal(clampPortalFloorPlanZoom(0.05), PORTAL_FLOOR_PLAN_ZOOM.min);
    assert.equal(clampPortalFloorPlanZoom(9), PORTAL_FLOOR_PLAN_ZOOM.max);
    assert.equal(clampPortalFloorPlanZoom(1.2), 1.2);
  });
});

describe("portal floor-plan view controls seams", () => {
  const section = readFileSync(resolve("components/portal/floor-plan-section.tsx"), "utf8");

  it("working canvas exposes zoom and Fit plan (same pattern as seating)", () => {
    assert.match(section, /data-testid="floor-plan-zoom-in"/);
    assert.match(section, /data-testid="floor-plan-zoom-out"/);
    assert.match(section, /data-testid="floor-plan-fit-plan"/);
    assert.match(section, /fitCanvasZoom/);
    assert.match(section, /ResizeObserver/);
    // Explicit pixel size from zoom — not w-full stretch (that made tables huge).
    assert.match(section, /width=\{canvasW \* zoom\}/);
    assert.match(section, /height=\{canvasH \* zoom\}/);
  });
});

