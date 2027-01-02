import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { EventOrderDocumentClient } from "@/components/event-orders/event-order-document-client";
import { ClosedPublicIntakeNotice } from "@/components/form/closed-public-intake";
import { getEventOrderDocumentByToken } from "@/lib/event-orders/couple-document";
import { venueClosedForOrderToken } from "@/lib/venue/closed-client-surface";
import { CLOSED_ORDER_BODY, CLOSED_ORDER_TITLE } from "@/lib/venue/closed-public-intake";

type Props = { params: Promise<{ token: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const doc = await getEventOrderDocumentByToken(token);
  if (!doc) return { title: "Event Order" };
  return { title: `${doc.eventName ?? "Your event"} · Event Order` };
}

export default async function EventOrderDocumentPage({ params }: Props) {
  const { token } = await params;
  const doc = await getEventOrderDocumentByToken(token);
  if (!doc) notFound();
  if (await venueClosedForOrderToken(token)) {
    return (
      <ClosedPublicIntakeNotice
        title={CLOSED_ORDER_TITLE}
        body={CLOSED_ORDER_BODY}
      />
    );
  }
  return <EventOrderDocumentClient key={`${doc.revision}-${doc.approved}`} token={token} doc={doc} />;
}
