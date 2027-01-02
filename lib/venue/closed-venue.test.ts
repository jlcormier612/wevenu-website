import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import { venueRecordIsClosed } from "@/lib/venue/closed-venue";
import {
  CLOSED_INQUIRY_FORM_TITLE,
  CLOSED_PUBLIC_FORM_TITLE,
  CLOSED_TOUR_PAGE_TITLE,
} from "@/lib/venue/closed-public-intake";

const read = (path: string) => readFileSync(resolve(path), "utf8");

describe("closed venue public intake", () => {
  it("treats access_disabled and suspended as closed", () => {
    assert.equal(venueRecordIsClosed({ access_disabled: true, account_status: "active" }), true);
    assert.equal(venueRecordIsClosed({ access_disabled: false, account_status: "suspended" }), true);
    assert.equal(venueRecordIsClosed({ access_disabled: false, account_status: "active" }), false);
  });

  it("names the Hello to Cheers page rather than claiming the venue stopped taking inquiries", () => {
    assert.match(CLOSED_INQUIRY_FORM_TITLE, /This Hello to Cheers inquiry form is no longer accepting inquiries/);
    assert.match(CLOSED_PUBLIC_FORM_TITLE, /This Hello to Cheers form is no longer accepting submissions/);
    assert.match(CLOSED_TOUR_PAGE_TITLE, /This Hello to Cheers tour page is no longer accepting tour requests/);
    assert.doesNotMatch(CLOSED_INQUIRY_FORM_TITLE, /venue is no longer/i);
    assert.doesNotMatch(CLOSED_PUBLIC_FORM_TITLE, /venue is no longer/i);
    assert.doesNotMatch(CLOSED_TOUR_PAGE_TITLE, /venue is no longer/i);
  });

  it("refuses inquiry, custom form, and tour pages and submits for a closed venue", () => {
    assert.match(read("app/form/[key]/page.tsx"), /venueIsClosed/);
    assert.match(read("app/form/[key]/page.tsx"), /CLOSED_INQUIRY_FORM_TITLE/);
    assert.match(read("app/forms/[token]/page.tsx"), /venueIsClosed/);
    assert.match(read("app/forms/[token]/page.tsx"), /CLOSED_PUBLIC_FORM_TITLE/);
    assert.match(read("app/book/[key]/page.tsx"), /venueIsClosed/);
    assert.match(read("app/book/[key]/page.tsx"), /CLOSED_TOUR_PAGE_TITLE/);
    assert.match(read("app/api/public/inquire/route.ts"), /venueIsClosed/);
    assert.match(read("app/api/public/forms/submit/route.ts"), /venueIsClosed/);
    assert.match(read("lib/tours/service.ts"), /venueIsClosed/);
  });

  it("stops reminder and digest sends for a closed venue", () => {
    assert.match(read("lib/notifications/engine.ts"), /venueIsClosedWithClient/);
    assert.match(read("lib/notifications/obligation-engine.ts"), /venueIsClosedWithClient/);
    assert.match(read("lib/notifications/hold-reminder-engine.ts"), /venueIsClosedWithClient/);
    assert.match(read("lib/notifications/digest-engine.ts"), /venueIsClosed/);
    assert.match(read("lib/email/send.ts"), /venueIsClosed/);
    assert.match(read("lib/sms/send.ts"), /venueIsClosed/);
    assert.match(read("lib/scheduled-messages/processor.ts"), /venueIsClosedWithClient/);
    assert.match(read("lib/scheduled-messages/processor.ts"), /venueId: msg\.venueId/);
    assert.match(read("lib/conversations/service.ts"), /venueId: venue\.id/);
  });

  it("blocks leftover public lead and tour writes in the database", () => {
    const sql = read("supabase/migrations/20270507010000_closed_venue_public_intake_stop.sql");
    assert.match(sql, /refuse_closed_venue_lead_insert/);
    assert.match(sql, /refuse_closed_venue_tour_insert/);
    assert.match(sql, /venue_is_closed/);
  });

  it("stops leftover couple, guest, and vendor pages except data download", () => {
    assert.match(read("app/(portal)/p/[token]/page.tsx"), /venueClosedForPortalToken/);
    assert.match(read("app/(portal)/p/[token]/page.tsx"), /Export my data|exportHref/);
    assert.match(read("app/questionnaire/[key]/page.tsx"), /venueClosedForQuestionnaireKey/);
    assert.match(read("app/sign/[token]/page.tsx"), /venueClosedForSignToken/);
    assert.match(read("app/offer/[token]/page.tsx"), /venueClosedForOfferToken/);
    assert.match(read("app/order/[token]/page.tsx"), /venueClosedForOrderToken/);
    assert.match(read("app/brochure/[token]/page.tsx"), /venueClosedForBrochureToken/);
    assert.match(read("app/rsvp/[token]/page.tsx"), /venueClosedForRsvpToken/);
    assert.match(read("app/w/[slug]/page.tsx"), /venueClosedForWebsiteSlug/);
    assert.match(read("proxy.ts"), /closedClientApiResponse/);
    assert.match(read("lib/venue/closed-client-surface.ts"), /export/);
    assert.match(read("lib/venue/closed-client-surface.ts"), /isClosedVenueDownloadPath/);
    assert.doesNotMatch(read("app/(portal-print)/portal/invoices/[id]/print/page.tsx"), /venueClosedForPortalToken/);
  });

  it("passes venue id on leftover venue-scoped send paths", () => {
    assert.match(read("lib/saved-reports/schedule-engine.ts"), /venueId: row\.venue_id/);
    assert.match(read("lib/events/questionnaire.ts"), /venueId,/);
    assert.match(read("lib/vendor-invites/service.ts"), /venueId,/);
    assert.match(read("app/api/portal/invite/route.ts"), /venueId: session\.venue_id/);
    assert.match(read("lib/messages/notify.ts"), /venueId,/);
    assert.match(read("lib/contracts/service.ts"), /venueId: venue\.id/);
    assert.match(read("lib/tours/booked-side-effects.ts"), /venueId: opts\.venueId/);
    assert.match(read("lib/automation/engine.ts"), /venueIsClosedWithClient/);
    assert.match(read("lib/message-sequences/process-platform-enrollments.ts"), /venueIsClosedWithClient/);
    assert.match(read("app/api/leads/email-intake/route.ts"), /venueIsClosed/);
    assert.match(read("app/qr/[code]/route.ts"), /venueIsClosed/);
    assert.match(read("app/api/public/inquiry-available-dates/route.ts"), /venueClosedForEmbedKey/);
    assert.match(read("lib/communication/sms-consent-email.ts"), /venueIsClosed/);
  });
});
