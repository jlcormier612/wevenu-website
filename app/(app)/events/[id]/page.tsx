import { notFound } from "next/navigation";

import { EventToBookingRedirect } from "@/components/events/event-to-booking-redirect";
import { searchParamsToQueryString, withEventIdSearch } from "@/lib/events/event-booking-redirect";
import { getEventClientId } from "@/lib/events/service";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * The Event workspace moved under its Booking (/clients/[id]) — this route
 * resolves which Booking an old Event link belongs to and forwards there.
 *
 * Query params (e.g. ?conversation= for vendor-thread deep links) are
 * forwarded from the server. #hash (e.g. #documents) cannot travel through
 * HTTP redirects, so we replace in the browser (inline script + client
 * fallback) and append location.hash.
 *
 * NAV-PERF: only load client_id here. Full getEvent (floor plans, vendors,
 * timeline, …) belongs on the Booking workspace, not this redirect hop.
 */
export default async function EventDetailRedirectPage({ params, searchParams }: Props) {
  const { id } = await params;
  const sp = await searchParams;
  const clientId = await getEventClientId(id);
  if (!clientId) notFound();

  const search = withEventIdSearch(searchParamsToQueryString(sp), id);
  const targetBase = `/clients/${clientId}${search}`;
  // Inline script runs before React hydration so /events/{id}#documents
  // never strand on the intermediate route.
  const inline = `location.replace(${JSON.stringify(targetBase)}+location.hash);`;

  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: inline }} />
      <EventToBookingRedirect clientId={clientId} search={search} />
    </>
  );
}
