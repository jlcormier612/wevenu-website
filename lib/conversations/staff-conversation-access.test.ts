import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  hasConversationAdministrativeOversight,
  staffMayManageParticipants,
  staffMaySendInConversation,
  staffMayViewConversation,
  type ConversationStaffAccessFacts,
  type StaffConversationActor,
} from "@/lib/conversations/staff-conversation-access";

function actor(partial: Partial<StaffConversationActor>): StaffConversationActor {
  return {
    staffId: "staff-1",
    isOwner: false,
    accessTitle: "coordinator",
    isEligible: true,
    hasMessagingView: true,
    hasMessagingSend: true,
    ...partial,
  };
}

const shared: ConversationStaffAccessFacts = {
  audienceMode: "relationship_shared",
  assignedStaffId: null,
  staffParticipantIds: [],
  relationshipAssignedStaffIds: [],
};

const selected: ConversationStaffAccessFacts = {
  audienceMode: "selected_participants",
  assignedStaffId: null,
  staffParticipantIds: [],
  relationshipAssignedStaffIds: [],
};

describe("staff conversation access (founder amendment)", () => {
  it("denies pending/inactive staff everywhere", () => {
    const a = actor({ isEligible: false });
    assert.equal(staffMayViewConversation(a, shared), false);
    assert.equal(staffMayViewConversation(a, selected), false);
  });

  it("allows ordinary staff on shared with messaging.view", () => {
    assert.equal(staffMayViewConversation(actor({ accessTitle: "staff" }), shared), true);
  });

  it("denies ordinary staff on private without assignment", () => {
    assert.equal(staffMayViewConversation(actor({ accessTitle: "staff" }), selected), false);
    assert.equal(staffMayViewConversation(actor({ accessTitle: "coordinator" }), selected), false);
  });

  it("allows assigned coordinator on private", () => {
    assert.equal(
      staffMayViewConversation(actor({ staffId: "coord-1", accessTitle: "coordinator" }), {
        ...selected,
        assignedStaffId: "coord-1",
      }),
      true,
    );
  });

  it("allows relationship-assigned staff on private", () => {
    assert.equal(
      staffMayViewConversation(actor({ staffId: "coord-2" }), {
        ...selected,
        relationshipAssignedStaffIds: ["coord-2"],
      }),
      true,
    );
  });

  it("allows explicit venue_staff participant on private", () => {
    assert.equal(
      staffMayViewConversation(actor({ staffId: "staff-9" }), {
        ...selected,
        staffParticipantIds: ["staff-9"],
      }),
      true,
    );
  });

  it("owner and administrator/manager have oversight of private", () => {
    assert.equal(hasConversationAdministrativeOversight(actor({ isOwner: true })), true);
    assert.equal(hasConversationAdministrativeOversight(actor({ accessTitle: "administrator" })), true);
    assert.equal(hasConversationAdministrativeOversight(actor({ accessTitle: "manager" })), true);
    assert.equal(hasConversationAdministrativeOversight(actor({ accessTitle: "coordinator" })), false);

    assert.equal(staffMayViewConversation(actor({ isOwner: true }), selected), true);
    assert.equal(staffMayViewConversation(actor({ accessTitle: "manager" }), selected), true);
  });

  it("send requires messaging.send in addition to view", () => {
    const viewOnly = actor({ hasMessagingSend: false, accessTitle: "manager" });
    assert.equal(staffMayViewConversation(viewOnly, selected), true);
    assert.equal(staffMaySendInConversation(viewOnly, selected), false);
  });

  it("participant management follows send + assignment/oversight", () => {
    assert.equal(staffMayManageParticipants(actor({ accessTitle: "staff" }), selected), false);
    assert.equal(
      staffMayManageParticipants(actor({ staffId: "s1" }), {
        ...selected,
        assignedStaffId: "s1",
      }),
      true,
    );
    assert.equal(staffMayManageParticipants(actor({ accessTitle: "staff" }), shared), true);
  });
});
