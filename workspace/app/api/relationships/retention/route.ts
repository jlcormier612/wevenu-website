import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";

import {
  archiveRelationship,
  loadLiveStore,
  permanentlyDeleteRelationship,
  relationshipDeletionBlockers,
  restoreRelationship,
} from "@shared/relationships";
import { getSalesOfferStore } from "@shared/pricing/sales-offer-store-access";
import {
  SALES_OFFER_DELETION_BLOCKED_MESSAGE,
  salesOfferBlocksPermanentDeletion,
} from "@shared/pricing/sales-offer-store";

import { removeProgram3RecordsForRelationship } from "@/lib/program3/store";
import { ensureProgram4Data, getCommissionLedgerSync } from "@/lib/program4/store";
import { requireWorkspaceStaff } from "@/lib/program4/session";

export const runtime = "nodejs";

type Action = "archive" | "restore" | "delete";

function revalidateRelationshipSurfaces(relationshipId: string) {
  revalidatePath("/sales");
  revalidatePath("/customer-success");
  revalidatePath("/today");
  revalidatePath("/tasks");
  revalidatePath("/walkthroughs");
  revalidatePath("/business");
  revalidatePath(`/relationships/${relationshipId}`);
}

/**
 * Archive, restore, or permanently delete one internal CRM relationship.
 * Authorization is edit_relationships on the acting staff member, not the button.
 */
export async function POST(request: Request) {
  const auth = await requireWorkspaceStaff("edit_relationships");
  if (!auth.ok) return auth.response;

  const body = (await request.json().catch(() => null)) as {
    action?: string;
    relationshipId?: string;
  } | null;
  const action = body?.action;
  const relationshipId = String(body?.relationshipId || "").trim();
  if (
    !relationshipId ||
    (action !== "archive" && action !== "restore" && action !== "delete")
  ) {
    return NextResponse.json(
      { ok: false, message: "Choose archive, restore, or delete." },
      { status: 400 },
    );
  }

  if (action === "delete") {
    await ensureProgram4Data();
    const store = await loadLiveStore();
    const relationship = store.relationships.find((row) => row.id === relationshipId);
    if (!relationship) {
      return NextResponse.json(
        { ok: false, code: "not_found", message: "Relationship not found." },
        { status: 404 },
      );
    }
    const blockers = relationshipDeletionBlockers(relationship, store);
    if (blockers.length) {
      return NextResponse.json(
        { ok: false, code: "blocked", message: blockers[0] },
        { status: 409 },
      );
    }
    if (getCommissionLedgerSync({ relationshipId }).length > 0) {
      return NextResponse.json(
        {
          ok: false,
          code: "blocked",
          message:
            "This relationship has commission history. Permanent deletion is blocked so financial records stay unchanged.",
        },
        { status: 409 },
      );
    }
    const offerStore = getSalesOfferStore();
    const existingOffers = await offerStore.listByRelationship(relationshipId);
    if (existingOffers.some((offer) => salesOfferBlocksPermanentDeletion(offer))) {
      return NextResponse.json(
        {
          ok: false,
          code: "blocked",
          message: SALES_OFFER_DELETION_BLOCKED_MESSAGE,
        },
        { status: 409 },
      );
    }
    await removeProgram3RecordsForRelationship(relationshipId);
    const offers = await offerStore.removeUnsentDraftsForRelationship(relationshipId);
    if (!offers.ok) {
      return NextResponse.json(
        { ok: false, code: "blocked", message: offers.message },
        { status: 409 },
      );
    }

    const result = await permanentlyDeleteRelationship(relationshipId);
    if (!result.ok) {
      return NextResponse.json(result, {
        status: result.code === "not_found" ? 404 : 409,
      });
    }
    revalidateRelationshipSurfaces(relationshipId);
    return NextResponse.json(result);
  }

  const result =
    action === "archive"
      ? await archiveRelationship(relationshipId, auth.actor.id)
      : await restoreRelationship(relationshipId, auth.actor.id);
  if (!result.ok) {
    return NextResponse.json(result, {
      status: result.code === "not_found" ? 404 : 409,
    });
  }
  revalidateRelationshipSurfaces(relationshipId);
  return NextResponse.json(result);
}
