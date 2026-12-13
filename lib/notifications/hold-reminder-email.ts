/**
 * Prospect-facing hold release reminder (Wave 1).
 * Venue staff uses create_venue_notification — not this helper.
 */
import { wrapConversationMessageHtml } from "@/lib/email/conversation-brand";
import {
  appendEmailSignatureText,
  type EmailVenueBrand,
} from "@/lib/email/venue-brand";

export function buildHoldReleaseProspectEmail(input: {
  brand: EmailVenueBrand;
  holdDateLabel: string;
  releaseDateLabel: string;
}): { subject: string; text: string; html: string } {
  const venueName = input.brand.name;
  const subject = `Your date hold at ${venueName} releases tomorrow`;
  const body =
    `Just a note that your hold covering ${input.holdDateLabel} at ${venueName} `
    + `is set to release on ${input.releaseDateLabel}. `
    + `If you'd like to move forward or need a little more time, reply to this email — `
    + `we're happy to help extend the hold when we can.`;
  return {
    subject,
    text: appendEmailSignatureText(body, input.brand),
    html: wrapConversationMessageHtml(input.brand, body),
  };
}
