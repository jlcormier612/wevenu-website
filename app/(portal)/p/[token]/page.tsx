import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ClosedPublicIntakeNotice } from "@/components/form/closed-public-intake";
import { PaymentAccessShell } from "@/components/portal/payment-access-shell";
import { PortalShell } from "@/components/portal/portal-shell";
import { isChoicesPortalView } from "@/lib/client-choices/choices-portal-link";
import { isInventoryPortalView } from "@/lib/event-inventory/inventory-portal-link";
import { isEventOrderPortalView } from "@/lib/event-orders/event-order-portal-link";
import {
  getCouplePortalLegalGateStatus,
  resolveCouplePortalLegalIdentity,
} from "@/lib/legal/service";
import type { CouplePortalLegalGateStatus } from "@/lib/legal/types";
import { isLuvMasterEnabledForVenueId } from "@/lib/luv/settings";
import { resolvePortalContext, resolvePortalTasks, resolvePortalTimeline, resolvePortalVendorTasks } from "@/lib/portal/service";
import { venueClosedForPortalToken } from "@/lib/venue/closed-client-surface";
import { CLOSED_PORTAL_BODY, CLOSED_PORTAL_TITLE } from "@/lib/venue/closed-public-intake";

type Props = {
  params: Promise<{ token: string }>;
  searchParams?: Promise<{ view?: string | string[]; invoice?: string | string[] }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const ctx = await resolvePortalContext(token);
  if (!ctx) return { title: "Wedding Workspace" };
  if (ctx.accessLevel === "financial") {
    return {
      title: { absolute: `Invoice & Payment Plan — ${ctx.venue.name}` },
      description: `Your invoice and payment plan from ${ctx.venue.name}`,
    };
  }
  const coupleName = [ctx.client.firstName, ctx.client.partnerFirstName].filter(Boolean).join(" & ");
  return {
    title: { absolute: `${coupleName} — ${ctx.venue.name}` },
    description: `Your wedding planning workspace at ${ctx.venue.name}`,
  };
}

async function resolvePortalLegalGate(
  token: string,
): Promise<CouplePortalLegalGateStatus> {
  try {
    const identity = await resolveCouplePortalLegalIdentity(token);
    if (!identity) return { needsAcceptance: true, documents: [] };
    return await getCouplePortalLegalGateStatus(identity);
  } catch (error) {
    console.error("[portal] legal gate resolution failed", error);
    return { needsAcceptance: true, documents: [] };
  }
}

export default async function PortalPage({ params, searchParams }: Props) {
  const { token } = await params;
  const query = searchParams ? await searchParams : {};
  const context = await resolvePortalContext(token);
  if (!context) notFound();
  if (await venueClosedForPortalToken(token)) {
    return (
      <ClosedPublicIntakeNotice
        title={CLOSED_PORTAL_TITLE}
        body={CLOSED_PORTAL_BODY}
        venueName={context.venue?.name}
        exportHref={`/api/portal/export?token=${encodeURIComponent(token)}`}
      />
    );
  }

  // Payment access before portal invitation — purpose-built pay experience.
  // Portal layout pins h-svh + overflow-hidden for PortalShell; financial pages
  // need a nested page scroll so the Invoice & Payment Plan schedule is reachable.
  // view=choices / view=inventory are ignored here so invoice links stay on the financial document.
  if (context.accessLevel === "financial") {
    return (
      <div className="h-full overflow-y-auto overscroll-contain">
        <PaymentAccessShell token={token} context={context} />
      </div>
    );
  }

  const choicesView = isChoicesPortalView(query.view);
  const inventoryView = isInventoryPortalView(query.view);
  const eventOrderView = isEventOrderPortalView(query.view);
  const viewParam = Array.isArray(query.view) ? query.view[0] : query.view;
  const invoiceParam = Array.isArray(query.invoice) ? query.invoice[0] : query.invoice;
  const initialSection = invoiceParam
    ? "payments"
    : choicesView
    ? "choices"
    : inventoryView
      ? "inventory"
      : eventOrderView
        ? "event-order"
        : viewParam === "documents"
          ? "documents"
          : viewParam === "questionnaire"
            ? "questionnaire"
            : viewParam === "floor_plans" || viewParam === "floor-plans"
              ? "floor_plans"
              : viewParam === "seating"
                ? "seating"
                : undefined;

  const [tasks, vendorTasks, timeline, legalGate, luvEnabled] = await Promise.all([
    resolvePortalTasks(token),
    resolvePortalVendorTasks(token),
    resolvePortalTimeline(token),
    resolvePortalLegalGate(token),
    context.venue?.id
      ? isLuvMasterEnabledForVenueId(context.venue.id)
      : Promise.resolve(false),
  ]);

  return (
    <PortalShell
      token={token}
      context={context}
      initialSection={initialSection}
      initialTasks={tasks}
      initialVendorTasks={vendorTasks}
      initialTimelineSections={timeline.sections}
      initialTimelineEntries={timeline.entries}
      initialTimelineLastSubmittedAt={timeline.lastSubmittedAt}
      initialTimelineHasUnpublishedChanges={timeline.hasUnpublishedChanges}
      initialLegalGate={legalGate}
      luvEnabled={luvEnabled}
    />
  );
}
