import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  Building2,
  CalendarClock,
  CreditCard,
  HeartHandshake,
  Inbox,
  MessageCircle,
  UsersRound,
} from "lucide-react";

import { NavListBodyFallback } from "@/components/shell/nav-list-body-fallback";
import { PageHeader } from "@/components/shell/module-placeholder";
import { getCurrentVenue } from "@/lib/venue/service";
import { getQuickBooksConnection } from "@/lib/quickbooks/service";
import { getTourAvailability } from "@/lib/tours/service";
import { listLegalAcceptancesForCurrentUser } from "@/lib/legal/service";
import { isReferralProgramReady } from "@shared/pricing";

export const metadata: Metadata = { title: "Settings" };

type SettingsCategory = {
  href: string;
  title: string;
  description: string;
  icon: React.ElementType;
  summary?: string;
};

async function SettingsBodyIsland() {
  const [venue, quickbooksConnection, tourAvailability, legalHistory] = await Promise.all([
    getCurrentVenue(),
    getQuickBooksConnection(),
    getTourAvailability(),
    listLegalAcceptancesForCurrentUser(),
  ]);

  const blockedDateCount = tourAvailability.ok ? tourAvailability.exceptions.length : null;
  const paymentsSummary = !venue?.stripeAccountId
    ? "Payments not connected"
    : venue.stripeChargesEnabled
      ? "Payments connected"
      : "Payments setup incomplete";
  const quickbooksConnected = quickbooksConnection?.status === "connected";

  const categories: SettingsCategory[] = [
    {
      href: "/settings/business",
      title: "Business & Brand",
      icon: Building2,
      description: "Your venue information, appearance, and public-facing details.",
    },
    {
      href: "/settings/leads",
      title: "Leads & Booking",
      icon: Inbox,
      description: "Inquiry forms, lead sources, and tour booking.",
    },
    {
      href: "/settings/availability",
      title: "Availability & Capacity",
      icon: CalendarClock,
      description: "Tour hours, blocked dates, spaces, and operating limits.",
      summary:
        blockedDateCount == null
          ? undefined
          : `${blockedDateCount} blocked date${blockedDateCount === 1 ? "" : "s"}`,
    },
    {
      href: "/settings/communications",
      title: "Communications & Automation",
      icon: MessageCircle,
      description: "Notifications, follow-ups, and Luv.",
    },
    {
      href: "/settings/integrations",
      title: "Financials & Integrations",
      icon: CreditCard,
      description: "Payments, accounting, and connected services.",
      summary: `${paymentsSummary} · ${quickbooksConnected ? "QuickBooks connected" : "QuickBooks not connected"}`,
    },
    {
      href: "/settings/team",
      title: "Team & Data",
      icon: UsersRound,
      description: "Manage your team, permissions, imports, and venue data.",
    },
    ...(isReferralProgramReady()
      ? [
          {
            href: "/settings/referrals",
            title: "Refer a Venue",
            icon: HeartHandshake,
            description:
              "Share the Luv and earn a free month when a venue you refer becomes a paying customer.",
          } satisfies SettingsCategory,
        ]
      : []),
    {
      href: "/settings/billing",
      title: "Subscription & Billing",
      icon: CreditCard,
      description: "Hello to Cheers plan, payment method, and cancellation.",
    },
  ];

  const mostRecentAcceptance =
    legalHistory.length > 0
      ? legalHistory.reduce((latest, item) =>
          item.acceptedAt > latest.acceptedAt ? item : latest,
        )
      : null;

  return (
    <>
      <div
        className="htc-settings-directory grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        data-htc-phase9="settings-directory"
      >
        {categories.map((cat) => (
          <Link
            key={cat.href}
            href={cat.href}
            className="htc-settings-directory-card htc-record-card-link flex flex-col gap-3 rounded-sm border border-border p-5 transition-colors"
          >
            <div className="htc-settings-directory-icon flex size-9 items-center justify-center rounded-sm text-primary">
              <cat.icon className="h-4.5 w-4.5" />
            </div>
            <div>
              <p className="htc-record-link text-sm font-medium">{cat.title}</p>
              <p className="mt-1 text-xs text-muted-foreground">{cat.description}</p>
              {cat.summary && (
                <p className="mt-2 text-[11px] text-muted-foreground/80">{cat.summary}</p>
              )}
            </div>
          </Link>
        ))}
      </div>

      <p className="text-xs text-muted-foreground">
        Account &amp; legal
        {mostRecentAcceptance && (
          <>
            {" "}
            · Terms accepted{" "}
            {new Date(mostRecentAcceptance.acceptedAt).toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
            })}
          </>
        )}
        {" · "}
        <Link href="/legal/privacy_policy" className="hover:underline">
          Privacy
        </Link>
        {" · "}
        <Link href="/legal/cookie_policy" className="hover:underline">
          Cookies
        </Link>
      </p>
    </>
  );
}

/**
 * Settings home — the navigation layer. Each category below is a real,
 * independently-routed settings area (app/(app)/settings/<slug>), not an
 * accordion on this page.
 */
export default function SettingsPage() {
  return (
    <div className="htc-hospitality-page space-y-4 sm:space-y-6" data-testid="settings-streaming-root">
      <div className="htc-hospitality-heading htc-hospitality-intro-accent">
        <PageHeader
          title="Settings"
          description="Make Hello to Cheers work the way your venue works."
        />
      </div>
      <Suspense fallback={<NavListBodyFallback label="Loading settings" />}>
        <SettingsBodyIsland />
      </Suspense>
    </div>
  );
}
