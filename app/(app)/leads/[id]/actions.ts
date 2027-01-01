"use server";

import { revalidatePath } from "next/cache";

import { saveLeadSpacePreferences } from "@/lib/leads/space-preferences-service";
import type { LeadSpacePreferenceInput } from "@/lib/leads/space-preferences";
import {
  addNote,
  addTask,
  confirmPipelineBookedMove,
  deleteNote,
  deleteTask,
  markLeadLost,
  getUndoAccidentalBookingPreview,
  undoAccidentalBooking,
  returnLeadToBooked,
  setTaskCompleted,
  setLeadPlannedEventSpace,
  setLeadAssignedStaff,
  updateLeadInfo,
  updateLeadPipelineStage,
  updateLeadStatus,
  updateNote,
  completeFollowUp,
  updateRelationshipFields,
  updateTask,
  wouldEnrollOnPipelineStageMove,
} from "@/lib/leads/service";
import type { FollowUpCompletionInput } from "@/lib/leads/follow-up-completion";
import { refreshLeadScore } from "@/lib/leads/scores";
import {
  loadBookingConfirmationDraft,
  loadBookingConfirmationDraftForClient,
} from "@/lib/booking-journey/confirmation-draft-load";
import type {
  LeadActionResult,
  RelationshipInput,
  LeadInput,
  TaskInput,
} from "@/lib/leads/types";
import {
  getCoordinatorTourSlots,
  previewRescheduleTourEmail,
  previewScheduleTourEmail,
  previewTourConfirmationRequestEmail,
  requestTourConfirmation,
  rescheduleTour,
  scheduleTourForLead,
  getLeadPublicTourSchedulingUrl,
  getOccupyingToursForLead,
  updateTourStatus,
} from "@/lib/tours/service";
import type { TourSendPreviewResult } from "@/lib/tours/service";
import type { CoordinatorTourResult, SimpleTourResult, TourSlot } from "@/lib/tours/types";

function revalidateLead(leadId: string) {
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/leads");
  revalidatePath("/tasks");
  revalidatePath("/dashboard");
  revalidatePath("/tours");
}

export async function updateLeadStatusAction(
  leadId: string,
  status: string,
  customerMessages?: "send" | "skip",
): Promise<LeadActionResult> {
  const result = await updateLeadStatus(leadId, status, customerMessages ? { customerMessages } : undefined);
  if (result.ok) {
    revalidateLead(leadId);
    void refreshLeadScore(leadId).catch(() => {}); // immediate score refresh on status change
  }
  return result;
}

export async function updateLeadPipelineStageAction(
  leadId: string,
  stageId: string,
  customerMessages?: "send" | "skip",
): Promise<LeadActionResult> {
  const result = await updateLeadPipelineStage(leadId, stageId, customerMessages ? { customerMessages } : undefined);
  if (result.ok) {
    revalidateLead(leadId);
    void refreshLeadScore(leadId).catch(() => {}); // same as status changes — the underlying status did change
  }
  return result;
}

export async function markLeadLostAction(
  leadId: string,
  input: { reason: string; detail?: string | null },
  stageKeyOrId?: string,
): Promise<LeadActionResult> {
  const result = await markLeadLost(leadId, input, stageKeyOrId);
  if (result.ok) {
    revalidateLead(leadId);
    void refreshLeadScore(leadId).catch(() => {});
  }
  return result;
}

export async function saveLeadSpacePreferencesAction(
  leadId: string,
  inputs: LeadSpacePreferenceInput[],
): Promise<LeadActionResult> {
  const result = await saveLeadSpacePreferences(leadId, inputs);
  // Prefer narrow revalidation: full revalidateLead (dashboard/tasks/tours/list)
  // remounted the lead workspace on every checkbox/select change and made Space
  // Preferences feel unusably slow. Client state already mirrors the save.
  if (result.ok) revalidatePath(`/leads/${leadId}`);
  return result;
}

export async function setLeadPlannedEventSpaceAction(
  leadId: string,
  spaceId: string | null,
): Promise<LeadActionResult> {
  const result = await setLeadPlannedEventSpace(leadId, spaceId);
  if (result.ok) revalidateLead(leadId);
  return result;
}

export async function setLeadAssignedStaffAction(
  leadId: string,
  staffId: string | null,
): Promise<LeadActionResult> {
  const result = await setLeadAssignedStaff(leadId, staffId);
  if (result.ok) revalidateLead(leadId);
  return result;
}

export async function confirmPipelineBookedMoveAction(
  leadId: string,
  stageKeyOrId: string,
  opts?: {
    spaceId?: string;
    selectionId?: string;
    occupancy?: import("@/lib/booking-journey/confirmed-occupancy").ConfirmedBookingOccupancy;
  },
): Promise<
  | { ok: true; clientId: string; eventId: string | null; invitationSent: false; warning?: string; newlyBooked: boolean }
  | { ok: false; message: string }
> {
  const result = await confirmPipelineBookedMove(leadId, stageKeyOrId, opts);
  if (result.ok) {
    revalidateLead(leadId);
    revalidatePath("/clients");
    revalidatePath("/calendar");
    if (result.eventId) revalidatePath(`/events/${result.eventId}`);
    void refreshLeadScore(leadId).catch(() => {});
    // Caller opens the celebration page. Do not redirect here — the board
    // and lead workspace wait for this result, then navigate once.
    // Do not revalidate the client workspace first — that page would skip
    // the celebration if the flag were already gone.
  }
  return result;
}

export async function getUndoAccidentalBookingPreviewAction(leadId: string) {
  return getUndoAccidentalBookingPreview(leadId);
}

export async function undoAccidentalBookingAction(
  leadId: string,
  returnSalesStage?: string | null,
): Promise<LeadActionResult> {
  const result = await undoAccidentalBooking(leadId, returnSalesStage);
  if (result.ok) {
    revalidateLead(leadId);
    revalidatePath("/clients");
    revalidatePath("/calendar");
    void refreshLeadScore(leadId).catch(() => {});
  }
  return result;
}

export async function returnLeadToBookedAction(
  leadId: string,
  occupancy?: import("@/lib/booking-journey/confirmed-occupancy").ConfirmedBookingOccupancy,
  pipelineStageId?: string | null,
): Promise<
  | { ok: true; clientId: string; eventId: string | null; newlyBooked: boolean }
  | { ok: false; message: string }
> {
  const result = await returnLeadToBooked(leadId, occupancy, pipelineStageId);
  if (result.ok) {
    revalidateLead(leadId);
    revalidatePath(`/clients`);
    revalidatePath("/calendar");
    if (result.eventId) revalidatePath(`/events/${result.eventId}`);
    void refreshLeadScore(leadId).catch(() => {});
  }
  return result;
}

export async function getBookingConfirmationDraftAction(leadId: string) {
  return loadBookingConfirmationDraft(leadId);
}

export async function getBookingConfirmationDraftForClientAction(clientId: string) {
  return loadBookingConfirmationDraftForClient(clientId);
}

/** Preview before commit — does not move the lead or enroll anyone. */
export async function wouldEnrollOnPipelineStageMoveAction(
  leadId: string,
  stageId: string,
): Promise<
  | {
      ok: true;
      wouldEnroll: boolean;
      preview: import("@/lib/message-sequences/confirm-preview").AutomationMessagePreview | null;
      plan: import("@/lib/message-sequences/confirm-preview").StageChangeMessagePlan | null;
    }
  | { ok: false; message: string }
> {
  return wouldEnrollOnPipelineStageMove(leadId, stageId);
}

export async function addNoteAction(
  leadId: string,
  body: string,
): Promise<LeadActionResult> {
  const result = await addNote(leadId, body);
  if (result.ok) revalidateLead(leadId);
  return result;
}

export async function updateNoteAction(
  noteId: string,
  leadId: string,
  body: string,
): Promise<LeadActionResult> {
  const result = await updateNote(noteId, leadId, body);
  if (result.ok) revalidateLead(leadId);
  return result;
}

export async function deleteNoteAction(
  noteId: string,
): Promise<LeadActionResult> {
  const result = await deleteNote(noteId);
  if (result.ok) revalidatePath("/leads", "layout");
  return result;
}

export async function addTaskAction(
  leadId: string,
  input: TaskInput,
): Promise<LeadActionResult> {
  const result = await addTask(leadId, input);
  if (result.ok) revalidateLead(leadId);
  return result;
}

export async function updateTaskAction(
  taskId: string,
  input: { title: string; dueDate: string; assignedToStaffId?: string | null },
): Promise<LeadActionResult> {
  return updateTask(taskId, input);
}

export async function setTaskCompletedAction(
  taskId: string,
  completed: boolean,
  leadId?: string,
  taskTitle?: string,
): Promise<LeadActionResult> {
  const result = await setTaskCompleted(taskId, completed, leadId, taskTitle);
  if (result.ok && leadId) revalidateLead(leadId);
  return result;
}

export async function deleteTaskAction(
  taskId: string,
): Promise<LeadActionResult> {
  return deleteTask(taskId);
}

export async function updateLeadInfoAction(
  leadId: string,
  input: LeadInput,
): Promise<LeadActionResult> {
  const result = await updateLeadInfo(leadId, input);
  if (result.ok) revalidateLead(leadId);
  return result;
}

export async function updateRelationshipAction(
  leadId: string,
  input: RelationshipInput,
  hints: { tourScheduled?: boolean; followUpSet?: boolean; contactedSet?: boolean },
): Promise<LeadActionResult> {
  const result = await updateRelationshipFields(leadId, input, hints);
  if (result.ok) {
    revalidateLead(leadId);
    // Tour schedule OR completion is a commitment milestone — refresh scores
    // immediately so completed-tour credit (+15) is not left stale.
    // Does not run post-tour automation / thank-you sequences.
    if (hints.tourScheduled || input.tourCompleted) {
      void refreshLeadScore(leadId).catch(() => {});
    }
  }
  return result;
}

export async function completeFollowUpAction(
  leadId: string,
  input: FollowUpCompletionInput,
): Promise<LeadActionResult> {
  const result = await completeFollowUp(leadId, input);
  if (result.ok) {
    revalidateLead(leadId);
    revalidatePath("/dashboard");
  }
  return result;
}

// ── Coordinator Tour Scheduling ────────────────────────────────────────────────
//
// "Open Lead → Schedule Tour → choose an available slot → Save → Done."
// Everything downstream (Calendar, confirmation email, notification,
// automation, Luv) already happens on its own once tour_appointments has a
// real row — see lib/tours/service.ts and lib/tours/communication.ts.
// These actions only ever call into that one engine, never touch
// tour_appointments directly.

export async function getCoordinatorTourSlotsAction(
  startDate: string,
  endDate: string,
  excludeAppointmentId?: string | null,
): Promise<TourSlot[]> {
  return getCoordinatorTourSlots(startDate, endDate, excludeAppointmentId);
}

export async function getLeadPublicTourSchedulingUrlAction(leadId: string): Promise<string | null> {
  try {
    return await getLeadPublicTourSchedulingUrl(leadId);
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message.includes("TOUR_ORIGIN_SIGNING_SECRET")) {
      console.error("TOUR_ORIGIN_SIGNING_SECRET is not configured.");
      return null;
    }
    throw err;
  }
}

export async function scheduleTourAction(leadId: string, slotStart: string, notes?: string): Promise<CoordinatorTourResult> {
  const result = await scheduleTourForLead(leadId, slotStart, notes);
  if (result.ok) {
    revalidateLead(leadId);
    void refreshLeadScore(leadId).catch(() => {});
  }
  return result;
}

export async function rescheduleTourAction(appointmentId: string, leadId: string, newSlotStart: string): Promise<CoordinatorTourResult> {
  const result = await rescheduleTour(appointmentId, newSlotStart);
  if (result.ok) revalidateLead(leadId);
  return result;
}

export async function getOccupyingToursForLeadAction(leadId: string) {
  return getOccupyingToursForLead(leadId);
}

/** Finish one occupying tour, then place the lead on the dropped Tour Completed column. */
export async function completeTourFromPipelineAction(
  leadId: string,
  appointmentId: string,
  stageKeyOrId: string,
): Promise<LeadActionResult> {
  const occupying = await getOccupyingToursForLead(leadId);
  if (!occupying.ok) return { ok: false, message: occupying.message };
  const match = occupying.tours.find((tour) => tour.id === appointmentId);
  if (!match) {
    return { ok: false, message: "That tour is no longer scheduled." };
  }
  if (occupying.tours.length !== 1) {
    return { ok: false, message: "Complete each tour from the lead or Tours page." };
  }
  const completed = await updateTourStatus(appointmentId, "completed");
  if (!completed.ok) return { ok: false, message: completed.error };
  const moved = await updateLeadPipelineStage(leadId, stageKeyOrId);
  revalidateLead(leadId);
  if (!moved.ok) {
    return {
      ok: false,
      message: moved.message ?? "The tour was marked completed, but the lead could not be moved.",
    };
  }
  void refreshLeadScore(leadId).catch(() => {});
  return { ok: true };
}

export async function updateTourStatusAction(
  appointmentId: string,
  leadId: string,
  status: "scheduled" | "confirmed" | "completed" | "cancelled" | "no_show",
  reason?: string,
  options?: {
    actualDate?: string;
    actualTime?: string;
    notes?: string | null;
    staffCorrection?: boolean;
  },
): Promise<SimpleTourResult> {
  const result = await updateTourStatus(appointmentId, status, reason, options);
  if (result.ok) revalidateLead(leadId);
  return result;
}

/** Send Confirmation Request — distinct from Mark as Confirmed (updateTourStatusAction above). Never changes status by itself. */
export async function requestTourConfirmationAction(appointmentId: string, leadId: string): Promise<SimpleTourResult> {
  const result = await requestTourConfirmation(appointmentId);
  if (result.ok) revalidateLead(leadId);
  return result;
}

export async function previewScheduleTourEmailAction(leadId: string, slotStart: string): Promise<TourSendPreviewResult> {
  return previewScheduleTourEmail(leadId, slotStart);
}

export async function previewRescheduleTourEmailAction(appointmentId: string, slotStart: string): Promise<TourSendPreviewResult> {
  return previewRescheduleTourEmail(appointmentId, slotStart);
}

export async function previewTourConfirmationRequestAction(appointmentId: string): Promise<TourSendPreviewResult> {
  return previewTourConfirmationRequestEmail(appointmentId);
}

export async function requestSmsConsentAction(leadId: string) {
  const { requestSmsConsentForLead } = await import("@/lib/communication/request-sms-consent");
  const result = await requestSmsConsentForLead(leadId);
  if (result.ok) revalidateLead(leadId);
  return result;
}

/** Email-based SMS consent request — does not grant consent until they opt in on the token page. */
export async function requestSmsConsentEmailAction(leadId: string) {
  const { requestSmsConsentEmailForLead } = await import("@/lib/communication/sms-consent-email");
  const result = await requestSmsConsentEmailForLead(leadId);
  if (result.ok) revalidateLead(leadId);
  return result;
}

export async function previewDeleteLeadAction(leadId: string) {
  const { previewDeleteLead } = await import("@/lib/records/delete-record");
  return previewDeleteLead(leadId);
}

export async function deleteLeadRecordAction(leadId: string) {
  const { deleteLeadRecord } = await import("@/lib/records/delete-record");
  const result = await deleteLeadRecord(leadId);
  if (result.ok) {
    revalidatePath("/leads");
    revalidatePath("/dashboard");
    revalidatePath("/tours");
    revalidatePath("/reporting");
    revalidatePath("/reporting/sales");
    revalidatePath("/reporting/bookings");
  }
  return result;
}

/** Relationship-level Archive — not Delete. History remains. */
export async function archiveLeadRelationshipAction(leadId: string) {
  const { archiveRelationship } = await import("@/lib/relationships/archive");
  const result = await archiveRelationship({ leadId });
  if (result.ok) {
    revalidatePath("/leads");
    revalidatePath(`/leads/${leadId}`);
    revalidatePath("/clients");
    revalidatePath("/dashboard");
    revalidatePath("/payments");
    revalidatePath("/tasks");
  }
  return result;
}

export async function restoreLeadRelationshipAction(leadId: string) {
  const { restoreRelationship } = await import("@/lib/relationships/archive");
  const result = await restoreRelationship({ leadId });
  if (result.ok) {
    revalidatePath("/leads");
    revalidatePath(`/leads/${leadId}`);
    revalidatePath("/clients");
    revalidatePath("/dashboard");
    revalidatePath("/payments");
    revalidatePath("/tasks");
  }
  return result;
}

export async function keepDuplicateSeparateAction(leadId: string) {
  const { keepDuplicateSeparate } = await import("@/lib/leads/duplicate-review");
  const result = await keepDuplicateSeparate(leadId);
  if (result.ok) {
    revalidatePath(`/leads/${leadId}`);
    revalidatePath("/leads");
  }
  return result;
}

export async function searchMergeLeadCandidatesAction(
  currentLeadId: string,
  query: string,
) {
  const { searchMergeLeadCandidates } = await import("@/lib/leads/merge");
  return searchMergeLeadCandidates(currentLeadId, query);
}

export async function previewMergeLeadsAction(
  leadAId: string,
  leadBId: string,
  primaryId?: string,
) {
  const { previewMergeLeads } = await import("@/lib/leads/merge");
  return previewMergeLeads(leadAId, leadBId, primaryId ? { primaryId } : undefined);
}

export async function confirmMergeLeadsAction(input: {
  primaryId: string;
  secondaryId: string;
  primaryUpdatedAt: string;
  secondaryUpdatedAt: string;
  fieldChoices: Record<string, string | string[] | null>;
  tourCancelIds: string[];
}) {
  const { confirmMergeLeads } = await import("@/lib/leads/merge");
  const result = await confirmMergeLeads({
    primaryId: input.primaryId,
    secondaryId: input.secondaryId,
    primaryUpdatedAt: input.primaryUpdatedAt,
    secondaryUpdatedAt: input.secondaryUpdatedAt,
    fieldChoices: input.fieldChoices,
    tourCancelIds: input.tourCancelIds,
  });
  if (result.ok) {
    revalidatePath(`/leads/${result.primaryId}`);
    revalidatePath(`/leads/${result.secondaryId}`);
    revalidatePath("/leads");
    revalidatePath("/tours");
    revalidatePath("/dashboard");
  }
  return result;
}
