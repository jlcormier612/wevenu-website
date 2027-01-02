import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { ClientList } from "@/components/clients/client-list";
import { NavListBodyFallback } from "@/components/shell/nav-list-body-fallback";
import { PageHeader } from "@/components/shell/module-placeholder";
import { Button } from "@/components/ui/button";
import {
  THREE_COUPLES_PORTAL_TARGET,
  portalActivationState,
} from "@/lib/activation/portal-open-milestone";
import { getBookedClientPortalActivationRows } from "@/lib/activation/portal-open-milestone-service";
import { getCanonicallyBookedClientIds } from "@/lib/booking-journey/canonical-booked";
import { getClientAttentionSummaries, getClients } from "@/lib/clients/service";
import { getCurrentVenue } from "@/lib/venue/service";
import { venueToday } from "@/lib/venue/timezone";

export const metadata: Metadata = { title: "Clients" };

async function ClientsListIsland() {
  const [clients, attentionByClientId, venue, bookedIds] = await Promise.all([
    getClients(),
    getClientAttentionSummaries(),
    getCurrentVenue(),
    getCanonicallyBookedClientIds(),
  ]);
  const attentionClientIds = new Set(attentionByClientId.keys());
  const today = venueToday(venue?.timezone ?? null);

  const portalRows = venue
    ? await getBookedClientPortalActivationRows(venue.id, bookedIds)
    : new Map();
  let openedCount = 0;
  const portalActivationByClientId: Record<
    string,
    {
      state: ReturnType<typeof portalActivationState>;
      invitationId: string | null;
      invitationStatus: "pending" | "accepted" | "revoked" | null;
      deliveryStatus: string | null;
      providerMessageId: string | null;
    }
  > = {};
  for (const [clientId, row] of portalRows) {
    const state = portalActivationState({
      lastAccessedAt: row.lastAccessedAt,
      invitationStatus: row.invitationStatus,
    });
    if (state === "opened") openedCount += 1;
    portalActivationByClientId[clientId] = {
      state,
      invitationId: row.invitationId,
      invitationStatus: row.invitationStatus,
      deliveryStatus: row.deliveryStatus,
      providerMessageId: row.providerMessageId,
    };
  }

  const bookedOrCancelled = clients.filter(
    (client) => client.status === "cancelled" || bookedIds.has(client.id),
  );

  return (
    <ClientList
      clients={bookedOrCancelled}
      attentionClientIds={attentionClientIds}
      attentionByClientId={Object.fromEntries(attentionByClientId)}
      bookedClientIds={bookedIds}
      today={today}
      portalActivationByClientId={portalActivationByClientId}
      portalActivationProgress={{
        opened: openedCount,
        target: THREE_COUPLES_PORTAL_TARGET,
      }}
    />
  );
}

export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string }>;
}) {
  const params = await searchParams;
  if (params.filter === "contacts") redirect("/leads");
  return (
    <div className="htc-hospitality-page space-y-4 sm:space-y-6" data-testid="clients-streaming-root">
      <div className="htc-hospitality-heading htc-hospitality-intro-accent">
        <PageHeader
          title="Clients"
          description="All Bookings is the active book. People who have not booked stay on Leads. Coming up is event dates from today through the next 30 days. Needs Attention is an active booking with a past-due payment, a past-due required task, or a message that needs a response — the primary reason shows on each row. Cancelled and Past are history."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                render={<Link href="/setup-hub/bring-your-business?stage=clients" />}
              >
                Import Clients
              </Button>
              <Button render={<Link href="/clients/new" />}>+ New Client</Button>
            </div>
          }
        />
      </div>
      <Suspense fallback={<NavListBodyFallback label="Loading client list" />}>
        <ClientsListIsland />
      </Suspense>
    </div>
  );
}
