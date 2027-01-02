import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { OfferAcceptClient } from "@/components/booking-journey/offer-accept-client";
import { OfferSelectClient } from "@/components/booking-journey/offer-select-client";
import { ClosedPublicIntakeNotice } from "@/components/form/closed-public-intake";
import { getOfferByToken } from "@/lib/booking-journey/offer";
import { proposalViewFromSelection } from "@/lib/booking-journey/proposal-view";
import { venueClosedForOfferToken } from "@/lib/venue/closed-client-surface";
import { CLOSED_OFFER_BODY, CLOSED_OFFER_TITLE } from "@/lib/venue/closed-public-intake";

type Props = { params: Promise<{ token: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const offer = await getOfferByToken(token);
  if (!offer) return { title: "Offer" };
  if (offer.kind === "proposal") return { title: `${offer.name} · Proposal` };
  return { title: `${offer.name} · Review and accept` };
}

export default async function OfferPage({ params }: Props) {
  const { token } = await params;
  const offer = await getOfferByToken(token);
  if (!offer) notFound();
  if (await venueClosedForOfferToken(token)) {
    return (
      <ClosedPublicIntakeNotice
        title={CLOSED_OFFER_TITLE}
        body={CLOSED_OFFER_BODY}
      />
    );
  }

  if (offer.kind === "proposal" && offer.options && offer.options.length > 0) {
    return <OfferSelectClient token={token} offer={offer} />;
  }

  // Legacy single-package accept flow
  const legacyStatus =
    offer.status === "accepted" || offer.status === "approved"
      ? ("accepted" as const)
      : offer.status === "offered"
        ? ("offered" as const)
        : offer.status === "superseded"
          ? ("superseded" as const)
          : ("draft" as const);
  const legacy = proposalViewFromSelection(
    {
      name: offer.name,
      totalAmount: offer.totalAmount,
      depositAmount: offer.depositAmount,
      includedItems: offer.includedItems,
      status: legacyStatus,
      offerMessage: offer.offerMessage,
    },
    undefined,
    offer.brand,
  );
  return <OfferAcceptClient token={token} offer={{ ...legacy, venueName: offer.venueName }} />;
}
