import { createClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import {
  eventInventoryItemsPendingForEventOrder,
  inventoryHandoffBillableTotal,
} from "@/lib/event-inventory/handoff";
import { VENUE_ONLY_NOT_SELECTABLE_MESSAGE } from "@/lib/event-inventory/couple-bands";
import * as repo from "@/lib/event-inventory/repository";
import {
  INVENTORY_SELECT_SHARE_CONFIG_ERROR,
  resolveInventoryShareMode,
} from "@/lib/event-inventory/share-mode";
import type {
  AddItemResult, AddTemplateItemResult, AddToEventOrderResult, CreateTemplateResult, EnsureEventInventoryResult,
  EventInventoryActionResult, EventInventoryWithDetails, InventoryItemInput, InventoryTemplateWithItems,
} from "@/lib/event-inventory/types";
import { getCurrentVenue, getCurrentUserRole } from "@/lib/venue/service";

async function withVenue<T>(
  fn: (supabase: Awaited<ReturnType<typeof createClient>>, venueId: string) => Promise<T>,
): Promise<T | EventInventoryActionResult> {
  if (!isSupabaseConfigured) return { ok: false, message: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue found." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, message: "Session expired." };
  return fn(supabase, venue.id);
}

/** The one guard every item-level mutation goes through — mirrors Event Order's assertOpen() exactly, same "explicit reopen to edit again" posture. Also backed by a real DB trigger (20261248000000) — this is the friendly error, the trigger is the actual backstop. */
async function assertNotFinalized(
  supabase: Awaited<ReturnType<typeof createClient>>, venueId: string, eventInventoryId: string,
): Promise<EventInventoryActionResult | null> {
  const inv = await repo.getEventInventoryById(supabase, venueId, eventInventoryId);
  if (!inv) return { ok: false, message: "Event Inventory not found." };
  if (inv.status === "finalized") {
    return { ok: false, message: "This Event Inventory is finalized — reopen it to make changes.", reason: "finalized" };
  }
  if (inv.status === "submitted") {
    return {
      ok: false,
      message: "The couple’s submission is under review — confirm or request changes before editing items.",
    };
  }
  return null;
}

// ---- read -----------------------------------------------------------------------

export async function getEventInventory(eventId: string): Promise<EventInventoryWithDetails | null> {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  const supabase = await createClient();
  return repo.getEventInventoryByEvent(supabase, venue.id, eventId);
}

// ---- lifecycle --------------------------------------------------------------------

export async function ensureEventInventory(eventId: string, templateId: string | null = null): Promise<EnsureEventInventoryResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const existing = await repo.getEventInventoryByEvent(supabase, venueId, eventId);
    if (existing) return { ok: true, eventInventoryId: existing.id } as EnsureEventInventoryResult;
    const eventInventoryId = await repo.insertEventInventory(supabase, venueId, eventId, templateId);
    if (templateId) {
      const template = await repo.getTemplate(supabase, venueId, templateId);
      if (template) {
        await repo.applyTemplateItems(supabase, venueId, eventInventoryId, template.items);
        await repo.insertActivity(supabase, venueId, eventInventoryId, "created", `Created from template: ${template.name}`);
      }
    } else {
      await repo.insertActivity(supabase, venueId, eventInventoryId, "created", "Event Inventory started");
    }
    return { ok: true, eventInventoryId } as EnsureEventInventoryResult;
  });
  return result as EnsureEventInventoryResult;
}

/**
 * Overview setup editor — replace this event's inventory items from a Library template.
 * Idempotent ensure first. Refuses shared/finalized inventories and any item already
 * pushed to Event Order. Does not share, finalize, invoice, or mutate the Library.
 */
export async function replaceEventInventoryFromTemplate(
  eventId: string,
  templateId: string,
): Promise<EnsureEventInventoryResult | EventInventoryActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const template = await repo.getTemplate(supabase, venueId, templateId);
    if (!template || template.isArchived) {
      return { ok: false, message: "Select an active inventory template." } as EventInventoryActionResult;
    }
    const details = await repo.getEventInventoryByEvent(supabase, venueId, eventId);
    if (!details) {
      const eventInventoryId = await repo.insertEventInventory(supabase, venueId, eventId, templateId);
      await repo.applyTemplateItems(supabase, venueId, eventInventoryId, template.items);
      await repo.insertActivity(
        supabase, venueId, eventInventoryId, "created",
        `Created from template: ${template.name}`,
      );
      return { ok: true, eventInventoryId } as EnsureEventInventoryResult;
    }
    if (details.status !== "draft") {
      return {
        ok: false,
        message: `This Event Inventory is ${details.status}. Reopen it to draft (or use the Inventory workspace) before switching templates.`,
      } as EventInventoryActionResult;
    }
    if (details.items.some((i) => i.addedToEventOrderAt)) {
      return {
        ok: false,
        message: "Some inventory items were already added to the Event Order. Switch templates from the Inventory workspace after reviewing those links — setup replace is blocked.",
      } as EventInventoryActionResult;
    }
    await repo.clearEventInventoryItems(supabase, venueId, details.id);
    await repo.setEventInventoryTemplateId(supabase, venueId, details.id, templateId);
    await repo.applyTemplateItems(supabase, venueId, details.id, template.items);
    await repo.insertActivity(
      supabase, venueId, details.id, "template_replaced",
      `Replaced starting inventory template with: ${template.name}`,
      "Event-specific items were replaced. The Library template was not changed. Not shared or invoiced.",
    );
    return { ok: true, eventInventoryId: details.id } as EnsureEventInventoryResult;
  });
  return result as EnsureEventInventoryResult | EventInventoryActionResult;
}

/**
 * Share Inventory with the couple. One product action: client experience is
 * derived from the document (any Additional item marked Select → selection UX;
 * otherwise review-only). Callers may still pass collaborationMode for
 * explicit validation (e.g. tests); forcing "select" with zero selectable
 * items returns a configuration error instead of silently downgrading.
 */
export async function shareEventInventory(
  eventInventoryId: string,
  opts?: { collaborationMode?: "view" | "select" },
): Promise<EventInventoryActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const inv = await repo.getEventInventoryById(supabase, venueId, eventInventoryId);
    if (!inv) return { ok: false, message: "Event Inventory not found." } as EventInventoryActionResult;
    if (inv.status === "finalized") {
      return { ok: false, message: "Reopen this inventory before sharing again." } as EventInventoryActionResult;
    }
    const details = await repo.getEventInventoryByEvent(supabase, venueId, inv.eventId);
    const items = details?.items ?? [];
    const selectable = items.filter((i) => i.clientSelectable);
    const resolved = resolveInventoryShareMode(items);
    const mode = opts?.collaborationMode ?? resolved;
    if (mode === "select" && selectable.length === 0) {
      return {
        ok: false,
        message: INVENTORY_SELECT_SHARE_CONFIG_ERROR,
      } as EventInventoryActionResult;
    }
    await repo.setCollaborationMode(supabase, venueId, eventInventoryId, mode);
    await repo.setStatus(supabase, venueId, eventInventoryId, "shared");
    await repo.insertActivity(
      supabase,
      venueId,
      eventInventoryId,
      "shared",
      mode === "select"
        ? "Shared inventory — couple may select and submit"
        : "Shared inventory — couple can review (read-only)",
    );
    await notifyInventoryShared(supabase, venueId, inv.eventId, mode);
    return { ok: true } as EventInventoryActionResult;
  });
  return result as EventInventoryActionResult;
}

export async function setInventoryItemClientSelectable(
  eventInventoryId: string,
  itemId: string,
  clientSelectable: boolean,
  maxQuantity?: number | null,
): Promise<EventInventoryActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const inv = await repo.getEventInventoryById(supabase, venueId, eventInventoryId);
    if (!inv) return { ok: false, message: "Event Inventory not found." } as EventInventoryActionResult;
    const details = await repo.getEventInventoryByEvent(supabase, venueId, inv.eventId);
    if (!details || details.id !== eventInventoryId) {
      return { ok: false, message: "Event Inventory not found." } as EventInventoryActionResult;
    }
    if (inv.status === "finalized") {
      return { ok: false, message: "This Event Inventory is finalized — reopen it to make changes." } as EventInventoryActionResult;
    }
    const item = details.items.find((i) => i.id === itemId);
    if (!item) return { ok: false, message: "Item not found." } as EventInventoryActionResult;
    if (clientSelectable && item.isIncluded) {
      return {
        ok: false,
        message: "Included items stay informational — only additional items can be offered for selection.",
      } as EventInventoryActionResult;
    }
    if (clientSelectable && !item.clientVisible) {
      return { ok: false, message: VENUE_ONLY_NOT_SELECTABLE_MESSAGE } as EventInventoryActionResult;
    }
    const max = maxQuantity == null || maxQuantity <= 0 ? item.quantity : maxQuantity;
    try {
      await repo.setItemClientSelectable(supabase, venueId, itemId, clientSelectable, clientSelectable ? max : null);
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Could not update selection flag.",
      } as EventInventoryActionResult;
    }
    return { ok: true } as EventInventoryActionResult;
  });
  return result as EventInventoryActionResult;
}

export async function requestInventorySelectionChanges(
  eventInventoryId: string,
  note?: string,
): Promise<EventInventoryActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const inv = await repo.getEventInventoryById(supabase, venueId, eventInventoryId);
    if (!inv) return { ok: false, message: "Event Inventory not found." } as EventInventoryActionResult;
    if (inv.status !== "submitted") {
      return { ok: false, message: "Request changes is available after the couple submits." } as EventInventoryActionResult;
    }
    await repo.setStatus(supabase, venueId, eventInventoryId, "changes_requested");
    await repo.insertActivity(
      supabase,
      venueId,
      eventInventoryId,
      "changes_requested",
      "Changes requested",
      note?.trim() || undefined,
    );
    return { ok: true } as EventInventoryActionResult;
  });
  return result as EventInventoryActionResult;
}

/**
 * Venue confirms couple-submitted quantities onto authoritative item rows.
 * Does not create an invoice — use Finalize + Add to Event Order as today.
 */
export async function confirmInventorySelections(
  eventInventoryId: string,
): Promise<EventInventoryActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const inv = await repo.getEventInventoryById(supabase, venueId, eventInventoryId);
    if (!inv) return { ok: false, message: "Event Inventory not found." } as EventInventoryActionResult;
    if (inv.collaborationMode !== "select") {
      return { ok: false, message: "This inventory was not shared for selection." } as EventInventoryActionResult;
    }
    if (inv.status !== "submitted" && inv.status !== "confirmed") {
      return { ok: false, message: "Confirm is available after the couple submits." } as EventInventoryActionResult;
    }
    const applied = await repo.applySubmittedQuantities(supabase, venueId, eventInventoryId);
    await repo.setStatus(supabase, venueId, eventInventoryId, "confirmed");
    await repo.insertActivity(
      supabase,
      venueId,
      eventInventoryId,
      "confirmed",
      "Confirmed couple inventory selections",
      `Updated ${applied.updated} item(s); removed ${applied.removed} declined item(s).`,
    );
    return { ok: true } as EventInventoryActionResult;
  });
  return result as EventInventoryActionResult;
}

async function notifyInventoryShared(
  supabase: Awaited<ReturnType<typeof import("@/integrations/supabase/server").createClient>>,
  venueId: string,
  eventId: string,
  mode: "view" | "select",
): Promise<void> {
  try {
    const { getEvent } = await import("@/lib/events/service");
    const { getClient } = await import("@/lib/clients/service");
    const { getCurrentVenue } = await import("@/lib/venue/service");
    const venue = await getCurrentVenue();
    const event = await getEvent(eventId);
    if (!venue || !event?.clientId) return;
    const client = await getClient(event.clientId);
    if (!client?.email) return;
    const { getPortalSessions, createPortalSession } = await import("@/lib/portal/service");
    const { inventoryReviewUrl, pickInventoryPortalSession } = await import(
      "@/lib/event-inventory/inventory-portal-link"
    );
    const sessions = await getPortalSessions(event.clientId);
    // Never email a financial payment token — it always opens Invoice & Payment Plan.
    const session =
      pickInventoryPortalSession(sessions)
      ?? (await createPortalSession(event.clientId, "Couple", "couple"));
    if (!session?.accessToken) return;
    const { publicAppOrigin } = await import("@/lib/env");
    const portalUrl = inventoryReviewUrl(publicAppOrigin(), session.accessToken);
    const body =
      mode === "select"
        ? `We've shared inventory for ${event.name}. Open the Inventory document, make your choices on the items offered for selection, and submit.\n\n${portalUrl}`
        : `We've shared inventory for ${event.name}. Open the Inventory document to review what is included (read-only).\n\n${portalUrl}`;
    const { sendEmail } = await import("@/lib/email/send");
    const { emailBrandFromVenue } = await import("@/lib/email/venue-brand");
    const { wrapConversationMessageHtml } = await import("@/lib/email/conversation-brand");
    const emailResult = await sendEmail({
      category: "inventory_choice",
      priority: "critical",
      to: client.email,
      subject: `${venue.name ?? "Your venue"}: Inventory for ${event.name}`,
      text: [`Hi ${client.firstName},`, "", body, "", venue.name ?? ""].join("\n"),
      html: wrapConversationMessageHtml(
        emailBrandFromVenue(venue),
        [`Hi ${client.firstName},`, "", body, "", venue.name ?? ""].join("\n"),
      ),
      replyTo: venue.email ?? undefined,
      venueName: venue.name ?? undefined,
      venueId,
    });
    const { recordExternalClientOutbound } = await import("@/lib/conversations/record-external-outbound");
    await recordExternalClientOutbound(supabase, {
      venueId,
      channel: "email",
      body,
      clientId: event.clientId,
      providerId: emailResult.ok ? emailResult.providerId ?? null : null,
      status: emailResult.ok ? "accepted" : "failed",
      failureReason: emailResult.ok ? null : emailResult.message,
      sourceType: "event_inventory_shared",
      sourceId: eventId,
    });
  } catch {
    /* non-blocking */
  }
}

/**
 * Library Send: apply template into event inventory (if new), then share for client review.
 * Does not create invoices — billable items use existing EO/invoice paths separately.
 */
export async function sendInventoryTemplate(
  eventId: string,
  templateId: string,
): Promise<EnsureEventInventoryResult | EventInventoryActionResult> {
  const ensured = await ensureEventInventory(eventId, templateId);
  if (!ensured.ok) return ensured;
  const shared = await shareEventInventory(ensured.eventInventoryId);
  if (!shared.ok) return shared;
  return { ok: true, eventInventoryId: ensured.eventInventoryId };
}

export async function finalizeEventInventory(eventInventoryId: string): Promise<EventInventoryActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const inv = await repo.getEventInventoryById(supabase, venueId, eventInventoryId);
    if (!inv) return { ok: false, message: "Event Inventory not found." } as EventInventoryActionResult;
    if (inv.status === "finalized") return { ok: false, message: "Already finalized." } as EventInventoryActionResult;
    if (inv.status === "submitted") {
      return {
        ok: false,
        message: "Confirm or request changes on the couple’s submission before finalizing.",
      } as EventInventoryActionResult;
    }
    await repo.setStatus(supabase, venueId, eventInventoryId, "finalized");
    await repo.insertActivity(supabase, venueId, eventInventoryId, "finalized", "Event Inventory finalized — agreed values are now locked");
    // Same non-blocking, best-effort pattern questionnaire submission uses
    // (app/(app)/events/[id]/questionnaire-actions.ts) — a no-op unless a
    // venue has actually configured a Task with this trigger.
    try {
      const { triggerAutoComplete } = await import("@/lib/playbooks/service");
      await triggerAutoComplete(supabase, venueId, inv.eventId, "inventory_finalized");
    } catch { /* non-blocking */ }
    // Client email + portal notification after persist. Failure must not unlock.
    try {
      const { getEvent } = await import("@/lib/events/service");
      const { getClient } = await import("@/lib/clients/service");
      const { getCurrentVenue } = await import("@/lib/venue/service");
      const { notifyInventoryFinalized } = await import("@/lib/event-inventory/finalize-notify");
      const venue = await getCurrentVenue();
      const event = await getEvent(inv.eventId);
      if (venue && event?.clientId) {
        const client = await getClient(event.clientId);
        if (client) {
          await notifyInventoryFinalized({
            supabase,
            venueId,
            eventInventoryId,
            eventId: inv.eventId,
            eventName: event.name ?? "your event",
            clientId: event.clientId,
            clientEmail: client.email,
            clientFirstName: client.firstName,
            venueName: venue.name ?? "Your venue",
            venueEmail: venue.email,
            brand: venue,
          });
        }
      }
    } catch { /* non-blocking — finalized state already persisted */ }
    return { ok: true } as EventInventoryActionResult;
  });
  return result as EventInventoryActionResult;
}

/**
 * Inventory provides commercial input. Event Order owns the locked
 * agreement. Invoice freeze owns money. This action is explicit — never
 * automatic on inventory finalize. Included/$0 items still enter the
 * Event Order as operational agreement lines; only additional charges
 * are later eligible to freeze onto an invoice.
 */
export async function addToEventOrder(
  eventInventoryId: string,
  eventId: string,
  opts?: { itemIds?: string[] },
): Promise<AddToEventOrderResult> {
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "No venue found." };
  const supabase = await createClient();

  const inv = await repo.getEventInventoryByEvent(supabase, venue.id, eventId);
  if (!inv || inv.id !== eventInventoryId) return { ok: false, message: "Event Inventory not found." };
  if (inv.status !== "finalized") {
    return { ok: false, message: "Finalize the Event Inventory before adding it to the Event Order." };
  }
  let pending = eventInventoryItemsPendingForEventOrder(inv.items);
  if (opts?.itemIds) {
    const allow = new Set(opts.itemIds);
    pending = pending.filter((item) => allow.has(item.id));
  }
  if (pending.length === 0) {
    return {
      ok: false,
      message: inv.items.some((i) => !i.addedToEventOrderAt)
        ? (opts?.itemIds
          ? "No selected items are eligible to add (already transferred, venue-only, or skipped)."
          : "Only venue-only items remain — they stay off the Event Order.")
        : "Everything here has already been added to the Event Order.",
    };
  }

  const { ensureEventOrder, addLineFromInventory, addCustomLine, getEventOrder } = await import("@/lib/event-orders/service");
  const existingOrder = await getEventOrder(eventId);
  if (existingOrder?.status === "finalized") {
    return { ok: false, message: "The Event Order is finalized — reopen it before adding these items." };
  }
  const ensured = await ensureEventOrder(eventId);
  if (!ensured.ok) return { ok: false, message: ensured.message };

  let added = 0;
  const addedItemIds: string[] = [];
  for (const item of pending) {
    const unitPrice = item.unitPrice == null ? "" : String(item.unitPrice);
    const lineResult = item.inventoryItemId
      ? await addLineFromInventory(ensured.eventOrderId, {
          inventoryItemId: item.inventoryItemId, description: item.name,
          quantity: String(item.quantity), unitPrice, sectionId: null,
          isIncluded: item.isIncluded,
        })
      : await addCustomLine(ensured.eventOrderId, {
          description: item.name, quantity: String(item.quantity), unitPrice, sectionId: null,
          isIncluded: item.isIncluded,
        });
    if (lineResult.ok) {
      added++;
      addedItemIds.push(item.id);
    }
  }

  if (added === 0) return { ok: false, message: "Could not add items to the Event Order." };
  await repo.markAddedToEventOrder(supabase, venue.id, addedItemIds);
  await repo.insertActivity(supabase, venue.id, eventInventoryId, "added_to_event_order", `${added} item${added !== 1 ? "s" : ""} added to Event Order`);
  return { ok: true, addedCount: added, addedTotal: inventoryHandoffBillableTotal(pending) };
}

export async function reopenEventInventory(eventInventoryId: string): Promise<EventInventoryActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const inv = await repo.getEventInventoryById(supabase, venueId, eventInventoryId);
    if (!inv) return { ok: false, message: "Event Inventory not found." } as EventInventoryActionResult;
    if (inv.status !== "finalized") return { ok: false, message: "This Event Inventory isn't finalized." } as EventInventoryActionResult;
    await repo.setStatus(supabase, venueId, eventInventoryId, "draft");
    await repo.insertActivity(supabase, venueId, eventInventoryId, "reopened", "Reopened for changes");
    return { ok: true } as EventInventoryActionResult;
  });
  return result as EventInventoryActionResult;
}

// ---- items --------------------------------------------------------------------------

export async function addItem(eventInventoryId: string, input: InventoryItemInput): Promise<AddItemResult> {
  if (!input.name.trim()) return { ok: false, errors: { name: "Item name is required." } };
  const qty = Number(input.quantity);
  if (!(qty > 0)) return { ok: false, errors: { quantity: "Enter a valid quantity." } };
  const result = await withVenue(async (supabase, venueId) => {
    const guard = await assertNotFinalized(supabase, venueId, eventInventoryId);
    if (guard) return guard as AddItemResult;
    const sortOrder = await repo.nextItemSortOrder(supabase, eventInventoryId);
    const item = await repo.insertItem(supabase, venueId, eventInventoryId, input, sortOrder);
    await repo.insertActivity(supabase, venueId, eventInventoryId, "item_added", `Added: ${item.name}${item.quantity !== 1 ? ` (×${item.quantity})` : ""}`);
    return { ok: true, item } as AddItemResult;
  });
  return result as AddItemResult;
}

export async function updateItem(
  eventInventoryId: string, itemId: string, input: InventoryItemInput, expectedUpdatedAt: string,
): Promise<EventInventoryActionResult> {
  if (!input.name.trim()) return { ok: false, errors: { name: "Item name is required." } };
  const result = await withVenue(async (supabase, venueId) => {
    const guard = await assertNotFinalized(supabase, venueId, eventInventoryId);
    if (guard) return guard;
    if (input.clientVisible === false) {
      const inv = await repo.getEventInventoryById(supabase, venueId, eventInventoryId);
      const details = inv ? await repo.getEventInventoryByEvent(supabase, venueId, inv.eventId) : null;
      if (details?.items.find((i) => i.id === itemId)?.clientSelectable) {
        return { ok: false, message: VENUE_ONLY_NOT_SELECTABLE_MESSAGE } as EventInventoryActionResult;
      }
    }
    const outcome = await repo.updateItem(supabase, venueId, itemId, input, expectedUpdatedAt);
    if (!outcome.ok) {
      return {
        ok: false, reason: outcome.reason,
        message: outcome.reason === "stale"
          ? "Someone else updated this item first. Review the latest version before saving."
          : "Item not found.",
      } as EventInventoryActionResult;
    }
    await repo.insertActivity(supabase, venueId, eventInventoryId, "item_changed", `Updated: ${input.name.trim()}`);
    return { ok: true } as EventInventoryActionResult;
  });
  return result as EventInventoryActionResult;
}

export async function removeItem(eventInventoryId: string, itemId: string, itemName: string): Promise<EventInventoryActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const guard = await assertNotFinalized(supabase, venueId, eventInventoryId);
    if (guard) return guard;
    await repo.removeItem(supabase, venueId, itemId);
    await repo.insertActivity(supabase, venueId, eventInventoryId, "item_removed", `Removed: ${itemName}`);
    return { ok: true } as EventInventoryActionResult;
  });
  return result as EventInventoryActionResult;
}

// ---- templates (Library layer, D5 brief §9/§10) ------------------------------------

export async function getTemplates(includeArchived = false) {
  if (!isSupabaseConfigured) return [];
  const venue = await getCurrentVenue();
  if (!venue) return [];
  return repo.getTemplates(await createClient(), venue.id, includeArchived);
}

export async function getTemplate(id: string): Promise<InventoryTemplateWithItems | null> {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  return repo.getTemplate(await createClient(), venue.id, id);
}

export async function createTemplate(name: string, description: string): Promise<CreateTemplateResult> {
  if (!name.trim()) return { ok: false, errors: { name: "Name is required." } };
  const result = await withVenue(async (supabase, venueId) => {
    const templateId = await repo.insertTemplate(supabase, venueId, name, description);
    return { ok: true, templateId } as CreateTemplateResult;
  });
  return result as CreateTemplateResult;
}

export async function duplicateTemplate(sourceId: string, newName: string): Promise<CreateTemplateResult> {
  if (!newName.trim()) return { ok: false, errors: { name: "Name is required." } };
  const result = await withVenue(async (supabase, venueId) => {
    try {
      const templateId = await repo.duplicateTemplate(supabase, venueId, sourceId, newName.trim());
      return { ok: true, templateId } as CreateTemplateResult;
    } catch {
      return { ok: false, message: "Could not duplicate template." } as CreateTemplateResult;
    }
  });
  return result as CreateTemplateResult;
}

export async function setTemplateArchived(id: string, isArchived: boolean): Promise<EventInventoryActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    await repo.setTemplateArchived(supabase, venueId, id, isArchived);
    return { ok: true } as EventInventoryActionResult;
  });
  return result as EventInventoryActionResult;
}

export async function updateTemplateDetails(
  id: string,
  input: { name: string; description: string | null },
): Promise<EventInventoryActionResult> {
  if (!input.name.trim()) return { ok: false, errors: { name: "Name is required." } };
  const result = await withVenue(async (supabase, venueId) => {
    await repo.updateTemplateDetails(supabase, venueId, id, input);
    return { ok: true } as EventInventoryActionResult;
  });
  return result as EventInventoryActionResult;
}

export async function addTemplateItem(templateId: string, input: InventoryItemInput): Promise<AddTemplateItemResult> {
  if (!input.name.trim()) return { ok: false, errors: { name: "Item name is required." } };
  const result = await withVenue(async (supabase, venueId) => {
    const sortOrder = await repo.nextTemplateItemSortOrder(supabase, templateId);
    const item = await repo.insertTemplateItem(supabase, venueId, templateId, input, sortOrder);
    return { ok: true, item } as AddTemplateItemResult;
  });
  return result as AddTemplateItemResult;
}

/** No assertNotFinalized guard — templates have no finalized status (same as addTemplateItem/removeTemplateItem above). */
export async function updateTemplateItem(
  itemId: string, input: InventoryItemInput, expectedUpdatedAt: string,
): Promise<EventInventoryActionResult> {
  if (!input.name.trim()) return { ok: false, errors: { name: "Item name is required." } };
  const result = await withVenue(async (supabase, venueId) => {
    const outcome = await repo.updateTemplateItem(supabase, venueId, itemId, input, expectedUpdatedAt);
    if (!outcome.ok) {
      return {
        ok: false, reason: outcome.reason,
        message: outcome.reason === "stale"
          ? "Someone else updated this item first. Review the latest version before saving."
          : "Item not found.",
      } as EventInventoryActionResult;
    }
    return { ok: true } as EventInventoryActionResult;
  });
  return result as EventInventoryActionResult;
}

export async function removeTemplateItem(itemId: string): Promise<EventInventoryActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    await repo.removeTemplateItem(supabase, venueId, itemId);
    return { ok: true } as EventInventoryActionResult;
  });
  return result as EventInventoryActionResult;
}

/**
 * Delete restricted to Owner/Manager — same permission shape as Contract
 * delete (D4) and Payment line item delete.
 *
 * Release Readiness Reconciliation remediation: `inventory_templates_delete_gate`
 * is the RLS backstop for the role check above, but a RESTRICTIVE policy
 * blocks a disallowed delete by matching zero rows, not by raising an
 * error — this previously only checked `error`, so a direct-API call
 * bypassing this function's own role check would have silently no-op'd
 * while still reporting `{ ok: true }`. `.select("id")` surfaces which row
 * actually matched, same fix shape already shipped for
 * contracts/payments/invoices/timeline/floor plans.
 */
export async function deleteTemplate(id: string): Promise<EventInventoryActionResult> {
  const result = await withVenue(async (supabase, venueId) => {
    const role = await getCurrentUserRole();
    if (role !== "owner" && role !== "manager") {
      return { ok: false, message: "Only an Owner or Manager can delete a template." } as EventInventoryActionResult;
    }
    const { data, error } = await supabase.from("inventory_templates").delete().eq("id", id).eq("venue_id", venueId).select("id");
    if (error) return { ok: false, message: error.message } as EventInventoryActionResult;
    if (!data || data.length === 0) {
      return { ok: false, message: "Only an Owner or Manager can delete a template." } as EventInventoryActionResult;
    }
    return { ok: true } as EventInventoryActionResult;
  });
  return result as EventInventoryActionResult;
}
