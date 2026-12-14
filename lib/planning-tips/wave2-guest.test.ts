import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { join } from "node:path";

const ROOT = join(process.cwd());
const GUEST_MIGRATION = readFileSync(
  join(ROOT, "supabase/migrations/20270414020000_planning_tips_for_guest.sql"),
  "utf8",
);
const FROM_API = readFileSync(join(ROOT, "app/api/rsvp/from-the-venue/route.ts"), "utf8");
const FROM_UI = readFileSync(
  join(ROOT, "components/wedding-website/from-the-venue.tsx"),
  "utf8",
);
const WEDDING_SITE = readFileSync(
  join(ROOT, "components/wedding-website/wedding-website.tsx"),
  "utf8",
);
const CONCIERGE = readFileSync(join(ROOT, "app/api/rsvp/concierge/route.ts"), "utf8");
const GUIDE_EDITOR = readFileSync(
  join(ROOT, "components/guide/venue-guide-editor.tsx"),
  "utf8",
);
const TIPS_EDITOR = readFileSync(
  join(ROOT, "components/guide/planning-tips-editor.tsx"),
  "utf8",
);
const AUDIENCE = readFileSync(join(ROOT, "lib/venue-guide/audience.ts"), "utf8");

describe("planning tips Wave 2 wiring", () => {
  it("guest RPC returns only published guests|both tips", () => {
    assert.match(GUEST_MIGRATION, /get_planning_tips_for_guest/);
    assert.match(GUEST_MIGRATION, /audience in \('guests', 'both'\)/);
    assert.match(GUEST_MIGRATION, /published = true/);
    assert.match(GUEST_MIGRATION, /couple_guests/);
    assert.match(GUEST_MIGRATION, /grant execute.*anon/);
  });

  it("From the venue API projects guests + guest tips and hides when empty", () => {
    assert.match(FROM_API, /projectGuideForGuests/);
    assert.match(FROM_API, /get_planning_tips_for_guest/);
    assert.match(FROM_API, /fromTheVenueHasContent/);
    assert.match(FROM_API, /hasContent: false/);
  });

  it("wedding site mounts From the venue beside RSVP; empty UI returns null", () => {
    assert.match(WEDDING_SITE, /FromTheVenueBlock/);
    assert.match(FROM_UI, /data-testid="from-the-venue"/);
    assert.match(FROM_UI, /if \(loading \|\| groups\.length === 0\) return null/);
    assert.match(FROM_UI, /From the venue/);
  });

  it("concierge keeps client guide projection and appends guest tips", () => {
    assert.match(CONCIERGE, /projectGuideForAudience\(ctx\.venueInfo \?\? null, "clients"\)/);
    assert.match(CONCIERGE, /get_planning_tips_for_guest/);
    assert.match(CONCIERGE, /guestTips/);
    assert.match(CONCIERGE, /Tips from the venue \(for guests\)/);
    // Must not switch operational grounding to guests-only (would drop parking).
    assert.doesNotMatch(
      CONCIERGE,
      /projectGuideForAudience\(ctx\.venueInfo \?\? null, "guests"\)/,
    );
  });

  it("editors expose guest audience options", () => {
    assert.match(GUIDE_EDITOR, /clients_and_guests/);
    assert.match(GUIDE_EDITOR, /value: "everyone"/);
    assert.match(GUIDE_EDITOR, /value: "guests"/);
    assert.match(TIPS_EDITOR, /value: "guests"/);
    assert.match(TIPS_EDITOR, /Clients and guests/);
    assert.match(AUDIENCE, /projectGuideForGuests/);
    assert.match(AUDIENCE, /guestGuideHasContent/);
    assert.match(AUDIENCE, /"everyone"/);
  });
});
