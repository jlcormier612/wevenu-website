/**
 * Settings pointer for Post-Event Thank You (SEQ-04).
 * On/off and copy live only under Automations — no duplicate Settings switch
 * (that toggle was the same Automation status and caused confusion).
 */
import Link from "next/link";

import type { PostEventThankYouAutomation } from "@/lib/automation/service";

export function ReviewReferralNudgeSection({
  initialRule,
}: {
  initialRule: PostEventThankYouAutomation | null;
}) {
  if (!initialRule) {
    return (
      <p className="text-sm text-muted-foreground">
        Manage thank-you and review follow-up under{" "}
        <Link href="/communication/series" className="underline underline-offset-2">
          Automations
        </Link>
        . Look for Post-Event Thank You when it appears for your venue.
      </p>
    );
  }

  const href = `/communication/series/${initialRule.id}/edit`;
  const statusLabel = initialRule.enabled ? "on" : "off";

  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">
        After an event is marked complete, Hello to Cheers can send your{" "}
        <span className="font-medium text-heading">{initialRule.name}</span> message
        {initialRule.offsetDays === 1
          ? " 1 day later"
          : ` ${initialRule.offsetDays} days later`}
        . That Automation is currently <span className="font-medium text-heading">{statusLabel}</span>.
      </p>
      <p className="text-sm text-muted-foreground">
        Turn it on or off, and edit the message and timing, in{" "}
        <Link href={href} className="underline underline-offset-2">
          Automations
        </Link>
        .
      </p>
    </div>
  );
}
