/**
 * First-message rules for New Conversation.
 * Recipient selection and the optional label stay as they are.
 * Sending requires at least one recipient and nonblank text.
 * A retry of the same recipients, label, and text reuses the conversation
 * created in the last few minutes instead of opening a second thread.
 */

export function canSendFirstMessage(recipientCount: number, body: string): boolean {
  return recipientCount > 0 && body.trim().length > 0;
}

export type SelectedFirstMessageCandidate = {
  id: string;
  title: string;
  participantKeys: string[];
  messages: Array<{ id: string; body: string }>;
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
}): SelectedFirstMessageRetry {
  const title = input.title.trim();
  const body = input.body.trim();
  const matches = input.candidates.filter(
    (candidate) =>
      candidate.title.trim() === title
      && sameParticipantSet(candidate.participantKeys, input.participantKeys),
  );
  const sent = matches.find((candidate) =>
    candidate.messages.some((message) => message.body.trim() === body),
  );
  if (sent) {
    const message = sent.messages.find((row) => row.body.trim() === body)!;
    return { kind: "already_sent", conversationId: sent.id, messageId: message.id };
  }
  const empty = matches.find((candidate) => candidate.messages.length === 0);
  if (empty) return { kind: "send_into", conversationId: empty.id };
  return { kind: "create" };
}
