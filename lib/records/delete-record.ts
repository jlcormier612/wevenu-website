/**
 * Venue record deletion — distinct from Lost.
 *
 * Lost = a real opportunity we did not win (stays in conversion).
 * Delete = this record should not exist (removed from counts and conversion).
 *
 * Global active-visibility rule: after a successful hard delete, the entity
 * must not surface in active business surfaces. Surviving SET NULL / historical
 * rows must not present the deleted entity as current. See deletion-contract.ts.
 */
import { createClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import {
  formatClientDeleteFailureMessage,
  formatLeadDeleteBlockedMessage,
  formatLeadDeleteFailureMessage,
} from "@/lib/records/deletion-contract";
import { getCurrentVenue } from "@/lib/venue/service";

export type DeleteImpact = {
  removesLead: boolean;
  removesClient: boolean;
  removesBookingHistory: boolean;
  leadCountDelta: number;
  bookingHistoryRemoved: boolean;
  conversionAffected: boolean;
  clientWorkspaceKept: boolean;
  financialsKept: boolean;
};

export type DeletePreview =
  | { ok: true; displayName: string; impact: DeleteImpact; confirmation: string[] }
  | { ok: false; message: string };

export type DeleteResult = { ok: true } | { ok: false; message: string };

type Db = Awaited<ReturnType<typeof createClient>>;

async function withVenue<T>(
  fn: (supabase: Db, venueId: string) => Promise<T>,
): Promise<T | { ok: false; message: string }> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue found." };
  const supabase = await createClient();
  return fn(supabase, venue.id);
}

async function clientHasFinancialHistory(
  supabase: Db,
  venueId: string,
  clientId: string,
): Promise<boolean> {
  const [{ data: contracts }, { data: payments }] = await Promise.all([
    supabase
      .from("contracts")
      .select("id")
      .eq("venue_id", venueId)
      .eq("client_id", clientId)
      .eq("status", "signed")
      .limit(1),
    supabase
      .from("payment_line_items")
      .select("id, payment_schedules!inner(client_id)")
      .eq("venue_id", venueId)
      .eq("payment_schedules.client_id", clientId)
      .in("status", ["paid", "partially_refunded", "refunded"])
      .limit(1),
  ]);
  return (contracts?.length ?? 0) > 0 || (payments?.length ?? 0) > 0;
}

async function removeRelationshipConversations(
  supabase: Db,
  venueId: string,
  opts: { relationshipId?: string | null; leadId?: string | null; clientId?: string | null },
): Promise<DeleteResult> {
  const ids = new Set<string>();
  if (opts.relationshipId) {
    const { data, error } = await supabase
      .from("conversations")
      .select("id")
      .eq("venue_id", venueId)
      .eq("relationship_id", opts.relationshipId);
    if (error) return { ok: false, message: "This record could not be deleted. Nothing was removed." };
    for (const row of (data ?? []) as { id: string }[]) ids.add(row.id);
  }
  if (opts.leadId) {
    const { data, error } = await supabase
      .from("conversations")
      .select("id")
      .eq("venue_id", venueId)
      .eq("inbox_owner_lead_id", opts.leadId);
    if (error) return { ok: false, message: "This record could not be deleted. Nothing was removed." };
    for (const row of (data ?? []) as { id: string }[]) ids.add(row.id);
  }
  if (opts.clientId) {
    const { data, error } = await supabase
      .from("conversations")
      .select("id")
      .eq("venue_id", venueId)
      .eq("inbox_owner_client_id", opts.clientId);
    if (error) return { ok: false, message: "This record could not be deleted. Nothing was removed." };
    for (const row of (data ?? []) as { id: string }[]) ids.add(row.id);
  }
  if (ids.size === 0) return { ok: true };
  const { error } = await supabase
    .from("conversations")
    .delete()
    .eq("venue_id", venueId)
    .in("id", [...ids]);
  if (error) return { ok: false, message: "This record could not be deleted. Nothing was removed." };
  return { ok: true };
}

async function removeDeletableClientWorkspace(
  supabase: Db,
  venueId: string,
  clientId: string,
  leadId: string | null,
): Promise<DeleteResult> {
  if (await clientHasFinancialHistory(supabase, venueId, clientId)) {
    return {
      ok: false,
      message: "This booking has a signed contract or collected payments, so it cannot be deleted. If the event is not happening, cancel the event. The contract and payments stay.",
    };
  }

  if (leadId) {
    const { data: client } = await supabase
      .from("clients")
      .select("relationship_id")
      .eq("id", clientId)
      .eq("venue_id", venueId)
      .maybeSingle<{ relationship_id: string | null }>();
    if (client?.relationship_id) {
      const { setVenueCoupleInboxOwner } = await import("@/lib/conversations/inbox-ownership-write");
      await setVenueCoupleInboxOwner(supabase, {
        venueId,
        relationshipId: client.relationship_id,
        ownerKind: "lead",
        leadId,
      });
    }
  }

  const { error: contractError } = await supabase
    .from("contracts")
    .delete()
    .eq("venue_id", venueId)
    .eq("client_id", clientId)
    .neq("status", "signed");
  if (contractError) return { ok: false, message: formatClientDeleteFailureMessage(contractError) };

  const { error: selectionError } = await supabase
    .from("commercial_selections")
    .delete()
    .eq("venue_id", venueId)
    .eq("client_id", clientId);
  if (selectionError) return { ok: false, message: formatClientDeleteFailureMessage(selectionError) };

  const { data: events } = await supabase
    .from("events")
    .select("id")
    .eq("venue_id", venueId)
    .eq("client_id", clientId);
  for (const event of (events ?? []) as { id: string }[]) {
    const { error: eventError } = await supabase
      .from("events")
      .delete()
      .eq("id", event.id)
      .eq("venue_id", venueId);
    if (eventError) {
      return {
        ok: false,
        message: "This record has related planning history that could not be removed automatically. The record was not deleted.",
      };
    }
  }

  const { error: clientError } = await supabase
    .from("clients")
    .delete()
    .eq("id", clientId)
    .eq("venue_id", venueId);
  if (clientError) return { ok: false, message: formatClientDeleteFailureMessage(clientError) };
  return { ok: true };
}

async function removeLifecycleEventsFor(
  supabase: Db,
  venueId: string,
  opts: { leadId?: string | null; clientId?: string | null },
): Promise<boolean> {
  let removed = false;
  if (opts.leadId) {
    const { error, count } = await supabase
      .from("lifecycle_booking_events")
      .delete({ count: "exact" })
      .eq("venue_id", venueId)
      .eq("lead_id", opts.leadId);
    if (error) throw error;
    if ((count ?? 0) > 0) removed = true;
  }
  if (opts.clientId) {
    const { error, count } = await supabase
      .from("lifecycle_booking_events")
      .delete({ count: "exact" })
      .eq("venue_id", venueId)
      .eq("client_id", opts.clientId);
    if (error) throw error;
    if ((count ?? 0) > 0) removed = true;
  }
  return removed;
}

function confirmationLines(name: string, impact: DeleteImpact): string[] {
  const lines = [
    `This permanently removes ${name} from your records.`,
  ];
  if (impact.removesLead) {
    lines.push("Lead count will decrease by 1.");
    lines.push("This record will no longer affect conversion rates.");
  }
  if (impact.removesBookingHistory) {
    lines.push("Any Booking history for this record will be removed from reporting.");
  }
  if (impact.clientWorkspaceKept) {
    lines.push("The client workspace and any contracts or payments stay in place.");
  }
  if (impact.removesClient) {
    lines.push("The booking workspace and any unsigned contracts, selections, and events for this person will also be deleted.");
  }
  if (impact.financialsKept) {
    lines.push("Signed contracts and collected payments are kept and are not deleted.");
  }
  lines.push("This is not the same as Lost. Use Lost when a real inquiry did not book.");
  return lines;
}

export async function previewDeleteLead(leadId: string): Promise<DeletePreview> {
  const result = await withVenue(async (supabase, venueId) => {
    const { data: lead } = await supabase
      .from("leads")
      .select("id, first_name, last_name")
      .eq("id", leadId)
      .eq("venue_id", venueId)
      .maybeSingle<{ id: string; first_name: string; last_name: string }>();
    if (!lead) return { ok: false, message: "Lead not found." } as const;
    const displayName = `${lead.first_name} ${lead.last_name}`.trim() || "this lead";

    const { data: client } = await supabase
      .from("clients")
      .select("id")
      .eq("lead_id", leadId)
      .eq("venue_id", venueId)
      .maybeSingle<{ id: string }>();

    const { data: booking } = await supabase
      .from("lifecycle_booking_events")
      .select("id")
      .eq("venue_id", venueId)
      .eq("lead_id", leadId)
      .eq("event_kind", "first_booked")
      .maybeSingle<{ id: string }>();

    const hasFinancials = client
      ? await clientHasFinancialHistory(supabase, venueId, client.id)
      : false;
    if (hasFinancials) {
      return {
        ok: false,
        message:
          "This booking has a signed contract or collected payments, so it cannot be deleted. If the event is not happening, cancel the event. The contract and payments stay.",
      } as const;
    }

    const impact: DeleteImpact = {
      removesLead: true,
      removesClient: !!client,
      removesBookingHistory: !!booking,
      leadCountDelta: -1,
      bookingHistoryRemoved: !!booking,
      conversionAffected: true,
      clientWorkspaceKept: false,
      financialsKept: false,
    };
    return {
      ok: true as const,
      displayName,
      impact,
      confirmation: confirmationLines(displayName, impact),
    };
  });
  return result as DeletePreview;
}

/**
 * Destructive lead delete. Caller must have already previewed.
 * Booking history is removed and cannot be resurrected from client stamps.
 * Client workspace / contracts / payments are not deleted.
 *
 * Active-visibility side effects (successful delete only):
 * - Cancel occupying scheduled/confirmed tours so capacity is released and
 *   confirm links cannot succeed on an orphaned row after lead_id SET NULL.
 * - Soft-archive tours for this lead so SET NULL contact_name cannot keep them
 *   in active Tours lists.
 * - Clear lead-scoped Luv drafts so stale intelligence cannot resurface.
 */
export async function applyLeadRecordDeletion(
  supabase: Db,
  venueId: string,
  leadId: string,
): Promise<DeleteResult> {
  const { count: protectionCount, error: protectionError } = await supabase
    .from("tour_protection_requests")
    .select("id", { count: "exact", head: true })
    .eq("venue_id", venueId)
    .eq("lead_id", leadId);
  if (protectionError) {
    return { ok: false, message: formatLeadDeleteFailureMessage(protectionError) };
  }
  if ((protectionCount ?? 0) > 0) {
    return {
      ok: false,
      message: formatLeadDeleteBlockedMessage({
        kind: "tour_protection",
        count: protectionCount ?? 0,
      }),
    };
  }

  const { data: leadRow } = await supabase
    .from("leads")
    .select("relationship_id")
    .eq("id", leadId)
    .eq("venue_id", venueId)
    .maybeSingle<{ relationship_id: string | null }>();

  const { data: client } = await supabase
    .from("clients")
    .select("id")
    .eq("lead_id", leadId)
    .eq("venue_id", venueId)
    .maybeSingle<{ id: string }>();

  const conversations = await removeRelationshipConversations(supabase, venueId, {
    relationshipId: leadRow?.relationship_id ?? null,
    leadId,
    clientId: client?.id ?? null,
  });
  if (!conversations.ok) return conversations;

  await removeLifecycleEventsFor(supabase, venueId, { leadId });

  // Occupying tours must leave capacity before lead_id SET NULL. Soft-archive
  // alone keeps status scheduled/confirmed, so availability stays blocked and
  // confirm_token can still "succeed" on an orphaned row. Cancel first (no
  // customer email — this is hard-delete reconciliation, not a venue cancel
  // action), then archive for list hygiene. Idempotent if already cancelled.
  const { data: occupyingTours, error: occupyingError } = await supabase
    .from("tour_appointments")
    .select("id")
    .eq("venue_id", venueId)
    .eq("lead_id", leadId)
    .in("status", ["scheduled", "confirmed"]);
  if (occupyingError) {
    return { ok: false, message: formatLeadDeleteFailureMessage(occupyingError) };
  }
  const occupyingIds = ((occupyingTours ?? []) as { id: string }[]).map((t) => t.id);
  if (occupyingIds.length > 0) {
    const { error: cancelError } = await supabase
      .from("tour_appointments")
      .update({ status: "cancelled" })
      .eq("venue_id", venueId)
      .in("id", occupyingIds)
      .in("status", ["scheduled", "confirmed"]);
    if (cancelError) {
      return { ok: false, message: formatLeadDeleteFailureMessage(cancelError) };
    }
    await supabase
      .from("task_reminders")
      .update({ status: "cancelled" })
      .in("tour_appointment_id", occupyingIds)
      .eq("status", "pending");
  }

  // Soft-archive before SET NULL so active Tours do not keep presenting this person.
  const { error: archiveError } = await supabase
    .from("tour_appointments")
    .update({ is_archived: true })
    .eq("venue_id", venueId)
    .eq("lead_id", leadId)
    .eq("is_archived", false);
  if (archiveError) {
    return { ok: false, message: formatLeadDeleteFailureMessage(archiveError) };
  }

  // Lead-scoped Luv drafts must not remain as active intelligence.
  await supabase
    .from("luv_drafts")
    .delete()
    .eq("venue_id", venueId)
    .eq("entity_type", "lead")
    .eq("entity_id", leadId);

  if (client) {
    const workspace = await removeDeletableClientWorkspace(supabase, venueId, client.id, leadId);
    if (!workspace.ok) return workspace;
  }

  const { error, count } = await supabase
    .from("leads")
    .delete({ count: "exact" })
    .eq("id", leadId)
    .eq("venue_id", venueId);
  if (error) return { ok: false, message: formatLeadDeleteFailureMessage(error) };
  if ((count ?? 0) === 0) {
    return { ok: false, message: "Lead not found. Nothing was deleted." };
  }
  return { ok: true };
}

export async function deleteLeadRecord(leadId: string): Promise<DeleteResult> {
  const preview = await previewDeleteLead(leadId);
  if (!preview.ok) return preview;
  const result = await withVenue(async (supabase, venueId) => {
    return applyLeadRecordDeletion(supabase, venueId, leadId);
  });
  return result as DeleteResult;
}

export async function previewDeleteClient(clientId: string): Promise<DeletePreview> {
  const result = await withVenue(async (supabase, venueId) => {
    const { data: client } = await supabase
      .from("clients")
      .select("id, first_name, last_name, lead_id")
      .eq("id", clientId)
      .eq("venue_id", venueId)
      .maybeSingle<{ id: string; first_name: string; last_name: string; lead_id: string | null }>();
    if (!client) return { ok: false, message: "Client not found." } as const;
    const displayName = `${client.first_name} ${client.last_name}`.trim() || "this client";

    const hasFinancials = await clientHasFinancialHistory(supabase, venueId, clientId);
    if (hasFinancials) {
      return {
        ok: false,
        message:
          "This booking has a signed contract or collected payments, so it cannot be deleted. If the event is not happening, cancel the event. The contract and payments stay.",
      } as const;
    }

    const { data: booking } = await supabase
      .from("lifecycle_booking_events")
      .select("id")
      .eq("venue_id", venueId)
      .or(`client_id.eq.${clientId}${client.lead_id ? `,lead_id.eq.${client.lead_id}` : ""}`)
      .eq("event_kind", "first_booked")
      .limit(1);

    const impact: DeleteImpact = {
      removesLead: !!client.lead_id,
      removesClient: true,
      removesBookingHistory: (booking?.length ?? 0) > 0,
      leadCountDelta: client.lead_id ? -1 : 0,
      bookingHistoryRemoved: (booking?.length ?? 0) > 0,
      conversionAffected: !!client.lead_id,
      clientWorkspaceKept: false,
      financialsKept: false,
    };
    return {
      ok: true as const,
      displayName,
      impact,
      confirmation: confirmationLines(displayName, impact),
    };
  });
  return result as DeletePreview;
}

export async function deleteClientRecord(clientId: string): Promise<DeleteResult> {
  const preview = await previewDeleteClient(clientId);
  if (!preview.ok) return preview;
  const result = await withVenue(async (supabase, venueId) => {
    const { data: client } = await supabase
      .from("clients")
      .select("id, lead_id")
      .eq("id", clientId)
      .eq("venue_id", venueId)
      .maybeSingle<{ id: string; lead_id: string | null }>();
    if (!client) return { ok: false as const, message: "Client not found." };

    // Fail closed before any destructive work when the linked lead cannot be deleted.
    if (client.lead_id) {
      const { count: protectionCount, error: protectionError } = await supabase
        .from("tour_protection_requests")
        .select("id", { count: "exact", head: true })
        .eq("venue_id", venueId)
        .eq("lead_id", client.lead_id);
      if (protectionError) {
        return { ok: false as const, message: formatLeadDeleteFailureMessage(protectionError) };
      }
      if ((protectionCount ?? 0) > 0) {
        return {
          ok: false as const,
          message: `${formatLeadDeleteBlockedMessage({
            kind: "tour_protection",
            count: protectionCount ?? 0,
          })} The client was not deleted.`,
        };
      }
    }

    await removeLifecycleEventsFor(supabase, venueId, {
      leadId: client.lead_id,
      clientId,
    });

    if (client.lead_id) {
      // Lead delete now removes the linked booking workspace as well.
      const leadDelete = await applyLeadRecordDeletion(supabase, venueId, client.lead_id);
      if (!leadDelete.ok) {
        return {
          ok: false as const,
          message: `${leadDelete.message} The client was not deleted.`,
        };
      }
      return { ok: true as const };
    }

    const { data: clientRow } = await supabase
      .from("clients")
      .select("relationship_id")
      .eq("id", clientId)
      .eq("venue_id", venueId)
      .maybeSingle<{ relationship_id: string | null }>();
    const conversations = await removeRelationshipConversations(supabase, venueId, {
      relationshipId: clientRow?.relationship_id ?? null,
      clientId,
    });
    if (!conversations.ok) return conversations;
    const workspace = await removeDeletableClientWorkspace(supabase, venueId, clientId, null);
    if (!workspace.ok) return workspace;
    return { ok: true as const };
  });
  return result as DeleteResult;
}
