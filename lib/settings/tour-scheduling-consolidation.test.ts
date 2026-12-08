/**
 * Venue-wide tour configuration lives on Availability & Capacity.
 * Leads & Booking keeps lead-specific scheduling and does not host the form.
 * Booking-page columns and weekly availability keep separate save actions.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

function read(path: string): string {
  return readFileSync(resolve(path), "utf8");
}

describe("tour scheduling consolidation", () => {
  const availability = read("app/(app)/settings/availability/page.tsx");
  const leads = read("app/(app)/settings/leads/page.tsx");
  const composer = read("components/settings/tour-scheduling-settings.tsx");
  const booking = read("components/settings/tour-settings-section.tsx");
  const weekly = read("components/settings/tour-availability-editor.tsx");
  const actions = read("app/(app)/settings/tour-actions.ts");
  const service = read("lib/tours/service.ts");
  const leadTour = read("components/leads/tour-panel.tsx");
  const setupHub = read("components/setup-hub/lead-capture-stage.tsx");

  it("puts booking settings and weekly availability on one availability card", () => {
    assert.match(availability, /id="tour-availability"/);
    assert.match(availability, /<TourSchedulingSettings/);
    assert.doesNotMatch(availability, /ToursOfferedControl/);
    assert.match(composer, /<TourSettingsSection/);
    assert.match(composer, /slotPreview="external"/);
    assert.match(composer, /<TourAvailabilityEditor/);
    assert.match(composer, /<TourSlotPreview/);
    assert.match(booking, /data-testid="online-tour-booking"/);
    assert.match(booking, /data-testid="tour-booking-rules"/);
    assert.match(booking, /data-testid="before-a-tour-is-booked"/);
    assert.match(booking, /Book the tour immediately/);
    assert.match(booking, /Save a card on file first/);
    assert.match(booking, /Collect a tour fee first/);
    assert.match(weekly, /Weekly tour availability/);
    assert.match(weekly, /Blocked dates & exceptions/);
    assert.match(weekly, /data-testid="weekly-tour-availability"/);
    assert.match(weekly, /data-testid="blocked-dates"/);
    assert.match(composer, /data-testid="available-slot-preview"/);
  });

  it("shows the public slot preview only when online tour booking is enabled", () => {
    assert.match(composer, /settings\?\.tourSchedulingEnabled/);
    assert.match(composer, /data-testid="slot-preview-booking-off"/);
    assert.match(composer, /Online tour booking is off/);
    assert.match(composer, /data-testid="slot-preview-settings-unavailable"/);
    assert.match(composer, /public slot preview is unavailable/);
    const previewBlock = composer.slice(composer.indexOf('data-testid="available-slot-preview"'));
    assert.match(previewBlock, /TourSlotPreview/);
    assert.match(previewBlock, /settings\?\.tourSchedulingEnabled \?/);
    assert.match(composer, /<TourAvailabilityEditor/);
  });

  it("removes the venue-wide form from Leads & Booking and keeps the lead link", () => {
    assert.doesNotMatch(leads, /TourSettingsSection/);
    assert.doesNotMatch(leads, /getTourSettings/);
    assert.match(leads, /id="tours"/);
    assert.match(leads, /withPreservedSetupHubReturn/);
    assert.match(leads, /\/settings\/availability#tour-availability/);
    assert.match(leads, /Website Inquiry Form/);
    assert.match(leads, /CommercialBookingPrefsSection/);
    assert.match(leadTour, /Personalized scheduling link/);
    assert.doesNotMatch(setupHub, /TourSettingsSection/);
    assert.match(setupHub, /\/settings\/availability#tour-availability/);
    assert.match(setupHub, /Open Availability &amp; Capacity|Open Availability & Capacity/);
  });

  it("keeps Setup Hub Lead Capture as guidance with a return link, not a second editor", () => {
    const leadCapturePage = read("app/(app)/setup-hub/lead-capture/page.tsx");
    assert.match(setupHub, /Tour requests/);
    assert.match(setupHub, /withSetupHubReturn/);
    assert.match(setupHub, /returnPath: "\/setup-hub\/lead-capture"/);
    assert.doesNotMatch(setupHub, /TourAvailabilityEditor/);
    assert.doesNotMatch(leadCapturePage, /getTourAvailability/);
    assert.doesNotMatch(leadCapturePage, /tourWindows|tourExceptions/);
    assert.match(leadCapturePage, /getTourSettings/);
  });

  it("keeps separate persistence and does not write the booking link", () => {
    assert.match(actions, /export async function updateTourSettingsAction/);
    assert.match(actions, /export async function replaceTourAvailabilityWindowsAction/);
    assert.match(actions, /export async function addTourAvailabilityExceptionAction/);
    assert.match(actions, /export async function removeTourAvailabilityExceptionAction/);
    assert.match(actions, /getCoordinatorTourSlots/);
    assert.match(booking, /updateTourSettingsAction\(s\)/);
    assert.match(weekly, /replaceTourAvailabilityWindowsAction/);
    assert.doesNotMatch(service, /dbPatch\.tour_embed_key/);
    assert.match(service, /Omit<TourSettings, "tourEmbedKey">/);
    const updateFn = service.slice(
      service.indexOf("export async function updateTourSettings"),
      service.indexOf("export async function getTourAvailability"),
    );
    assert.doesNotMatch(updateFn, /tour_embed_key/);
  });

  it("points former tour-settings links at Availability & Capacity", () => {
    const tours = read("app/(app)/tours/page.tsx");
    const communications = read("app/(app)/setup-hub/make-htc-yours/communications/page.tsx");
    assert.match(tours, /\/settings\/availability#tour-availability/);
    assert.doesNotMatch(tours, /\/settings\/leads#tours/);
    assert.match(communications, /\/settings\/availability#tour-availability/);
    assert.doesNotMatch(communications, /\/settings\/leads#tours/);
  });
});
