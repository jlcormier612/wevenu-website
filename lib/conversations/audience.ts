/**
 * Conversation audience modes — private / selected-participant architecture.
 * Explicit conversation_participants are authoritative for client/contact visibility.
 */

export const AUDIENCE_RELATIONSHIP_SHARED = "relationship_shared" as const;
export const AUDIENCE_SELECTED_PARTICIPANTS = "selected_participants" as const;

export type ConversationAudienceMode =
  | typeof AUDIENCE_RELATIONSHIP_SHARED
  | typeof AUDIENCE_SELECTED_PARTICIPANTS;

export type ConversationParticipantType =
  | "venue_staff"
  | "lead_or_client"
  | "contact"
  | "vendor";

export type HistoryAccessPolicy = "from_add" | "shared_history" | "start_fresh";

/** Default when adding a participant — founder-approved. */
export const DEFAULT_HISTORY_ACCESS_ON_ADD: HistoryAccessPolicy = "start_fresh";

export type ConversationParticipantRef = {
  participantType: ConversationParticipantType;
  participantId: string;
};

export function isAudienceMode(value: string | null | undefined): value is ConversationAudienceMode {
  return value === AUDIENCE_RELATIONSHIP_SHARED || value === AUDIENCE_SELECTED_PARTICIPANTS;
}

export function audienceBadgeLabel(mode: ConversationAudienceMode): "Shared" | "Private" | "Selected" {
  if (mode === AUDIENCE_RELATIONSHIP_SHARED) return "Shared";
  return "Selected";
}

/** Private = selected with a single non-venue client/contact (UI convenience). */
export function isPrivateAudienceLabel(
  mode: ConversationAudienceMode,
  participantCountExcludingStaff: number,
): boolean {
  return mode === AUDIENCE_SELECTED_PARTICIPANTS && participantCountExcludingStaff <= 1;
}
