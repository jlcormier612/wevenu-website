"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { resolveGuestCountChangeRequestAction } from "@/app/(app)/events/[id]/actions";
import { Button } from "@/components/ui/button";

export function GuestCountChangeRequestCard({
  eventId,
  request,
}: {
  eventId: string;
  request: {
    id: string;
    count: number;
    reason: string | null;
    requestedAt: string;
  };
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);

  async function resolve(approve: boolean) {
    setBusy(true);
    const result = await resolveGuestCountChangeRequestAction(eventId, request.id, approve);
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message ?? "Could not resolve this request.");
      return;
    }
    toast.success(approve ? "Guest count change approved." : "Guest count change denied.");
    router.refresh();
  }

  return (
    <div
      className="mt-3 rounded-lg border border-amber-300/80 bg-amber-50/80 p-3 space-y-2"
      data-testid="guest-count-change-request"
    >
      <p className="text-sm font-medium text-heading">Guest count change requested</p>
      <p className="text-sm text-foreground">
        Couple requested <strong>{request.count.toLocaleString()}</strong> guests
        {request.requestedAt
          ? ` on ${new Date(request.requestedAt).toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
            })}`
          : ""}
        .
      </p>
      {request.reason ? (
        <p className="text-xs text-muted-foreground">Reason: {request.reason}</p>
      ) : null}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button type="button" size="sm" disabled={busy} onClick={() => resolve(true)}>
          Approve
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => resolve(false)}>
          Deny
        </Button>
      </div>
    </div>
  );
}
