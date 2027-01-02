import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { notFound } from "next/navigation";

import { BrochurePreviewView } from "@/components/brochures/brochure-preview-view";
import { ClosedPublicIntakeNotice } from "@/components/form/closed-public-intake";
import { getBrochureRenderDataByToken } from "@/lib/brochures/service";
import { venueClosedForBrochureToken } from "@/lib/venue/closed-client-surface";
import { CLOSED_BROCHURE_BODY, CLOSED_BROCHURE_TITLE } from "@/lib/venue/closed-public-intake";

type Props = { params: Promise<{ token: string }> };

export const metadata: Metadata = { title: { absolute: "Brochure" } };

export default async function BrochurePage({ params }: Props) {
  const { token } = await params;
  const data = await getBrochureRenderDataByToken(token);
  if (!data) notFound();
  if (await venueClosedForBrochureToken(token)) {
    return (
      <ClosedPublicIntakeNotice
        title={CLOSED_BROCHURE_TITLE}
        body={CLOSED_BROCHURE_BODY}
        venueName={data.venue.name}
      />
    );
  }

  const brandColor = data.venue.primaryColor || "#5D6F5D";
  const brandStyle: CSSProperties = { ["--brand" as string]: brandColor };

  return (
    <div className="min-h-screen bg-white py-10" style={brandStyle}>
      <div className="mx-auto max-w-3xl px-4 sm:px-6">
        <BrochurePreviewView data={data} />
      </div>
    </div>
  );
}
