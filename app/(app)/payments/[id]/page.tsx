import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PaymentScheduleDetail } from "@/components/payments/payment-schedule-detail";
import { createClient } from "@/integrations/supabase/server";
import { listInvoiceActivity } from "@/lib/invoices/activity-history-load";
import { invoicePercentTaxRate } from "@/lib/invoices/percent-tax-rate";
import { getInvoice } from "@/lib/invoices/service";
import { getScheduleAutopay } from "@/lib/payments/autopay-service";
import { getPaymentSchedule } from "@/lib/payments/service";
import { isQuickBooksConnected, visibleQuickBooksSyncStatus } from "@/lib/quickbooks/display-status";
import { getCurrentUserRole, getCurrentVenue } from "@/lib/venue/service";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const schedule = await getPaymentSchedule(id);
  return { title: schedule?.title ?? "Payment Schedule" };
}

export default async function PaymentScheduleDetailPage({ params }: Props) {
  const { id } = await params;
  const [schedule, currentUserRole, venue] = await Promise.all([
    getPaymentSchedule(id),
    getCurrentUserRole(),
    getCurrentVenue(),
  ]);
  if (!schedule) notFound();
  const invoice = schedule.invoiceId ? await getInvoice(schedule.invoiceId) : null;
  const activity = invoice ? await listInvoiceActivity(invoice.id) : [];
  const autopay = venue ? await getScheduleAutopay(venue.id, schedule.id) : null;
  const quickBooksConnected = venue ? await isQuickBooksConnected(await createClient(), venue.id) : false;
  const scheduleView = {
    ...schedule,
    lineItems: schedule.lineItems.map((item) => ({
      ...item,
      quickbooksSyncStatus: visibleQuickBooksSyncStatus(item.quickbooksSyncStatus, quickBooksConnected),
    })),
  };
  return (
    <PaymentScheduleDetail
      schedule={scheduleView}
      invoice={invoice}
      activity={activity}
      currentUserRole={currentUserRole}
      acceptedPaymentMethods={venue?.commercialBookingPrefs?.acceptedPaymentMethods ?? null}
      venueTimezone={venue?.timezone ?? null}
      taxRatePercent={invoicePercentTaxRate(invoice)}
      paymentFees={venue?.commercialBookingPrefs?.paymentFees ?? null}
      autopay={autopay}
      autopayOffered={venue?.commercialBookingPrefs?.autopay?.enabled === true}
    />
  );
}
