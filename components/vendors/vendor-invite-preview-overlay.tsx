"use client";

import { ArtifactReviewOverlay } from "@/components/artifacts/artifact-review-overlay";
import { Button } from "@/components/ui/button";
import {
  VENDOR_INVITE_ACCESS_WARNING,
  type VendorInviteEmailContent,
} from "@/lib/vendor-invites/preview";

/**
 * Prepare → preview → warn → confirm for Vendor Portal invitations.
 * Opening this must not send. Only the explicit primary action sends.
 */
export function VendorInvitePreviewOverlay({
  open,
  preview,
  sending,
  onBack,
  onConfirmSend,
}: {
  open: boolean;
  preview: VendorInviteEmailContent | null;
  sending: boolean;
  onBack: () => void;
  onConfirmSend: () => void;
}) {
  return (
    <ArtifactReviewOverlay
      open={open}
      eyebrow="Vendor Portal invitation"
      title="Preview and send"
      onBack={onBack}
      primary={
        <Button
          type="button"
          size="sm"
          disabled={sending || !preview}
          onClick={onConfirmSend}
          data-testid="confirm-send-vendor-invite"
        >
          {sending ? "Sending…" : "Send invitation"}
        </Button>
      }
    >
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-6" data-testid="vendor-invite-preview">
        <div
          className="rounded-lg border px-4 py-3 text-sm leading-relaxed"
          style={{ borderColor: "#D8A7AA60", background: "#FDF8F8", color: "#3D2F30" }}
          data-testid="vendor-invite-access-warning"
        >
          <p className="font-medium text-heading mb-1">Before you send</p>
          <p>{VENDOR_INVITE_ACCESS_WARNING}</p>
          <p className="mt-2 text-muted-foreground">
            Use Back to edit to return without sending.
          </p>
        </div>

        {preview ? (
          <div className="space-y-3 rounded-lg border border-border bg-background p-4 text-sm">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Vendor</p>
              <p className="text-foreground" data-testid="vendor-invite-preview-vendor">
                {preview.vendorName}
              </p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">To</p>
              <p className="text-foreground" data-testid="vendor-invite-preview-to">{preview.to}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Subject</p>
              <p className="font-medium text-heading" data-testid="vendor-invite-preview-subject">
                {preview.subject}
              </p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground mb-2">Email</p>
              <div
                className="overflow-hidden rounded-md border border-border bg-white"
                data-testid="vendor-invite-preview-html"
                dangerouslySetInnerHTML={{ __html: preview.html }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              The Claim My Vendor Profile button will use a personal invitation link generated when you send.
              Preview uses a stand-in link that does not invite anyone.
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Preparing preview…</p>
        )}
      </div>
    </ArtifactReviewOverlay>
  );
}
