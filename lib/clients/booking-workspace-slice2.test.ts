/**
 * Phase 3 Performance — Slice 2: Client Workspace serial-barrier collapse.
 *
 * Wave 7A: booked data graph lives in booked-workspace-detail.tsx (single
 * Suspense island). Page keeps auth, celebration, and identity shell.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

const page = readFileSync(resolve("app/(app)/clients/[id]/page.tsx"), "utf8");
const detail = readFileSync(resolve("app/(app)/clients/[id]/booked-workspace-detail.tsx"), "utf8");

function bookedBranch(src: string): string {
  const start = src.indexOf("// Slice 2 — collapse the Wave A → Wave B serial barrier.");
  assert.ok(start > 0, "booked branch start");
  const end = src.indexOf("return (", start);
  assert.ok(end > start, "booked branch return");
  return src.slice(start, end);
}

function unbookedBranch(src: string): string {
  const start = src.indexOf("if (!client.linkedEventId)");
  assert.ok(start > 0, "unbooked branch start");
  // Booked path continues after the unbooked early-return block.
  const end = src.indexOf("resolveClientWorkspaceEventId", start);
  assert.ok(end > start, "unbooked branch end");
  return src.slice(start, end);
}

describe("Slice 2 — booked path pipelines dependents off parents", () => {
  const booked = bookedBranch(detail);

  it("documents Slice 2 pipelining (no Wave A → Wave B barrier)", () => {
    assert.match(booked, /Slice 2/);
    assert.doesNotMatch(booked, /Wave B — only calls that require Wave A outputs/);
    assert.match(booked, /invoiceLineMarkersPromise/);
    assert.match(booked, /activityListsPromise/);
    assert.match(booked, /requestsByIdsPromise/);
    assert.match(booked, /taskContactsPromise/);
    assert.match(booked, /clientChoicesRawPromise/);
    assert.match(booked, /teamMembersPromise/);
    assert.match(booked, /contextualObservationsPromise/);
  });

  it("keeps invoice-id → line-marker dependency via parent.then", () => {
    assert.match(booked, /eventInvoicesPromise\.then/);
    assert.match(booked, /getInvoiceLineMarkers\(eventInvoices\.map/);
    const markersFromScoped = booked.indexOf(
      "getInvoiceLineMarkers(eventInvoices.map((inv) => inv.id))",
    );
    const scopedIdx = booked.indexOf("getInvoicesForClientOrEvent(id, eventId)");
    assert.ok(scopedIdx > 0 && markersFromScoped > scopedIdx);
  });

  it("keeps choice-list → getClientChoices dependency via parent.then", () => {
    assert.match(booked, /clientChoicesListPromise\.then/);
    assert.match(booked, /list\.map\(\(c\) => getClientChoices\(c\.id\)\)/);
  });

  it("keeps task staff ids → contacts and request ids → requestsByIds via parent.then", () => {
    assert.match(booked, /eventTasksPromise\.then/);
    assert.match(booked, /getTaskContactsByStaffIds\(eventTasks\.map/);
    assert.match(booked, /getRequestsByIds\(requestIds\)/);
  });

  it("moves getAssignableTeamMembers onto venuePromise (not after full independent batch)", () => {
    assert.match(booked, /teamMembersPromise = venuePromise\.then/);
    assert.match(booked, /getAssignableTeamMembers\(v\.id\)/);
  });

  it("pipelines Luv observations off venue + filtered contracts without changing call shape", () => {
    assert.match(booked, /getContextualObservationsForRecord\(venue\.id, venue\.timezone/);
    assert.match(booked, /contractIds: contracts\.map\(\(c\) => c\.id\)/);
  });

  it("keeps conversation id → messages as an inner serial chain", () => {
    assert.match(booked, /getConversationIdForRelationship/);
    assert.match(booked, /getConversation\(conversationId\)/);
    assert.match(booked, /inner serial only/);
  });

  it("removes duplicate clients contact select; uses cached getClient fields", () => {
    assert.doesNotMatch(booked, /\.from\("clients"\)\.select\("email, phone, partner_email/);
    assert.doesNotMatch(booked, /clientContactRow/);
    assert.match(booked, /const coupleEmail = client\.email/);
    assert.match(booked, /phone: client\.phone/);
    assert.match(booked, /partnerEmail: client\.partnerEmail/);
  });

  it("does not serial-await createClient before the Promise.all batch", () => {
    const createIdx = booked.indexOf("const supabase = await createClient()");
    assert.ok(createIdx > 0);
    assert.ok(booked.lastIndexOf("leadExtrasPromise", createIdx) > 0);
    assert.ok(booked.indexOf("const eventInvoicesPromise") < createIdx);
  });

  it("keeps celebration redirect before deferred workspace reads (parallel with getEvent)", () => {
    const gate = readFileSync(
      resolve("app/(app)/clients/[id]/booked-identity-gate.tsx"),
      "utf8",
    );
    const resolveAt = page.indexOf("const eventId = resolveClientWorkspaceEventId");
    const gateAt = page.indexOf("<BookedIdentityGate");
    const celeb = gate.indexOf("bookingCelebrationPending");
    const deferred = gate.indexOf("<BookedWorkspaceDetail");
    assert.ok(resolveAt > 0 && gateAt > resolveAt);
    assert.ok(celeb > 0 && deferred > celeb);
    assert.match(gate, /identity_celebration/);
    assert.match(gate, /const eventPromise = getEvent\(eventId\)/);
    assert.match(gate, /redirect\(`\/clients\/\$\{client\.id\}\/booked/);
  });

  it("still wires core workspace props into EventDetail", () => {
    const render = detail.slice(detail.lastIndexOf("<EventDetail"));
    for (const prop of [
      "contracts={contracts}",
      "invoices={eventInvoices}",
      "conversationMessages={conversationMessages}",
      "bookingJourney={bookingJourney}",
      "eventOrder={eventOrder}",
      "clientChoices={clientChoices}",
      "contextualObservations={contextualObservations}",
      "floorPlanCanEdit={floorPlanCanEdit}",
      "relationshipContact={relationshipContact}",
      "readinessSummary={readinessSummary}",
    ]) {
      assert.match(render, new RegExp(prop.replace(/[{}]/g, "\\$&")));
    }
  });
});

describe("Slice 2 — unbooked path parallelizes relationship photo", () => {
  const unbooked = unbookedBranch(page);

  it("folds getRelationshipPhotoForVenue into the unbooked Promise.all", () => {
    assert.match(unbooked, /getRelationshipPhotoForVenue\(client\.relationshipId\)/);
    assert.doesNotMatch(
      unbooked,
      /const photo = client\.relationshipId\s*\n\s*\? await getRelationshipPhotoForVenue/,
    );
  });
});
