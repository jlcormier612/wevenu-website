"use client";

import * as React from "react";

import { TourAvailabilityEditor } from "@/components/settings/tour-availability-editor";
import { TourSettingsSection, TourSlotPreview } from "@/components/settings/tour-settings-section";
import type {
  TourAvailabilityException,
  TourAvailabilityWindow,
  TourSettings,
} from "@/lib/tours/types";

/**
 * Visual home for venue-wide tour configuration.
 * Booking-page fields and weekly hours keep their existing save actions.
 * The slot preview reads saved settings through getTourSlotPreviewAction
 * only when online tour booking is enabled.
 */
export function TourSchedulingSettings({
  settings,
  windows,
  exceptions,
  loadError,
}: {
  settings: TourSettings | null;
  windows: TourAvailabilityWindow[];
  exceptions: TourAvailabilityException[];
  loadError: string | null;
}) {
  const [savedRevision, setSavedRevision] = React.useState(0);
  const refreshPreview = React.useCallback(() => {
    setSavedRevision((n) => n + 1);
  }, []);

  return (
    <div className="space-y-8">
      {settings ? (
        <TourSettingsSection
          initialSettings={settings}
          slotPreview="external"
          onSaved={refreshPreview}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          Tour booking settings could not be loaded. Weekly hours are still below.
        </p>
      )}

      <TourAvailabilityEditor
        initialWindows={windows}
        initialExceptions={exceptions}
        loadError={loadError}
        onAvailabilityChanged={refreshPreview}
      />

      <div
        className="space-y-2 rounded-xl border border-border bg-muted/20 p-4"
        data-testid="available-slot-preview"
      >
        <h3 className="text-sm font-semibold text-heading">Available slot preview</h3>
        {settings?.tourSchedulingEnabled ? (
          <>
            <p className="text-xs text-muted-foreground">
              These times come from the saved booking rules, weekly hours, and blocked dates.
              A change shows up here after that section is saved. This list is not a separate schedule.
            </p>
            <TourSlotPreview refreshKey={savedRevision} />
          </>
        ) : settings ? (
          <p className="text-sm text-muted-foreground" data-testid="slot-preview-booking-off">
            Online tour booking is off. Turn it on above to show clients available slots.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground" data-testid="slot-preview-settings-unavailable">
            Tour booking settings could not be loaded, so a public slot preview is unavailable.
          </p>
        )}
      </div>
    </div>
  );
}
