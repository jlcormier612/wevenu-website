"use server";

import { revalidatePath } from "next/cache";
import {
  inviteStaffMember,
  inviteRecordedOwner,
  recordOwnerMember,
  removeStaffMember,
  resendStaffInvitation,
  transferVenueOwnership,
  updateStaffAccess,
  updateStaffRole,
} from "@/lib/team/service";
import type {
  StaffAccessUpdate,
  StaffInviteInput,
  StaffInput,
  StaffRole,
  TeamActionResult,
} from "@/lib/team/types";
import type { AccessTitle } from "@/lib/authorization";
import { saveVenueContactRepresentation } from "@/lib/venue/service";

export async function inviteTeamMemberAction(
  input: StaffInviteInput | StaffInput,
): Promise<TeamActionResult> {
  const normalized: StaffInviteInput =
    "accessTitle" in input
      ? input
      : {
          name: input.name,
          email: input.email,
          accessTitle: legacyRoleToAccessTitle(input.role),
          isOwner: input.role === "owner",
        };
  const result = await inviteStaffMember(normalized);
  if ("ok" in result && result.ok) {
    revalidatePath("/settings/team");
    revalidatePath("/settings/business");
  }
  return result as TeamActionResult;
}

/** Record an Owner without sending an HTC invitation. */
export async function recordOwnerMemberAction(input: {
  name: string;
  email: string;
}): Promise<TeamActionResult> {
  const result = await recordOwnerMember(input);
  if ("ok" in result && result.ok) {
    revalidatePath("/settings/team");
    revalidatePath("/settings/business");
  }
  return result as TeamActionResult;
}

/** Invite or resend an Owner invitation (rotates token when already pending). */
export async function inviteRecordedOwnerAction(
  staffId: string,
): Promise<TeamActionResult> {
  const result = await inviteRecordedOwner(staffId);
  if ("ok" in result && result.ok) {
    revalidatePath("/settings/team");
    revalidatePath("/settings/business");
  }
  return result as TeamActionResult;
}

/** Resend a pending team-member invitation. */
export async function resendTeamInviteAction(
  staffId: string,
): Promise<TeamActionResult> {
  const result = await resendStaffInvitation(staffId);
  if ("ok" in result && result.ok) {
    revalidatePath("/settings/team");
    revalidatePath("/settings/business");
  }
  return result as TeamActionResult;
}

export async function removeTeamMemberAction(
  staffId: string,
): Promise<TeamActionResult> {
  const result = await removeStaffMember(staffId);
  if ("ok" in result && result.ok) {
    revalidatePath("/settings/team");
    revalidatePath("/settings/business");
  }
  return result as TeamActionResult;
}

export async function updateTeamMemberAccessAction(
  staffId: string,
  update: StaffAccessUpdate,
): Promise<TeamActionResult> {
  const result = await updateStaffAccess(staffId, update);
  if ("ok" in result && result.ok) {
    revalidatePath("/settings/team");
    revalidatePath("/settings/business");
  }
  return result as TeamActionResult;
}

/** @deprecated Prefer updateTeamMemberAccessAction */
export async function updateTeamMemberRoleAction(
  staffId: string,
  role: StaffRole,
): Promise<TeamActionResult> {
  const result = await updateStaffRole(staffId, role);
  if ("ok" in result && result.ok) {
    revalidatePath("/settings/team");
    revalidatePath("/settings/business");
  }
  return result as TeamActionResult;
}

export async function transferOwnershipAction(
  fromStaffId: string,
  toStaffId: string,
): Promise<TeamActionResult> {
  const result = await transferVenueOwnership(fromStaffId, toStaffId);
  if ("ok" in result && result.ok) {
    revalidatePath("/settings/team");
    revalidatePath("/settings/business");
  }
  return result as TeamActionResult;
}

export async function saveVenueRepresentationAction(input: {
  email: string;
  phone: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await saveVenueContactRepresentation(input);
  if (result.ok) {
    revalidatePath("/settings/team");
    revalidatePath("/settings/business");
  }
  return result;
}

function legacyRoleToAccessTitle(role: StaffRole): AccessTitle {
  if (role === "owner") return "administrator";
  return role;
}
