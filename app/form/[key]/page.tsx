/**
 * Public inquiry form — /form/{embedKey}
 */

import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ClosedPublicIntakeNotice } from "@/components/form/closed-public-intake";
import { InquiryForm } from "@/components/form/inquiry-form";
import { getPublicInquiryFormConfig } from "@/lib/inquiry-form/service";
import type { InquiryMode } from "@/lib/inquiry-form/types";
import {
  CLOSED_INQUIRY_FORM_BODY,
  CLOSED_INQUIRY_FORM_TITLE,
} from "@/lib/venue/closed-public-intake";
import { venueIsClosed } from "@/lib/venue/closed-venue";

type Props = {
  params: Promise<{ key: string }>;
  searchParams: Promise<{ mode?: string; date?: string }>;
};

function resolveModeParam(mode: string | undefined): InquiryMode | null {
  if (mode === "tour") return "schedule_tour";
  if (mode === "info" || mode === "information") return "request_information";
  return null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { key } = await params;
  const config = await getPublicInquiryFormConfig(key);
  return {
    title: { absolute: config ? `Inquire — ${config.venue.name}` : "Venue Inquiry" },
    description: config ? `Submit an inquiry to ${config.venue.name}` : "Submit an inquiry",
  };
}

export default async function PublicFormPage({ params, searchParams }: Props) {
  const { key } = await params;
  const { mode, date } = await searchParams;
  const config = await getPublicInquiryFormConfig(key);
  if (!config) notFound();
  if (await venueIsClosed(config.venue.id)) {
    return (
      <ClosedPublicIntakeNotice
        title={CLOSED_INQUIRY_FORM_TITLE}
        body={CLOSED_INQUIRY_FORM_BODY}
        venueName={config.venue.name}
      />
    );
  }
  const initialEventDate = /^\d{4}-\d{2}-\d{2}$/.test(date ?? "") ? date : undefined;

  return (
    <InquiryForm
      embedKey={key}
      config={config}
      initialMode={resolveModeParam(mode)}
      initialEventDate={initialEventDate}
    />
  );
}
