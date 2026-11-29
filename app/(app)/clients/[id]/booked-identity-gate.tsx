import { redirect } from "next/navigation";
import { Suspense } from "react";

import { BookedWorkspaceDetail } from "@/app/(app)/clients/[id]/booked-workspace-detail";
import { BookingClientNameFallback } from "@/components/clients/booking-client-name-fallback";
import { DeleteClientRecordButton } from "@/components/clients/delete-client-record-button";
import { bookingCelebrationPending } from "@/lib/booking-journey/booking-celebration";
import { clientDisplayName } from "@/lib/clients/constants";
import type { ClientWithDetails } from "@/lib/clients/types";
import { getEvent, listEventsForClient } from "@/lib/events/service";
import {
  bookingFbExtra,
  bookingFbTime,
} from "@/lib/shell/booking-first-byte-timing";

type Props = {
  client: ClientWithDetails;
  eventId: string;
  clientEvents: Awaited<ReturnType<typeof listEventsForClient>>;
  setupPayments?: string;
};

/**
 * After client + events are known: celebration redirect, then Wave 7A deferred
 * workspace. getEvent starts here so it overlaps celebration and continues
 * overlapping the deferred detail Promise.all (Nov 19 parallelism), instead of
 * finishing before catalogs/ensure* begin.
 *
 * Celebration still runs before workspace reads (redirect unchanged).
 */
export async function BookedIdentityGate({
  client,
  eventId,
  clientEvents,
  setupPayments,
}: Props) {
  // Start getEvent before awaiting celebration so the two overlap; the same
  // promise is awaited inside BookedWorkspaceDetail's batch.
  const eventPromise = getEvent(eventId);
  const celebrationPending = await bookingFbTime("identity_celebration", () =>
    bookingCelebrationPending(eventId),
  );

  if (celebrationPending) {
    redirect(`/clients/${client.id}/booked?eventId=${eventId}`);
  }

  bookingFbExtra("path", "booked");
  bookingFbExtra("deferred_boundary", "booked_workspace_detail");

  const workspaceName = clientDisplayName(
    client.firstName,
    client.lastName,
    client.partnerFirstName,
    client.partnerLastName,
  );

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <DeleteClientRecordButton clientId={client.id} fallbackName={workspaceName} />
      </div>
      <Suspense
        fallback={
          <BookingClientNameFallback
            client={client}
            eventId={eventId}
            clientEvents={clientEvents}
          />
        }
      >
        <BookedWorkspaceDetail
          client={client}
          eventId={eventId}
          eventPromise={eventPromise}
          clientEvents={clientEvents}
          setupPayments={setupPayments}
        />
      </Suspense>
    </div>
  );
}
