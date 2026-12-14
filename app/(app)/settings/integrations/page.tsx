import type { Metadata } from "next";

import { SetupHubReturnLink } from "@/components/setup-hub/phase-b1/setup-hub-return-link";
import { PageHeader } from "@/components/shell/module-placeholder";
import { SettingsTabs } from "@/components/settings/settings-tabs";
import { StripeConnectSection } from "@/components/settings/stripe-connect-section";
import { QuickBooksConnectSection } from "@/components/settings/quickbooks-connect-section";
import { FacebookConnectSection } from "@/components/settings/facebook-connect-section";
import { GoogleCalendarConnectSection } from "@/components/settings/google-calendar-connect-section";
import { buildFacebookOAuthUrl } from "@/lib/facebook/config";
import { buildGoogleCalendarConnectUrl } from "@/lib/google-calendar/config";
import { buildQuickBooksConnectUrl } from "@/lib/quickbooks/config";
import { buildStripeConnectUrl } from "@/lib/stripe/oauth";
import { getCurrentVenue } from "@/lib/venue/service";
import { getQuickBooksConnection, getRecentQuickBooksSyncLog } from "@/lib/quickbooks/service";
import { getFacebookConnection, getFacebookLeadForms, getRecentFacebookLog } from "@/lib/facebook/service";
import {
  getGoogleCalendarConnection,
  getGoogleCalendarPendingJobCount,
  getRecentGoogleCalendarSyncLog,
} from "@/lib/google-calendar/service";

export const metadata: Metadata = { title: "Financials & Integrations — Settings" };

export default async function FinancialsIntegrationsSettingsPage() {
  const venue = await getCurrentVenue();
  const [
    quickbooksConnection,
    quickbooksSyncLog,
    facebookConnection,
    facebookLeadForms,
    facebookLog,
    googleCalendarConnection,
    googleCalendarSyncLog,
    googleCalendarPendingJobs,
  ] = await Promise.all([
    getQuickBooksConnection(), getRecentQuickBooksSyncLog(),
    getFacebookConnection(), getFacebookLeadForms(), getRecentFacebookLog(),
    getGoogleCalendarConnection(), getRecentGoogleCalendarSyncLog(), getGoogleCalendarPendingJobCount(),
  ]);

  return (
    <div className="htc-hospitality-page space-y-4 sm:space-y-6">
      <SetupHubReturnLink href="/setup-hub/make-htc-yours/booking-process" label="Back to your booking process" />
      <div className="htc-hospitality-heading htc-hospitality-intro-accent">
        <PageHeader
          title="Financials & Integrations"
          description="Payments, accounting, and connected services."
        />
      </div>
      <SettingsTabs />

      {venue && (
        <div id="stripe" className="scroll-mt-20">
          <StripeConnectSection venue={venue} connectUrl={buildStripeConnectUrl(venue.id)} />
        </div>
      )}

      {venue && (
        <div id="quickbooks" className="scroll-mt-20">
          <QuickBooksConnectSection venueId={venue.id} connection={quickbooksConnection} syncLog={quickbooksSyncLog} connectUrl={buildQuickBooksConnectUrl(venue.id)} />
        </div>
      )}

      {venue && (
        <div id="facebook" className="scroll-mt-20">
          <FacebookConnectSection
            venueId={venue.id}
            connection={facebookConnection}
            leadForms={facebookLeadForms}
            recentLog={facebookLog}
            connectUrl={buildFacebookOAuthUrl(venue.id)}
          />
        </div>
      )}

      {venue && (
        <div id="google-calendar" className="scroll-mt-20">
          <GoogleCalendarConnectSection
            connection={googleCalendarConnection}
            syncLog={googleCalendarSyncLog}
            pendingJobs={googleCalendarPendingJobs}
            connectUrl={buildGoogleCalendarConnectUrl(venue.id)}
          />
        </div>
      )}
    </div>
  );
}
