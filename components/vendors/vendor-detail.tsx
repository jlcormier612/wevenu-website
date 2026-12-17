"use client";

import * as React from "react";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ExternalLink, Globe, Mail, Pencil, Phone, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";

import {
  deleteVendorAction,
  previewVendorInviteAction,
  reactivateVendorAction,
  sendVendorInviteAction,
} from "@/app/(app)/vendors/actions";
import { DocumentWorkspace } from "@/components/document-workspace/document-workspace";
import { VendorCategoryBadge } from "@/components/vendors/vendor-category-badge";
import { VendorConversationRollup } from "@/components/vendors/vendor-conversation-rollup";
import { VendorInvitePreviewOverlay } from "@/components/vendors/vendor-invite-preview-overlay";
import { VendorReviews } from "@/components/vendors/vendor-reviews";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatPhoneDisplay, toE164 } from "@/lib/sms/phone";
import type { VendorInviteEmailContent } from "@/lib/vendor-invites/preview";
import { formatTime } from "@/lib/vendors/constants";
import type { VendorReview, VendorWithEvents } from "@/lib/vendors/types";
import type { WorkspaceDocument } from "@/lib/document-workspace/types";
import type { VendorRollupConversation } from "@/lib/conversations/types";
import {
  INTERNAL_NOTES_PRIVACY_HINT,
  internalNotesLabel,
} from "@/lib/notes/internal-notes-copy";

export function VendorDetail({
  vendor, workspaceDocuments = [], pinnedDocumentKeys = [], reviews = [], conversations = [],
}: {
  vendor: VendorWithEvents; workspaceDocuments?: WorkspaceDocument[]; pinnedDocumentKeys?: string[]; reviews?: VendorReview[]; conversations?: VendorRollupConversation[];
}) {
  const router = useRouter();
  const [deletePending, startDelete] = React.useTransition();
  const [reactivatePending, startReactivate] = React.useTransition();
  const [inviteSent, setInviteSent] = React.useState(false);
  const [invitePending, startInvite] = React.useTransition();
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [preview, setPreview] = React.useState<VendorInviteEmailContent | null>(null);
  const isInactive = vendor.status === "inactive";

  function closeInvitePreview() {
    if (invitePending) return;
    setPreviewOpen(false);
    setPreview(null);
    setPreviewLoading(false);
  }

  async function openInvitePreview() {
    if (previewLoading || invitePending || inviteSent) return;
    setPreviewLoading(true);
    setPreview(null);
    setPreviewOpen(true);
    const result = await previewVendorInviteAction(vendor.id);
    setPreviewLoading(false);
    if (!result.ok) {
      setPreviewOpen(false);
      toast.error(result.message ?? "Could not prepare invite preview.");
      return;
    }
    setPreview(result.preview);
  }

  function confirmSendInvite() {
    if (!preview || invitePending || inviteSent) return;
    startInvite(async () => {
      const result = await sendVendorInviteAction(vendor.id);
      if (result.ok) {
        toast.success("Invite sent to " + vendor.email + ".");
        setInviteSent(true);
        setPreviewOpen(false);
        setPreview(null);
      } else {
        toast.error(result.message ?? "Could not send invite.");
      }
    });
  }

  function handleDelete() {
    if (!confirm(`Mark ${vendor.businessName} as inactive? You can reactivate them any time.`)) return;
    startDelete(async () => {
      const result = await deleteVendorAction(vendor.id);
      if (result.ok) { toast.success("Vendor marked inactive."); router.refresh(); }
      else toast.error(result.message ?? "Could not update vendor.");
    });
  }

  function handleReactivate() {
    startReactivate(async () => {
      const result = await reactivateVendorAction(vendor.id);
      if (result.ok) { toast.success("Vendor reactivated."); router.refresh(); }
      else toast.error(result.message ?? "Could not reactivate vendor.");
    });
  }

  return (
    <div className="space-y-6">
      {isInactive && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 px-4 py-3">
          <p className="text-sm text-muted-foreground">This vendor is marked inactive — hidden from your directory and clients&rsquo; portals.</p>
          <Button type="button" size="sm" variant="outline" onClick={handleReactivate} disabled={reactivatePending}>
            {reactivatePending ? "Reactivating…" : "Reactivate"}
          </Button>
        </div>
      )}
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground"
            render={<Link href="/vendors" />}>
            <ArrowLeft className="mr-1 h-3.5 w-3.5" /> Vendors
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-heading text-2xl font-medium text-heading">{vendor.businessName}</h1>
            {vendor.isPreferred && (
              <Badge variant="default" className="gap-1">
                <Star className="h-3 w-3" /> Preferred
              </Badge>
            )}
          </div>
          <VendorCategoryBadge category={vendor.category} />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {vendor.email && !vendor.isClaimed && (
            <Button
              variant="outline"
              size="sm"
              onClick={openInvitePreview}
              disabled={previewLoading || invitePending || inviteSent}
              title="Preview the Vendor Portal invitation before it sends — separate from assigning them to a specific event."
              data-testid="open-vendor-invite-preview"
            >
              <Mail className="mr-1 h-3.5 w-3.5" />
              {inviteSent
                ? "Invite Sent"
                : previewLoading
                  ? "Preparing…"
                  : invitePending
                    ? "Sending…"
                    : "Send Invite"}
            </Button>
          )}
          <Button variant="outline" size="sm" render={<Link href={`/vendors/${vendor.id}/edit`} />}>
            <Pencil className="mr-1 h-3.5 w-3.5" /> Edit
          </Button>
          {!isInactive && (
            <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive"
              onClick={handleDelete} disabled={deletePending}>
              <Trash2 className="mr-1 h-3.5 w-3.5" />
              {deletePending ? "Updating…" : "Mark Inactive"}
            </Button>
          )}
        </div>
      </div>

      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="conversations">
            Conversations
            {conversations.length > 0 && <span className="ml-1 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">{conversations.length}</span>}
          </TabsTrigger>
          <TabsTrigger value="reviews">
            Reviews
            {reviews.length > 0 && <span className="ml-1 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">{reviews.length}</span>}
          </TabsTrigger>
          <TabsTrigger value="documents">
            Documents
            {workspaceDocuments.length > 0 && <span className="ml-1 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">{workspaceDocuments.length}</span>}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Contact info */}
        <Card>
          <CardHeader><CardTitle className="text-base">Contact information</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {/* Website URL — primary, shown prominently before other contact fields */}
            {vendor.websiteUrl && (
              <a
                href={vendor.websiteUrl.startsWith("http") ? vendor.websiteUrl : `https://${vendor.websiteUrl}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-4 py-2.5 text-sm font-medium text-primary hover:border-primary/40 hover:bg-muted/60 transition-colors"
              >
                <Globe className="h-4 w-4 shrink-0" />
                <span className="truncate">{vendor.websiteUrl}</span>
                <ExternalLink className="ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              </a>
            )}
            {[
              { icon: Mail, label: "Email", value: vendor.email, href: vendor.email ? `mailto:${vendor.email}` : null },
              { icon: Phone, label: "Phone", value: vendor.phone ? formatPhoneDisplay(vendor.phone) : vendor.phone, href: vendor.phone ? `tel:${toE164(vendor.phone) ?? vendor.phone}` : null },
            ].map(({ icon: Icon, label, value, href }) =>
              value ? (
                <div key={label} className="flex items-start gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground mt-0.5">
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <p className="text-xs text-muted-foreground">{label}</p>
                    {href ? (
                      <a href={href} className="text-sm font-medium text-primary hover:underline" target="_blank" rel="noopener noreferrer">{value}</a>
                    ) : (
                      <p className="text-sm font-medium text-foreground">{value}</p>
                    )}
                  </div>
                </div>
              ) : null,
            )}
            {vendor.contactName && (
              <div>
                <p className="text-xs text-muted-foreground">Primary contact</p>
                <p className="text-sm font-medium text-foreground">{vendor.contactName}</p>
              </div>
            )}
            {/* Social media links */}
            {[
              { label: "Instagram", value: vendor.instagramUrl },
              { label: "Facebook",  value: vendor.facebookUrl  },
              { label: "Pinterest", value: vendor.pinterestUrl },
              { label: "TikTok",   value: vendor.tiktokUrl    },
            ].filter((s) => s.value).map(({ label, value }) => {
              const href = value!.startsWith("http") ? value! : `https://${value}`;
              return (
                <div key={label} className="flex items-start gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground mt-0.5">
                    <ExternalLink className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <p className="text-xs text-muted-foreground">{label}</p>
                    <a href={href} target="_blank" rel="noopener noreferrer"
                      className="text-sm font-medium text-primary hover:underline break-all">
                      {value}
                    </a>
                  </div>
                </div>
              );
            })}
            {!vendor.websiteUrl && !vendor.email && !vendor.phone && !vendor.contactName && !vendor.instagramUrl && (
              <p className="text-sm text-muted-foreground">No contact details recorded.</p>
            )}
          </CardContent>
        </Card>

        {/* Notes + special pricing */}
        {(vendor.notes || vendor.specialPricingNote) && (
          <Card>
            <CardHeader><CardTitle className="text-base">Your relationship with this vendor</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {vendor.specialPricingNote && (
                <div>
                  <p className="text-xs text-muted-foreground">Special pricing / promotion</p>
                  <p className="text-sm font-medium text-foreground">{vendor.specialPricingNote}</p>
                </div>
              )}
              {vendor.notes && (
                <div>
                  <p className="text-xs text-muted-foreground">{internalNotesLabel("vendor")}</p>
                  <p className="text-[11px] text-muted-foreground">{INTERNAL_NOTES_PRIVACY_HINT}</p>
                  <p className="whitespace-pre-wrap text-sm text-foreground">{vendor.notes}</p>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {/* Event history */}
      {vendor.assignments.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Event history</CardTitle></CardHeader>
          <CardContent>
            <div className="divide-y divide-border">
              {vendor.assignments.map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0 flex-1">
                    <Link href={`/events/${a.eventId}`} className="text-sm font-medium text-foreground hover:text-primary">
                      {a.eventName}
                    </Link>
                    {a.eventDate && (
                      <p className="text-xs text-muted-foreground">{formatDate(a.eventDate)}</p>
                    )}
                  </div>
                  {a.arrivalTime && (
                    <p className="shrink-0 text-xs text-muted-foreground">
                      Arrival {formatTime(a.arrivalTime)}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
        </TabsContent>

        <TabsContent value="conversations">
          <VendorConversationRollup conversations={conversations} />
        </TabsContent>

        <TabsContent value="reviews">
          <VendorReviews vendorId={vendor.id} reviews={reviews} events={vendor.assignments} />
        </TabsContent>

        <TabsContent value="documents">
          <DocumentWorkspace
            title="Documents"
            description="Contracts, insurance certificates, menus, and other vendor files."
            documents={workspaceDocuments}
            initialPinnedKeys={pinnedDocumentKeys}
            uploadTarget={{ entityType: "vendor", entityId: vendor.id, venueId: vendor.venueId }}
          />
        </TabsContent>
      </Tabs>

      <VendorInvitePreviewOverlay
        open={previewOpen}
        preview={preview}
        sending={invitePending}
        onBack={closeInvitePreview}
        onConfirmSend={confirmSendInvite}
      />
    </div>
  );
}

function formatDate(iso: string | null): string {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return new Date(Number(y), Number(m) - 1, Number(d)).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric",
  });
}
