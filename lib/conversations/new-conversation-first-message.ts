/**
 * First-message rules for New Conversation.
 * Recipient selection and the optional label stay as they are.
 * The venue chooses Portal, Email, or Text with the same outbound
 * channel rules as the existing conversation composer.
 * Sending requires at least one recipient, nonblank text, and a ready
 * channel (email also needs a subject).
 * A retry of the same recipients, label, channel, and text reuses the
 * conversation created in the last few minutes instead of opening a
 * second thread.
 */

import {
  isOutboundChannel,
  type OutboundChannel,
} from "@/lib/conversations/channels";

export function canSendFirstMessage(recipientCount: number, body: string): boolean {
  return recipientCount > 0 && body.trim().length > 0;
}

export function canSendFirstMessageOnChannel(input: {
  recipientCount: number;
  body: string;
  channel: string;
  emailSubject?: string;
  emailReady: boolean;
  smsProvisioned: boolean;
}): boolean {
  if (!canSendFirstMessage(input.recipientCount, input.body)) return false;
  if (!isOutboundChannel(input.channel)) return false;
  if (input.channel === "email") {
    if (!input.emailReady) return false;
    if (!input.emailSubject?.trim()) return false;
  }
  if (input.channel === "sms" && !input.smsProvisioned) return false;
  return true;
}

export type SelectedFirstMessageCandidate = {
  id: string;
  title: string;
  participantKeys: string[];
  messages: Array<{ id: string; body: string; channel: string }>;
};

export type SelectedFirstMessageRetry =
  | { kind: "already_sent"; conversationId: string; messageId: string }
  | { kind: "send_into"; conversationId: string }
  | { kind: "create" };

export function sameParticipantSet(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;
  const a = [...left].sort();
  const b = [...right].sort();
  return a.every((key, index) => key === b[index]);
}

export function resolveSelectedFirstMessageRetry(input: {
  candidates: SelectedFirstMessageCandidate[];
  title: string;
  participantKeys: string[];
  body: string;
  channel: OutboundChannel;
}): SelectedFirstMessageRetry {
  const title = input.title.trim();
  const body = input.body.trim();
  const matches = input.candidates.filter(
    (candidate) =>
      candidate.title.trim() === title
      && sameParticipantSet(candidate.participantKeys, input.participantKeys),
  );
  const sent = matches.find((candidate) =>
    candidate.messages.some(
      (message) =>
        message.body.trim() === body
        && message.channel === input.channel,
    ),
  );
  if (sent) {
    const message = sent.messages.find(
      (row) => row.body.trim() === body && row.channel === input.channel,
    )!;
    return { kind: "already_sent", conversationId: sent.id, messageId: message.id };
  }
  const empty = matches.find((candidate) => candidate.messages.length === 0);
  if (empty) return { kind: "send_into", conversationId: empty.id };
  return { kind: "create" };
}
