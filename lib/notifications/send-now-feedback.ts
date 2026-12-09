import type { ProcessResult } from "@/lib/notifications/types";

export type SendNowFeedback = {
  kind: "sent" | "failed_only" | "skipped" | "deferred" | "empty";
  message: string;
};

function n(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** Venue-owner copy for Settings → Send Now. Never treats skipped as sent. */
export function sendNowFeedback(result: ProcessResult): SendNowFeedback {
  const sent = result.sent ?? 0;
  const failed = result.failed ?? 0;
  const skipped = result.skipped ?? 0;
  const deferred = result.deferred ?? 0;
  const processed = result.processed ?? 0;

  if (sent > 0) {
    return {
      kind: "sent",
      message: `${n(sent, "reminder", "reminders")} sent.`,
    };
  }
  if (failed > 0 && skipped === 0 && deferred === 0) {
    return {
      kind: "failed_only",
      message: `${n(failed, "reminder", "reminders")} failed to send.`,
    };
  }
  if (skipped > 0) {
    return {
      kind: "skipped",
      message: "Checked due reminders — none could be sent. They were not eligible or were missing details.",
    };
  }
  if (deferred > 0) {
    return {
      kind: "deferred",
      message: "Nothing new was ready to send. Some reminders are waiting to retry.",
    };
  }
  if (processed > 0) {
    return {
      kind: "skipped",
      message: "Checked due reminders — none could be sent.",
    };
  }
  return {
    kind: "empty",
    message: "Nothing was due to send.",
  };
}
