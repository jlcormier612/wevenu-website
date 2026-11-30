/**
 * Staff authorization for conversations — founder amendment 2026-11-29.
 *
 * Do NOT grant every venue staff member automatic access to all private threads.
 * Owners and administrative oversight titles retain legitimate oversight.
 * Ordinary staff need assignment / explicit participation / relationship assignment.
 */

import type { AccessTitle } from "@/lib/authorization/types";
import { AUDIENCE_RELATIONSHIP_SHARED, type ConversationAudienceMode } from "@/lib/conversations/audience";

export type StaffConversationActor = {
  staffId: string;
  isOwner: boolean;
  accessTitle: AccessTitle | string;
  /** Accepted + active (callers must filter pending/inactive before calling). */
  isEligible: boolean;
  hasMessagingView: boolean;
  hasMessagingSend: boolean;
};

export type ConversationStaffAccessFacts = {
  audienceMode: ConversationAudienceMode | string | null;
  assignedStaffId: string | null;
  /** Active venue_staff participant rows on this conversation. */
  staffParticipantIds: readonly string[];
  /** Lead/client/event assigned_staff_id values on the relationship. */
  relationshipAssignedStaffIds: readonly string[];
};

/** Administrative oversight — not ordinary coordinator/staff. */
export function hasConversationAdministrativeOversight(actor: StaffConversationActor): boolean {
  if (!actor.isEligible) return false;
  if (actor.isOwner) return true;
  const title = String(actor.accessTitle);
  return title === "administrator" || title === "manager";
}

function isOperationallyAssigned(
  actor: StaffConversationActor,
  facts: ConversationStaffAccessFacts,
): boolean {
  if (facts.assignedStaffId && facts.assignedStaffId === actor.staffId) return true;
  if (facts.staffParticipantIds.includes(actor.staffId)) return true;
  if (facts.relationshipAssignedStaffIds.includes(actor.staffId)) return true;
  return false;
}

/**
 * Can this staff member read this conversation?
 * Shared: messaging.view + eligible (existing venue messaging).
 * Selected: oversight OR operational assignment/participation.
 */
export function staffMayViewConversation(
  actor: StaffConversationActor,
  facts: ConversationStaffAccessFacts,
): boolean {
  if (!actor.isEligible || !actor.hasMessagingView) return false;

  const mode = facts.audienceMode ?? AUDIENCE_RELATIONSHIP_SHARED;
  if (mode === AUDIENCE_RELATIONSHIP_SHARED || mode === null) {
    return true;
  }

  // selected_participants
  if (hasConversationAdministrativeOversight(actor)) return true;
  return isOperationallyAssigned(actor, facts);
}

export function staffMaySendInConversation(
  actor: StaffConversationActor,
  facts: ConversationStaffAccessFacts,
): boolean {
  if (!actor.hasMessagingSend) return false;
  return staffMayViewConversation(actor, facts);
}

export function staffMayManageParticipants(
  actor: StaffConversationActor,
  facts: ConversationStaffAccessFacts,
): boolean {
  if (!staffMaySendInConversation(actor, facts)) return false;
  // Creating/editing selected audiences: oversight or conversation assignee / participant
  if (hasConversationAdministrativeOversight(actor)) return true;
  return isOperationallyAssigned(actor, facts)
    || facts.audienceMode === AUDIENCE_RELATIONSHIP_SHARED;
}
