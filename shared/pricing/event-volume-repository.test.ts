import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { mapEventRowsToVolumeInputs } from "./event-volume-repository";
import { evaluateEventVolume } from "./event-volume";

describe("mapEventRowsToVolumeInputs historical imports", () => {
  it("drops Bring-Your-Business / white-glove imported clients from SaaS volume (Oehme)", () => {
    const inputs = mapEventRowsToVolumeInputs([
      {
        id: "hist-1",
        status: "complete",
        event_date: "2026-06-15",
        booked_at: "2025-01-01T00:00:00Z",
        clients: { is_historical_import: true },
      },
      {
        id: "live-1",
        status: "confirmed",
        event_date: "2027-09-01",
        booked_at: "2026-12-01T00:00:00Z",
        clients: { is_historical_import: false },
      },
    ]);
    assert.equal(inputs.length, 1);
    assert.equal(inputs[0]!.id, "live-1");

    const volume = evaluateEventVolume({
      asOfDate: "2026-12-15",
      events: inputs,
    });
    assert.equal(volume.peakCount, 1);
    assert.equal(volume.peakYear, 2027);
    assert.equal(volume.recommendedPlan, "starter");
  });

  it("treats a fully imported backlog as zero live volume", () => {
    const inputs = mapEventRowsToVolumeInputs(
      Array.from({ length: 52 }, (_, i) => ({
        id: `h${i}`,
        status: "complete",
        event_date: "2026-05-01",
        booked_at: null,
        clients: { is_historical_import: true },
      })),
    );
    assert.equal(inputs.length, 0);
    const volume = evaluateEventVolume({ asOfDate: "2026-12-15", events: inputs });
    assert.equal(volume.peakCount, 0);
    assert.equal(volume.recommendedPlan, "starter");
  });
});
