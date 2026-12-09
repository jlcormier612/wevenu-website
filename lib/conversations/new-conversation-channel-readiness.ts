/**
 * Channel availability for New Conversation before a thread exists.
 * Matches the existing conversation composer rules:
 * - Email is disabled when the venue cannot send email or no selected
 *   recipient has an address on file.
 * - Text is disabled only when the venue is not provisioned for SMS.
 * - Portal stays available.
 */

export type NewConversationChannelReadiness = {
  emailConfigured: boolean;
  smsProvisioned: boolean;
  sendingDisabled: boolean;
  hasPhone: boolean;
};

export function newConversationEmailReady(input: {
  readiness: NewConversationChannelReadiness;
  selectedHasEmail: boolean;
}): boolean {
  return (
    !input.readiness.sendingDisabled
    && input.readiness.emailConfigured
    && input.selectedHasEmail
  );
}

export function newConversationChannelDisabled(input: {
  channel: "email" | "sms" | "portal";
  emailReady: boolean;
  smsProvisioned: boolean;
}): boolean {
  if (input.channel === "email") return !input.emailReady;
  if (input.channel === "sms") return !input.smsProvisioned;
  return false;
}
