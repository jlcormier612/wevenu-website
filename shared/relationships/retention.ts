/**
 * Archive and permanent delete for internal CRM relationships.
 *
 * Archive keeps the relationship and its history, and marks it out of active views.
 * Permanent delete removes the relationship and CRM-only children. It refuses when
 * the record is linked to billing, a product workspace, or other protected data.
 */

import { randomUUID } from "crypto";

import { withLiveStore } from "./store";
import type {
  LiveRelationshipStore,
  Relationship,
  SupportInboxItem,
} from "./types";

export type RetentionResult =
  | {
      ok: true;
      relationshipId: string;
      archivedAt: string | null;
      removed?: {
        timeline: number;
        communications: number;
        walkthroughs: number;
        tasks: number;
        notifications: number;
        supportInbox: number;
      };
    }
  | { ok: false; code: "not_found" | "blocked"; message: string };

export function isArchivedRelationship(
  relationship: { archivedAt?: string | null } | null | undefined,
): boolean {
  return Boolean(relationship?.archivedAt && String(relationship.archivedAt).trim());
}

function hasText(value: string | null | undefined): boolean {
  return Boolean(value && value.trim());
}

function supportItemIsProtected(item: SupportInboxItem, relationshipId: string): boolean {
  if (item.relatedRelationshipId !== relationshipId) return false;
  return Boolean(item.productFeedbackId?.trim() || item.relatedVenueId?.trim());
}

/**
 * Reasons permanent deletion (and archive) must stop.
 * Empty means the relationship is CRM-only and safe to archive or delete.
 */
export function relationshipDeletionBlockers(
  relationship: Relationship,
  store: Pick<LiveRelationshipStore, "subscriptions" | "supportInboxItems">,
): string[] {
  const reasons: string[] = [];
  const id = relationship.id;

  if (hasText(relationship.stripeCustomerId) || hasText(relationship.stripeSubscriptionId)) {
    reasons.push(
      "This relationship is linked to a Stripe customer or subscription. Those billing records are not deleted from here.",
    );
  }
  if (hasText(relationship.stripeCheckoutSessionId)) {
    reasons.push(
      "This relationship is linked to a Stripe checkout. That payment record stays in Stripe and blocks deletion.",
    );
  }
  if (hasText(relationship.subscribedAt)) {
    reasons.push("This relationship has a subscription and stays in customer records.");
  }
  if (
    relationship.paymentStatus &&
    relationship.paymentStatus !== "none"
  ) {
    reasons.push("This relationship has payment history and cannot be permanently deleted.");
  }
  if (relationship.dunning) {
    reasons.push("This relationship has billing follow-up history and cannot be permanently deleted.");
  }
  if (relationship.accessDisabled) {
    reasons.push("Product access has been changed for this relationship. Deletion is blocked.");
  }
  if (hasText(relationship.activationToken) || hasText(relationship.activationCompletedAt)) {
    reasons.push(
      "This relationship has an account activation, so it is not an invalid prospect.",
    );
  }

  const sync = relationship.productSync;
  if (sync) {
    const linked = [
      sync.venueId,
      sync.workspaceId,
      sync.websiteId,
      sync.subscriptionId,
      sync.ownerAccountId,
      sync.onboardingId,
    ].some((value) => hasText(value));
    const stepResource = (sync.steps ?? []).some((step) => hasText(step.resourceId));
    if (linked || stepResource) {
      reasons.push(
        "This relationship is linked to a customer workspace or other product record. Those records are not deleted.",
      );
    } else if (sync.status && sync.status !== "idle" && sync.status !== "failed") {
      reasons.push("Product setup has started for this relationship. Deletion is blocked.");
    }
  }

  if (
    (relationship.openFeedbackItems ?? []).some((item) => hasText(item.productFeedbackId))
  ) {
    reasons.push(
      "This relationship has product feedback that belongs to the customer workspace. Deletion is blocked.",
    );
  }

  if ((store.subscriptions ?? []).some((row) => row.relationshipId === id)) {
    reasons.push(
      "This relationship has a subscription record. Billing history is left unchanged, and deletion is blocked.",
    );
  }

  if ((store.supportInboxItems ?? []).some((item) => supportItemIsProtected(item, id))) {
    reasons.push(
      "This relationship is tied to a product support item. That support record is left unchanged, and deletion is blocked.",
    );
  }

  return reasons;
}

function eventId(): string {
  return `evt_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

export async function archiveRelationship(
  relationshipId: string,
  actorId?: string | null,
): Promise<RetentionResult> {
  const id = relationshipId.trim();
  const { result } = await withLiveStore((store) => {
    const relationship = store.relationships.find((row) => row.id === id);
    if (!relationship) {
      return { ok: false, code: "not_found", message: "Relationship not found." } as RetentionResult;
    }
    const blockers = relationshipDeletionBlockers(relationship, store);
    if (blockers.length) {
      return {
        ok: false,
        code: "blocked",
        message: blockers[0],
      } as RetentionResult;
    }
    if (isArchivedRelationship(relationship)) {
      return {
        ok: true,
        relationshipId: id,
        archivedAt: relationship.archivedAt ?? null,
      } as RetentionResult;
    }
    const now = new Date().toISOString();
    relationship.archivedAt = now;
    relationship.updatedAt = now;
    store.timelineEvents.push({
      id: eventId(),
      relationshipId: id,
      type: "relationship_archived",
      title: "Archived",
      body: "Removed from active pipeline views. History was kept.",
      occurredAt: now,
      actorId: actorId?.trim() || undefined,
    });
    return { ok: true, relationshipId: id, archivedAt: now } as RetentionResult;
  });
  return result;
}

export async function restoreRelationship(
  relationshipId: string,
  actorId?: string | null,
): Promise<RetentionResult> {
  const id = relationshipId.trim();
  const { result } = await withLiveStore((store) => {
    const relationship = store.relationships.find((row) => row.id === id);
    if (!relationship) {
      return { ok: false, code: "not_found", message: "Relationship not found." } as RetentionResult;
    }
    if (!isArchivedRelationship(relationship)) {
      return { ok: true, relationshipId: id, archivedAt: null } as RetentionResult;
    }
    const now = new Date().toISOString();
    relationship.archivedAt = null;
    relationship.updatedAt = now;
    store.timelineEvents.push({
      id: eventId(),
      relationshipId: id,
      type: "relationship_restored",
      title: "Restored",
      body: "Returned to active pipeline views.",
      occurredAt: now,
      actorId: actorId?.trim() || undefined,
    });
    return { ok: true, relationshipId: id, archivedAt: null } as RetentionResult;
  });
  return result;
}

export async function permanentlyDeleteRelationship(
  relationshipId: string,
): Promise<RetentionResult> {
  const id = relationshipId.trim();
  const { result } = await withLiveStore((store) => {
    const relationship = store.relationships.find((row) => row.id === id);
    if (!relationship) {
      return { ok: false, code: "not_found", message: "Relationship not found." } as RetentionResult;
    }
    const blockers = relationshipDeletionBlockers(relationship, store);
    if (blockers.length) {
      return { ok: false, code: "blocked", message: blockers[0] } as RetentionResult;
    }

    const removed = {
      timeline: store.timelineEvents.filter((row) => row.relationshipId === id).length,
      communications: store.communications.filter((row) => row.relationshipId === id).length,
      walkthroughs: store.walkthroughs.filter((row) => row.relationshipId === id).length,
      tasks: (store.tasks ?? []).filter((row) => row.relationshipId === id).length,
      notifications: store.notifications.filter((row) => row.relationshipId === id).length,
      supportInbox: (store.supportInboxItems ?? []).filter(
        (row) => row.relatedRelationshipId === id,
      ).length,
    };

    store.relationships = store.relationships.filter((row) => row.id !== id);
    store.timelineEvents = store.timelineEvents.filter((row) => row.relationshipId !== id);
    store.communications = store.communications.filter((row) => row.relationshipId !== id);
    store.walkthroughs = store.walkthroughs.filter((row) => row.relationshipId !== id);
    store.tasks = (store.tasks ?? []).filter((row) => row.relationshipId !== id);
    store.notifications = store.notifications.filter((row) => row.relationshipId !== id);
    store.supportInboxItems = (store.supportInboxItems ?? []).filter(
      (row) => row.relatedRelationshipId !== id,
    );

    return { ok: true, relationshipId: id, archivedAt: null, removed } as RetentionResult;
  });
  return result;
}
