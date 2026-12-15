"use server";

import { revalidatePath } from "next/cache";

import {
  addEventNote,
  addTeamMember,
  deleteEventNote_,
  removeTeamMember,
  updateEvent_,
  updateEventBookedAt_,
  updateEventNote_,
  setEventAssignedStaff,
  updateEventStatus_,
} from "@/lib/events/service";
import { returnClientToBooked } from "@/lib/leads/service";
import type { EventActionResult, EventInput, TeamMemberInput } from "@/lib/events/types";

function revalidateEvent(eventId: string) {
  revalidatePath(`/events/${eventId}`);
  revalidatePath("/events");
  revalidatePath("/payments");
  revalidatePath("/payments/new");
}

export async function setEventAssignedStaffAction(
  eventId: string,
  staffId: string | null,
): Promise<EventActionResult> {
  const result = await setEventAssignedStaff(eventId, staffId);
  if (result.ok) {
    revalidateEvent(eventId);
    revalidatePath("/clients");
  }
  return result;
}

export async function updateEventStatusAction(eventId: string, status: string): Promise<EventActionResult> {
  const result = await updateEventStatus_(eventId, status);
  if (result.ok) {
    revalidateEvent(eventId);
    if (status === "cancelled") {
      revalidatePath("/clients");
      revalidatePath("/calendar");
      revalidatePath("/leads");
    }
  }
  return result;
}

export async function returnClientToBookedAction(
  clientId: string,
  occupancy?: import("@/lib/booking-journey/confirmed-occupancy").ConfirmedBookingOccupancy,
): Promise<EventActionResult> {
  const result = await returnClientToBooked(clientId, occupancy);
  if (result.ok) {
    revalidatePath("/clients");
    revalidatePath(`/clients/${clientId}`);
    revalidatePath("/calendar");
    revalidatePath("/leads");
    revalidatePath("/events");
  }
  return result.ok ? { ok: true } : { ok: false, message: result.message };
}

export async function saveEventSpaceAssignmentsAction(
  eventId: string,
  assignments: import("@/lib/venue-spaces/assignments").EventSpaceAssignmentInput[],
  clientId?: string | null,
): Promise<EventActionResult> {
  const { replaceEventSpaceAssignments } = await import("@/lib/events/space-assignments");
  const result = await replaceEventSpaceAssignments(eventId, assignments);
  if (result.ok) {
    // Event (+ client) first — the open page needs these. Calendar is a
    // separate surface; revalidate it too but it is not required for the
    // schedule dialog to finish honestly.
    revalidateEvent(eventId);
    if (clientId) revalidatePath(`/clients/${clientId}`);
    revalidatePath("/calendar");
  }
  return result;
}

export async function updateEventAction(eventId: string, input: EventInput): Promise<EventActionResult> {
  const result = await updateEvent_(eventId, input);
  if (result.ok) revalidateEvent(eventId);
  return result;
}

export async function updateEventBookedAtAction(eventId: string, bookedAt: string): Promise<EventActionResult> {
  const result = await updateEventBookedAt_(eventId, bookedAt);
  if (result.ok) revalidateEvent(eventId);
  return result;
}

export async function addEventNoteAction(eventId: string, body: string): Promise<EventActionResult> {
  const result = await addEventNote(eventId, body);
  if (result.ok) revalidateEvent(eventId);
  return result;
}

export async function updateEventNoteAction(noteId: string, eventId: string, body: string): Promise<EventActionResult> {
  const result = await updateEventNote_(noteId, eventId, body);
  if (result.ok) revalidateEvent(eventId);
  return result;
}

export async function deleteEventNoteAction(noteId: string): Promise<EventActionResult> {
  return deleteEventNote_(noteId);
}

export async function addTeamMemberAction(eventId: string, input: TeamMemberInput): Promise<EventActionResult> {
  const result = await addTeamMember(eventId, input);
  if (result.ok) revalidateEvent(eventId);
  return result;
}

export async function removeTeamMemberAction(memberId: string, memberName: string, eventId: string): Promise<EventActionResult> {
  const result = await removeTeamMember(memberId, memberName, eventId);
  if (result.ok) revalidateEvent(eventId);
  return result;
}

export async function resolveGuestCountChangeRequestAction(
  eventId: string,
  requestId: string,
  approve: boolean,
  note?: string | null,
): Promise<EventActionResult> {
  const { createClient } = await import("@/integrations/supabase/server");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("resolve_guest_count_change_request", {
    p_request_id: requestId,
    p_approve: approve,
    p_note: note ?? null,
  });
  if (error) return { ok: false, message: error.message };
  const result = data as { ok?: boolean; error?: string } | null;
  if (!result?.ok) {
    return {
      ok: false,
      message:
        result?.error === "already_resolved"
          ? "That request was already resolved."
          : result?.error === "not_found"
            ? "Change request not found."
            : "Could not resolve the guest count change request.",
    };
  }
  revalidateEvent(eventId);
  return { ok: true };
}
