/**
 * Work Package D5C — the explicit "Share with Client" action. Mirrors
 * lib/contracts/finalize.ts's own orchestration shape exactly: resolves
 * real venue/event/client data, generates the PDF from the exact current,
 * locked ("Finalized") Event Order content, uploads it to private storage,
 * and hands off to lib/event-orders/document-integration.ts for the
 * Document Domain write. Only ever callable on a status='finalized' Event
 * Order — sharing an "Open" or still-being-edited order was explicitly
 * never the intent (Step 17/19 of this phase's own brief).
 */
import { createClient } from "@/integrations/supabase/server";
import { createAdminClient } from "@/integrations/supabase/admin";
import { getCurrentVenue } from "@/lib/venue/service";
import type { Venue } from "@/lib/venue/types";
import * as eventsRepo from "@/lib/events/repository";
import * as clientsRepo from "@/lib/clients/repository";
import * as availabilityRepo from "@/lib/availability/repository";
import type { CanonicalActor } from "@/lib/document-domain/types";
import { shareBlockedWhenNotFinalized } from "@/lib/event-orders/lifecycle-gates";
import { getEventOrder } from "@/lib/event-orders/service";
import * as repo from "@/lib/event-orders/repository";
import * as documentIntegration from "@/lib/event-orders/document-integration";
import { generateEventOrderPdf } from "@/lib/event-orders/pdf";
import { clientDisplayName } from "@/lib/clients/constants";
import type { EventOrderActionResult } from "@/lib/event-orders/types";
import { publicAppOrigin } from "@/lib/env";
import { eventOrderDocumentUrl } from "@/lib/event-orders/event-order-portal-link";

const BUCKET = "event-order-representations";

// Same established service-role pattern as lib/contracts/finalize.ts — the
// bucket's own policy grants `authenticated` only `select`; writing the PDF
// bytes requires bypassing RLS.
const getServiceClient = createAdminClient;

async function uploadEventOrderPdfBytes(
  storagePath: string,
  pdfBytes: Uint8Array,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const serviceClient = getServiceClient();
  const { error: uploadError } = await serviceClient.storage
    .from(BUCKET)
    .upload(storagePath, pdfBytes, { contentType: "application/pdf", upsert: false });

  const verify = async () => {
    const { data, error } = await serviceClient.storage.from(BUCKET).download(storagePath);
    return !error && !!data && data.size >= 50;
  };

  if (!uploadError && await verify()) return { ok: true };

  // Fallback: direct Storage REST. Observed on Sandbox that share could
  // finish (snapshot + activity) while no readable object landed via the
  // JS client alone; raw POST matches the probe that does persist.
  console.error("[event-order] PDF upload via supabase-js did not verify; trying direct Storage POST", {
    storagePath,
    uploadError: uploadError?.message ?? null,
  });
  if (uploadError) {
    await serviceClient.storage.from(BUCKET).remove([storagePath]).catch(() => undefined);
  }

  const baseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!baseUrl || !serviceKey) {
    return { ok: false, message: "Could not store the Event Order PDF. Please try sharing again." };
  }

  // Copy into an ArrayBuffer-backed view so BlobPart / BodyInit accept it
  // under Next's DOM lib (Buffer/Uint8Array generics otherwise fail tsc).
  const bodyBytes = Uint8Array.from(pdfBytes);
  const res = await fetch(`${baseUrl}/storage/v1/object/${BUCKET}/${storagePath}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${serviceKey}`,
      apikey: serviceKey,
      "Content-Type": "application/pdf",
      "x-upsert": "true",
    },
    body: bodyBytes,
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    console.error("[event-order] PDF direct upload failed", { status: res.status, detail: detail.slice(0, 400) });
    return { ok: false, message: "Could not store the Event Order PDF. Please try sharing again." };
  }

  if (!(await verify())) {
    console.error("[event-order] PDF direct upload verify failed", { storagePath });
    return { ok: false, message: "Could not store the Event Order PDF. Please try sharing again." };
  }
  return { ok: true };
}

/** A plain-text snapshot for the Document Domain version's own `content` field — audit/display only. The real structured truth stays on event_order_lines/sections; this is never read back as a source of truth. */
function renderTextSnapshot(eventOrder: Awaited<ReturnType<typeof getEventOrder>>): string {
  if (!eventOrder) return "";
  const lines: string[] = [`Event Order — revision ${eventOrder.revision}`, ""];
  for (const section of eventOrder.sections) {
    lines.push(section.name);
    for (const l of eventOrder.lines.filter((x) => x.sectionId === section.id)) {
      lines.push(`  ${l.description} × ${l.quantity} — ${l.amount}`);
    }
  }
  for (const l of eventOrder.lines.filter((x) => !x.sectionId)) {
    lines.push(`${l.description} × ${l.quantity} — ${l.amount}`);
  }
  lines.push("", `Total: ${eventOrder.total}`);
  return lines.join("\n");
}

type DbClient = Awaited<ReturnType<typeof createClient>>;

/**
 * The one share engine: freeze the couple-visible snapshot, store the PDF +
 * Document version, and (optionally) email the couple their /order/{token}
 * link. Staff Share calls it with the venue session; the couple's Approve on
 * /order/{token} calls it with the token-scoped service client and no email.
 */
export async function shareEventOrderCore(
  supabase: DbClient,
  venue: Venue,
  eventOrderId: string,
  opts: { actor: CanonicalActor; customMessage?: string; emailClient: boolean },
): Promise<EventOrderActionResult & { url?: string }> {
  const eventOrder = await repo.getEventOrderById(supabase, venue.id, eventOrderId);
  if (!eventOrder) return { ok: false, message: "Event Order not found." };
  const shareBlocked = shareBlockedWhenNotFinalized(eventOrder.status);
  if (shareBlocked) return shareBlocked;
  if (!eventOrder.reviewToken) return { ok: false, message: "This Event Order has no couple link yet." };

  const full = await repo.getEventOrderByEvent(supabase, venue.id, eventOrder.eventId);
  if (!full) return { ok: false, message: "Event Order not found." };

  const event = await eventsRepo.getEvent(supabase, venue.id, eventOrder.eventId);
  if (!event) return { ok: false, message: "Event not found." };
  const [client, spaces] = await Promise.all([
    event.clientId ? clientsRepo.getClient(supabase, venue.id, event.clientId) : Promise.resolve(null),
    availabilityRepo.getSpaces(supabase, venue.id),
  ]);
  const spaceName = spaces.find((s) => s.id === event.spaceId)?.name ?? null;
  const clientName = client ? clientDisplayName(client.firstName, client.lastName, client.partnerFirstName, client.partnerLastName) : null;

  const pdfBuffer = await generateEventOrderPdf(full, venue, {
    eventName: event.name, eventDate: event.eventDate, guestCount: event.guestCount, spaceName, clientName,
  });

  const storagePath = `${venue.id}/${eventOrderId}/eo-${Date.now()}.pdf`;
  const serviceClient = getServiceClient();
  // Uint8Array — avoid Node Buffer edge cases in storage-js body handling.
  const pdfBytes = new Uint8Array(pdfBuffer);
  const uploaded = await uploadEventOrderPdfBytes(storagePath, pdfBytes);
  if (!uploaded.ok) return uploaded;

  try {
    await documentIntegration.shareEventOrderDocument(
      supabase, eventOrderId, eventOrder.eventId, `Event Order — ${event.name}`, renderTextSnapshot(full), opts.actor,
      { storagePath, storageUrl: null, byteSize: pdfBytes.byteLength },
    );
  } catch (err) {
    await serviceClient.storage.from(BUCKET).remove([storagePath]);
    throw err;
  }

  const isResend = !!eventOrder.sharedAt;
  // Freeze client-visible content now. Reopen may edit live lines; the couple
  // document continues reading this snapshot until the next share.
  await repo.insertShareSnapshot(
    supabase, venue.id, eventOrderId, full.revision, repo.buildSharePayload(full),
  );
  await repo.setSharedAt(supabase, venue.id, eventOrderId);
  await repo.insertActivity(supabase, venue.id, eventOrderId, "shared", isResend ? "Updated shared copy" : "Shared with client");

  // The secret document link opens only the Event Order — no portal session
  // needed, so it works for clients who were never invited to the portal.
  const documentUrl = eventOrderDocumentUrl(publicAppOrigin(), eventOrder.reviewToken);
  if (opts.emailClient && client?.email) {
    try {
      const { buildMergeData, mergeContent } = await import("@/lib/message-templates/merge");
      const { sendEmail } = await import("@/lib/email/send");
      const mergeData = buildMergeData({ venueName: venue.name ?? "Your venue", clientName: clientName ?? "", coordinatorName: venue.name ?? "", eventDate: event.eventDate, eventName: event.name });
      const defaultText = `We've shared your Event Order for ${event.name}. Please review it when you have a chance.`;
      const bodyText = opts.customMessage?.trim() ? mergeContent(opts.customMessage, mergeData) : defaultText;
      const text = [`Hi ${client.firstName},`, "", bodyText, "", documentUrl, "", venue.name ?? ""].join("\n");
      const { wrapConversationMessageHtml } = await import("@/lib/email/conversation-brand");
      const { emailBrandFromVenue } = await import("@/lib/email/venue-brand");
      const emailResult = await sendEmail({
      category: "event_order",
      priority: "critical",
        to: client.email,
        subject: `${venue.name ?? "Your venue"}: Event Order for ${event.name}`,
        text,
        html: wrapConversationMessageHtml(emailBrandFromVenue(venue), text),
        replyTo: venue.email ?? undefined,
        venueName: venue.name ?? undefined,
        venueId: venue.id,
      });
      try {
        const { recordExternalClientOutbound } = await import("@/lib/conversations/record-external-outbound");
        await recordExternalClientOutbound(supabase, {
          venueId: venue.id,
          channel: "email",
          body: text,
          clientId: event.clientId,
          providerId: emailResult.ok ? emailResult.providerId ?? null : null,
          status: emailResult.ok ? "accepted" : "failed",
          failureReason: emailResult.ok ? null : emailResult.message,
          sourceType: "event_order_shared",
          sourceId: eventOrderId,
        });
      } catch { /* non-blocking history write */ }
    } catch { /* non-blocking — the share itself already succeeded above */ }
  }

  // Same non-blocking, best-effort pattern D5A's Event Inventory finalize
  // uses — a no-op unless a venue has actually configured a Task with
  // this trigger.
  try {
    const { triggerAutoComplete } = await import("@/lib/playbooks/service");
    await triggerAutoComplete(supabase, venue.id, eventOrder.eventId, "event_order_shared");
  } catch { /* non-blocking */ }

  return { ok: true, url: documentUrl };
}

export async function shareEventOrderWithClient(eventOrderId: string, customMessage?: string): Promise<EventOrderActionResult & { url?: string }> {
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue found." };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const eventOrder = await repo.getEventOrderById(supabase, venue.id, eventOrderId);
  if (!eventOrder) return { ok: false, message: "Event Order not found." };
  const shareBlocked = shareBlockedWhenNotFinalized(eventOrder.status);
  if (shareBlocked) return shareBlocked;

  // Couple choices travel inside the Event Order document: make the active
  // packet (or one frozen from this order's template) answerable on the link.
  const { prepareCoupleChoicesForEventOrderShare } = await import("@/lib/client-choices/service");
  const prepared = await prepareCoupleChoicesForEventOrderShare(eventOrder.eventId, eventOrder.templateId);
  if (!prepared.ok) return prepared;

  return shareEventOrderCore(supabase, venue, eventOrderId, {
    actor: { type: "venue", id: user?.id ?? venue.id },
    customMessage,
    emailClient: true,
  });
}

/** A fresh, short-lived signed URL for the durable shared PDF — never regenerated from live editable lines. */
export async function getEventOrderPdfUrl(eventOrderId: string): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue found." };

  const supabase = await createClient();
  const eventOrder = await repo.getEventOrderById(supabase, venue.id, eventOrderId);
  if (!eventOrder) return { ok: false, message: "Event Order not found." };
  if (!eventOrder.sharedAt) return { ok: false, message: "This Event Order hasn't been shared yet." };

  const documentId = await documentIntegration.getEventOrderDocumentId(supabase, eventOrderId);
  if (!documentId) return { ok: false, message: "This Event Order hasn't been shared yet." };

  const service = (await import("@/lib/document-domain/integration/service")).createDocumentService(supabase);
  const representation = await service.getCurrentRepresentation(documentId);
  if (!representation?.storagePath) return { ok: false, message: "This Event Order hasn't been shared yet." };

  const serviceClient = getServiceClient();
  // Fail closed: Download must serve the stored share artifact, never rebuild
  // from the current (possibly reopened/edited) Event Order.
  const { error: missingError } = await serviceClient.storage.from(BUCKET).download(representation.storagePath);
  if (missingError) {
    return { ok: false, message: "The shared Event Order PDF is missing from storage. Re-share to publish a new copy." };
  }

  const { data, error } = await serviceClient.storage.from(BUCKET).createSignedUrl(representation.storagePath, 300);
  if (error || !data) return { ok: false, message: "Could not generate a download link." };
  return { ok: true, url: data.signedUrl };
}
