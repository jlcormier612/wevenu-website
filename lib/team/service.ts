/**
 * Team management service. Server-only.
 * Authorization: Wave 1 access title + is_owner + capability_overrides.
 */
import {
  assertCanManageMember,
  hasCapability,
  overridesAfterTitleChange,
  type AccessTitle,
  type BasisTitle,
  type CapabilityOverrides,
} from "@/lib/authorization";
import {
  coerceAccessTitle,
  coerceBasisTitle,
  getActiveTeamActor,
  getActiveVenueMembership,
  requireCapability,
  requireOwner,
  rowToMembershipAccess,
} from "@/lib/authorization/membership";
import { createAdminClient } from "@/integrations/supabase/admin";
import { createClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured, publicAppOrigin } from "@/lib/env";
import { getCurrentVenue } from "@/lib/venue/service";
import { sendEmail } from "@/lib/email/send";
import {
  buildOwnerInviteHtml,
  buildOwnerInviteText,
  buildTeamInviteHtml,
  buildTeamInviteText,
} from "@/lib/email/team-invite";
import { recordEngagementEvent } from "@/lib/activation/service";
import {
  canSetupPurchaserEstablishOwners,
  getEnrollmentOwnershipForVenue,
} from "@/lib/onboarding/initial-ownership";
import { peekPendingInvitationEmail } from "@/lib/team/invitation-peek";
import type {
  StaffAccessUpdate,
  StaffInviteInput,
  StaffMember,
  StaffRole,
  TeamActionResult,
} from "./types";
import { staffEligibleForAssignment } from "./staff-eligibility";

function teamInviteAcceptUrl(inviteToken: string): string {
  return `${publicAppOrigin()}/join?token=${inviteToken}`;
}

async function deliverTeamInviteEmail(input: {
  to: string;
  memberName: string;
  venueName: string;
  acceptUrl: string;
  isOwnerInvite: boolean;
  accessTitleLabel?: string;
  administratorName?: string;
  venueId: string;
}): Promise<void> {
  if (input.isOwnerInvite) {
    await sendEmail({
      to: input.to,
      subject: `You're invited as an Owner of ${input.venueName} on Hello to Cheers`,
      text: buildOwnerInviteText({
        memberName: input.memberName,
        venueName: input.venueName,
        acceptUrl: input.acceptUrl,
        administratorName: input.administratorName ?? "Your team",
      }),
      html: buildOwnerInviteHtml({
        memberName: input.memberName,
        venueName: input.venueName,
        acceptUrl: input.acceptUrl,
        administratorName: input.administratorName ?? "Your team",
      }),
      category: "team_invite",
      priority: "critical",
      venueId: input.venueId,
    });
    return;
  }
  await sendEmail({
    to: input.to,
    subject: `You're invited to join ${input.venueName} on Hello to Cheers`,
    text: buildTeamInviteText({
      memberName: input.memberName,
      venueName: input.venueName,
      acceptUrl: input.acceptUrl,
      accessTitleLabel: input.accessTitleLabel ?? "staff",
    }),
    html: buildTeamInviteHtml({
      memberName: input.memberName,
      venueName: input.venueName,
      acceptUrl: input.acceptUrl,
      accessTitleLabel: input.accessTitleLabel ?? "staff",
    }),
    category: "team_invite",
    priority: "critical",
    venueId: input.venueId,
  });
}

function friendlyInviteIdentityError(message: string): string {
  if (/hq_operator_staff_identity_locked/i.test(message)) {
    return "This operator session cannot change ownership identity. Invite and resend are allowed; changing email or ownership is not.";
  }
  return message;
}

async function withVenue<T>(
  fn: (supabase: Awaited<ReturnType<typeof createClient>>, venueId: string) => Promise<T>,
): Promise<T | TeamActionResult> {
  if (!isSupabaseConfigured) return { ok: false, error: "Backend not configured." };
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, error: "No venue found." };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Session expired." };
  return fn(supabase, venue.id);
}

function parseOverrides(raw: unknown): CapabilityOverrides {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: CapabilityOverrides = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "boolean") {
      (out as Record<string, boolean>)[k] = v;
    }
  }
  return out;
}

function rowToStaffMember(row: Record<string, unknown>): StaffMember {
  const accessTitle = coerceAccessTitle(
    (row.access_title as string | null) ?? (row.role as string | null),
  );
  const titleBasis = row.title_basis
    ? coerceBasisTitle(accessTitle, String(row.title_basis))
    : accessTitle === "custom"
      ? null
      : (accessTitle as BasisTitle);
  return {
    id: row.id as string,
    venueId: row.venue_id as string,
    userId: row.user_id as string | null,
    role: row.role as StaffRole,
    name: row.full_name as string,
    email: row.email as string | null,
    jobTitle: (row.title as string | null) ?? null,
    isOwner: Boolean(row.is_owner),
    isActive: Boolean(row.is_active),
    accessTitle,
    titleBasis,
    capabilityOverrides: parseOverrides(row.capability_overrides),
    ownerInvitePending: Boolean(row.owner_invite_pending),
    inviteToken: row.invite_token as string | null,
    invitedByUserId: (row.invited_by as string | null) ?? null,
    invitedAt: row.invited_at as string | null,
    acceptedAt: row.accepted_at as string | null,
    lastActiveAt: (row.last_active_at ?? null) as string | null,
    createdAt: row.created_at as string,
  };
}

const STAFF_SELECT =
  "id, venue_id, user_id, role, full_name, email, title, is_owner, is_active, access_title, title_basis, capability_overrides, owner_invite_pending, invite_token, invited_by, invited_at, accepted_at, last_active_at, created_at";

export async function getCurrentStaffMember(venueId: string): Promise<StaffMember | null> {
  if (!isSupabaseConfigured) return null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase
    .from("venue_staff")
    .select(STAFF_SELECT)
    .eq("venue_id", venueId)
    .eq("user_id", user.id)
    .eq("is_active", true)
    .maybeSingle();
  return data ? rowToStaffMember(data as Record<string, unknown>) : null;
}

export async function getTeamMembers(venueId: string): Promise<StaffMember[]> {
  if (!isSupabaseConfigured) return [];
  const supabase = await createClient();
  const { data } = await supabase
    .from("venue_staff")
    .select(STAFF_SELECT)
    .eq("venue_id", venueId)
    .eq("is_active", true)
    .order("is_owner", { ascending: false })
    .order("full_name");
  return (data ?? []).map((row) => rowToStaffMember(row as Record<string, unknown>));
}

/** Active + accepted staff only — Sales owner / assignment pickers. */
export async function getAssignableTeamMembers(venueId: string): Promise<StaffMember[]> {
  const members = await getTeamMembers(venueId);
  return members.filter((m) =>
    staffEligibleForAssignment({
      isActive: m.isActive,
      acceptedAt: m.acceptedAt,
      userId: m.userId,
    }),
  );
}

/**
 * Resolve a persisted assignee name for display even when the row is inactive
 * or unaccepted (so pickers never fall back to a raw UUID label).
 */
export async function getStaffMemberNameById(
  venueId: string,
  staffId: string | null | undefined,
): Promise<string | null> {
  const id = staffId?.trim();
  if (!id) return null;
  if (!isSupabaseConfigured) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("venue_staff")
    .select("full_name")
    .eq("venue_id", venueId)
    .eq("id", id)
    .maybeSingle<{ full_name: string | null }>();
  const name = data?.full_name?.trim();
  return name || null;
}

async function findSameVenueCustomerEmailMatch(
  supabase: Awaited<ReturnType<typeof createClient>>,
  venueId: string,
  email: string,
): Promise<"lead" | "partner" | "client" | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized.includes("@")) return null;
  const { data: leadPrimary } = await supabase
    .from("leads")
    .select("id")
    .eq("venue_id", venueId)
    .ilike("email", normalized)
    .is("merged_into_lead_id", null)
    .limit(1)
    .maybeSingle();
  if (leadPrimary?.id) return "lead";
  const { data: leadPartner } = await supabase
    .from("leads")
    .select("id")
    .eq("venue_id", venueId)
    .ilike("partner_email", normalized)
    .is("merged_into_lead_id", null)
    .limit(1)
    .maybeSingle();
  if (leadPartner?.id) return "partner";
  const { data: client } = await supabase
    .from("clients")
    .select("id")
    .eq("venue_id", venueId)
    .ilike("email", normalized)
    .limit(1)
    .maybeSingle();
  if (client?.id) return "client";
  const { data: clientPartner } = await supabase
    .from("clients")
    .select("id")
    .eq("venue_id", venueId)
    .ilike("partner_email", normalized)
    .limit(1)
    .maybeSingle();
  if (clientPartner?.id) return "partner";
  return null;
}

async function findActiveStaffByEmail(
  supabase: Awaited<ReturnType<typeof createClient>>,
  venueId: string,
  email: string,
): Promise<StaffMember | null> {
  const { data } = await supabase
    .from("venue_staff")
    .select(STAFF_SELECT)
    .eq("venue_id", venueId)
    .eq("is_active", true)
    .eq("email", email.trim().toLowerCase())
    .maybeSingle();
  return data ? rowToStaffMember(data as Record<string, unknown>) : null;
}

/**
 * Promote an accepted team member (or the acting user) to Owner without
 * creating an invitation. Ownership ≠ invitation.
 */
async function promoteAcceptedMemberToOwner(
  supabase: Awaited<ReturnType<typeof createClient>>,
  staffId: string,
): Promise<TeamActionResult> {
  const { data, error } = await supabase
    .from("venue_staff")
    .update({
      is_owner: true,
      owner_invite_pending: false,
    })
    .eq("id", staffId)
    .select("id");
  if (error) {
    if (error.message.includes("last_owner") || error.message.includes("ownership_only")) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: error.message };
  }
  if (!data || data.length === 0) {
    return { ok: false, error: "Could not update ownership." };
  }
  return { ok: true, staffId };
}

export async function inviteStaffMember(input: StaffInviteInput): Promise<TeamActionResult> {
  return withVenue(async (supabase, venueId) => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: "Session expired." };

    const actor = await getActiveTeamActor();
    if (!actor) return { ok: false, error: "Session expired." };

    const designateOwner = input.isOwner === true;
    const membership = designateOwner ? await getActiveVenueMembership() : null;
    const enrollment = designateOwner
      ? await getEnrollmentOwnershipForVenue(venueId)
      : null;
    const mayEstablishOwners =
      actor.isOwner
      || canSetupPurchaserEstablishOwners({
        isOwner: membership?.isOwner === true,
        isActive: membership?.isActive === true,
        accessTitle: membership?.accessTitle ?? actor.accessTitle,
        actorEmail: membership?.email,
        enrollment,
      });
    if (designateOwner) {
      if (!mayEstablishOwners) {
        return { ok: false, error: "Only an Owner can invite another Owner." };
      }
    } else {
      const inviteGate = await requireCapability(
        "team.invite",
        "You do not have permission to invite team members.",
      );
      if (!inviteGate.ok && !actor.isOwner) {
        return { ok: false, error: inviteGate.error };
      }
    }

    const accessTitle = input.accessTitle;
    const titleBasis =
      accessTitle === "custom"
        ? (input.titleBasis ?? "manager")
        : (input.titleBasis ?? (accessTitle as BasisTitle));
    const overrides = input.capabilityOverrides ?? {};

    if (!(designateOwner && mayEstablishOwners && !actor.isOwner)) {
      const scope = assertCanManageMember(actor, {
        accessTitle,
        titleBasis,
        overrides,
        isOwner: designateOwner,
      });
      if (!scope.ok) return { ok: false, error: scope.message };
    }

    const email = input.email.trim().toLowerCase();
    const existing = await findActiveStaffByEmail(supabase, venueId, email);
    const customerMatch = await findSameVenueCustomerEmailMatch(supabase, venueId, email);
    const customerWarning = customerMatch
      ? customerMatch === "partner"
        ? "This email already appears as a partner on a lead or client at this venue. Inviting them as staff grants workspace access to that same address."
        : customerMatch === "client"
          ? "This email already appears on a client at this venue. Inviting them as staff grants workspace access to that same address."
          : "This email already appears on a lead at this venue. Inviting them as staff grants workspace access to that same address."
      : undefined;

    // Already has HTC access — ownership without a duplicate invitation.
    if (designateOwner && existing?.acceptedAt) {
      if (existing.isOwner) {
        return { ok: true, staffId: existing.id, warning: customerWarning };
      }
      return promoteAcceptedMemberToOwner(supabase, existing.id);
    }

    if (existing) {
      if (existing.ownerInvitePending) {
        return { ok: false, error: "An Owner invitation is already pending for this email." };
      }
      if (existing.isOwner && !existing.acceptedAt) {
        return {
          ok: false,
          error: "This person is already recorded as an Owner. Invite them from the Owners list.",
        };
      }
      return { ok: false, error: "A team member with this email already exists." };
    }

    const { data, error } = await supabase
      .from("venue_staff")
      .insert({
        venue_id: venueId,
        user_id: null,
        full_name: input.name.trim(),
        email,
        title: input.jobTitle?.trim() || null,
        is_owner: false,
        is_active: true,
        invited_by: user.id,
        invited_at: new Date().toISOString(),
        access_title: accessTitle,
        title_basis: titleBasis,
        capability_overrides: overrides,
        owner_invite_pending: designateOwner,
      })
      .select(STAFF_SELECT)
      .single();

    if (error) return { ok: false, error: error.message };

    const staff = rowToStaffMember(data as Record<string, unknown>);
    if (!staff.inviteToken) {
      return { ok: false, error: "Invitation could not be created. Please try again." };
    }

    const { data: venue } = await supabase
      .from("venues")
      .select("name")
      .eq("id", venueId)
      .single();
    const venueName = venue?.name ?? "Your venue";
    const actorMembership = await getActiveVenueMembership();
    const adminName = actorMembership?.fullName ?? "Your team";

    await deliverTeamInviteEmail({
      to: email,
      memberName: input.name,
      venueName,
      acceptUrl: teamInviteAcceptUrl(staff.inviteToken),
      isOwnerInvite: designateOwner,
      accessTitleLabel: accessTitle,
      administratorName: adminName,
      venueId,
    });

    void recordEngagementEvent({
      venueId,
      eventType: designateOwner ? "team.owner_invited" : "team.member_invited",
      actorType: "venue_user",
      actorId: user.id,
      entityType: "venue_staff",
      entityId: staff.id,
    });

    return { ok: true, staffId: staff.id, warning: customerWarning };
  }) as Promise<TeamActionResult>;
}

/**
 * Record someone as an Owner without sending an HTC invitation.
 * Uses venue_staff.is_owner=true with no owner_invite_pending and no accepted_at
 * until they are invited later or already have access.
 */
export async function recordOwnerMember(input: {
  name: string;
  email: string;
}): Promise<TeamActionResult> {
  return withVenue(async (supabase, venueId) => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: "Session expired." };

    const actor = await getActiveTeamActor();
    if (!actor) return { ok: false, error: "Session expired." };
    const membership = await getActiveVenueMembership();
    const enrollment = await getEnrollmentOwnershipForVenue(venueId);
    const mayEstablishOwners =
      actor.isOwner
      || canSetupPurchaserEstablishOwners({
        isOwner: membership?.isOwner === true,
        isActive: membership?.isActive === true,
        accessTitle: membership?.accessTitle ?? actor.accessTitle,
        actorEmail: membership?.email,
        enrollment,
      });
    if (!mayEstablishOwners) {
      return { ok: false, error: "Only an Owner can add another Owner." };
    }

    if (actor.isOwner) {
      const scope = assertCanManageMember(actor, {
        accessTitle: "administrator",
        titleBasis: "administrator",
        overrides: {},
        isOwner: true,
      });
      if (!scope.ok) return { ok: false, error: scope.message };
    }

    const email = input.email.trim().toLowerCase();
    const name = input.name.trim();
    if (!name || !email) return { ok: false, error: "Name and email are required." };

    if (membership?.email && membership.email.toLowerCase() === email) {
      if (membership.isOwner) return { ok: true, staffId: membership.staffId };
      return promoteAcceptedMemberToOwner(supabase, membership.staffId);
    }

    const existing = await findActiveStaffByEmail(supabase, venueId, email);
    if (existing?.acceptedAt) {
      if (existing.isOwner) return { ok: true, staffId: existing.id };
      return promoteAcceptedMemberToOwner(supabase, existing.id);
    }
    if (existing?.ownerInvitePending) {
      return { ok: false, error: "An Owner invitation is already pending for this email." };
    }
    if (existing?.isOwner) {
      return { ok: true, staffId: existing.id };
    }
    if (existing) {
      return { ok: false, error: "A team member with this email already exists." };
    }

    const { data, error } = await supabase
      .from("venue_staff")
      .insert({
        venue_id: venueId,
        user_id: null,
        full_name: name,
        email,
        title: null,
        is_owner: true,
        is_active: true,
        invited_by: user.id,
        invited_at: null,
        invite_token: null,
        accepted_at: null,
        access_title: "administrator",
        title_basis: "administrator",
        capability_overrides: {},
        owner_invite_pending: false,
      })
      .select(STAFF_SELECT)
      .single();

    if (error) return { ok: false, error: error.message };

    const staff = rowToStaffMember(data as Record<string, unknown>);
    void recordEngagementEvent({
      venueId,
      eventType: "team.owner_recorded",
      actorType: "venue_user",
      actorId: user.id,
      entityType: "venue_staff",
      entityId: staff.id,
    });

    return { ok: true, staffId: staff.id };
  }) as Promise<TeamActionResult>;
}

/**
 * Send or resend an Owner invitation for someone already recorded as Owner
 * (is_owner, not yet accepted). Resend rotates the invite token.
 */
export async function inviteRecordedOwner(staffId: string): Promise<TeamActionResult> {
  return withVenue(async (supabase, venueId) => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: "Session expired." };

    const actor = await getActiveTeamActor();
    if (!actor) return { ok: false, error: "Session expired." };
    const membership = await getActiveVenueMembership();
    const enrollment = await getEnrollmentOwnershipForVenue(venueId);
    const mayEstablishOwners =
      actor.isOwner
      || canSetupPurchaserEstablishOwners({
        isOwner: membership?.isOwner === true,
        isActive: membership?.isActive === true,
        accessTitle: membership?.accessTitle ?? actor.accessTitle,
        actorEmail: membership?.email,
        enrollment,
      });
    if (!mayEstablishOwners) {
      return { ok: false, error: "Only an Owner can invite another Owner." };
    }

    const { data: target } = await supabase
      .from("venue_staff")
      .select(STAFF_SELECT)
      .eq("id", staffId)
      .eq("venue_id", venueId)
      .maybeSingle();
    if (!target) return { ok: false, error: "Owner not found." };

    const member = rowToStaffMember(target as Record<string, unknown>);
    if (!member.isActive) return { ok: false, error: "Owner not found." };
    if (member.acceptedAt) {
      return { ok: false, error: "This Owner already has Hello to Cheers access." };
    }
    if (!member.isOwner && !member.ownerInvitePending) {
      return { ok: false, error: "This person is not recorded as an Owner." };
    }
    if (!member.email) {
      return { ok: false, error: "This Owner needs an email address before they can be invited." };
    }

    const { data: updated, error } = await supabase
      .from("venue_staff")
      .update({
        owner_invite_pending: true,
        invited_at: new Date().toISOString(),
        invited_by: user.id,
        invite_token: crypto.randomUUID(),
      })
      .eq("id", staffId)
      .select(STAFF_SELECT)
      .single();

    if (error) {
      return { ok: false, error: friendlyInviteIdentityError(error.message) };
    }

    const staff = rowToStaffMember(updated as Record<string, unknown>);
    if (!staff.inviteToken) {
      return { ok: false, error: "Invitation could not be created. Please try again." };
    }

    const { data: venue } = await supabase
      .from("venues")
      .select("name")
      .eq("id", venueId)
      .single();
    const venueName = venue?.name ?? "Your venue";
    const actorMembership = await getActiveVenueMembership();
    const adminName = actorMembership?.fullName ?? "Your team";

    await deliverTeamInviteEmail({
      to: member.email,
      memberName: member.name,
      venueName,
      acceptUrl: teamInviteAcceptUrl(staff.inviteToken),
      isOwnerInvite: true,
      administratorName: adminName,
      venueId,
    });

    void recordEngagementEvent({
      venueId,
      eventType: "team.owner_invited",
      actorType: "venue_user",
      actorId: user.id,
      entityType: "venue_staff",
      entityId: staff.id,
    });

    return { ok: true, staffId: staff.id };
  }) as Promise<TeamActionResult>;
}

/**
 * Resend a pending non-owner team invitation (rotates invite token).
 */
export async function resendStaffInvitation(staffId: string): Promise<TeamActionResult> {
  return withVenue(async (supabase, venueId) => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: "Session expired." };

    const actor = await getActiveTeamActor();
    if (!actor) return { ok: false, error: "Session expired." };

    const inviteGate = await requireCapability(
      "team.invite",
      "You do not have permission to invite team members.",
    );
    if (!inviteGate.ok && !actor.isOwner) {
      return { ok: false, error: inviteGate.error };
    }

    const { data: target } = await supabase
      .from("venue_staff")
      .select(STAFF_SELECT)
      .eq("id", staffId)
      .eq("venue_id", venueId)
      .maybeSingle();
    if (!target) return { ok: false, error: "Team member not found." };

    const member = rowToStaffMember(target as Record<string, unknown>);
    if (!member.isActive) return { ok: false, error: "Team member not found." };
    if (member.acceptedAt) {
      return { ok: false, error: "This person already has Hello to Cheers access." };
    }
    if (member.isOwner || member.ownerInvitePending) {
      return inviteRecordedOwner(staffId);
    }
    if (!member.email) {
      return { ok: false, error: "This person needs an email address before they can be invited." };
    }

    const { data: updated, error } = await supabase
      .from("venue_staff")
      .update({
        invited_at: new Date().toISOString(),
        invited_by: user.id,
        invite_token: crypto.randomUUID(),
      })
      .eq("id", staffId)
      .select(STAFF_SELECT)
      .single();

    if (error) {
      return { ok: false, error: friendlyInviteIdentityError(error.message) };
    }

    const staff = rowToStaffMember(updated as Record<string, unknown>);
    if (!staff.inviteToken) {
      return { ok: false, error: "Invitation could not be created. Please try again." };
    }

    const { data: venue } = await supabase
      .from("venues")
      .select("name")
      .eq("id", venueId)
      .single();
    const venueName = venue?.name ?? "Your venue";

    await deliverTeamInviteEmail({
      to: member.email,
      memberName: member.name,
      venueName,
      acceptUrl: teamInviteAcceptUrl(staff.inviteToken),
      isOwnerInvite: false,
      accessTitleLabel: member.accessTitle,
      venueId,
    });

    void recordEngagementEvent({
      venueId,
      eventType: "team.member_invited",
      actorType: "venue_user",
      actorId: user.id,
      entityType: "venue_staff",
      entityId: staff.id,
    });

    return { ok: true, staffId: staff.id };
  }) as Promise<TeamActionResult>;
}

/**
 * Create a Supabase auth user for an invited teammate and sign them in.
 * Product /login has no signup — invitees create accounts here, then accept.
 */
async function createAndSignInTeamAccount(
  email: string,
  password: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const { error: createErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (createErr && !createErr.message.toLowerCase().includes("already been registered")) {
    return { ok: false, error: createErr.message };
  }

  const supabase = await createClient();
  const {
    data: { user: existing },
  } = await supabase.auth.getUser();
  if (
    existing?.email &&
    existing.email.trim().toLowerCase() !== email.trim().toLowerCase()
  ) {
    await supabase.auth.signOut();
  }

  const { error: signInErr } = await supabase.auth.signInWithPassword({ email, password });
  if (signInErr) {
    return {
      ok: false,
      error: createErr
        ? "An account with this email already exists. Please sign in instead."
        : signInErr.message,
    };
  }
  return { ok: true };
}

export type CreateTeamAccountResult =
  | { ok: true; venueId?: string }
  | { ok: false; error: string; signedIn?: boolean };

/**
 * Invite accept create-account path: create/sign-in, then bind the team invite.
 */
export async function createTeamAccountAndAccept(
  token: string,
  email: string,
  password: string,
  options?: { legalAccepted?: boolean },
): Promise<CreateTeamAccountResult> {
  if (!isSupabaseConfigured) return { ok: false, error: "Backend not configured." };
  if (!options?.legalAccepted) {
    return {
      ok: false,
      error: "Please agree to the Terms of Service and Privacy Policy to continue.",
    };
  }

  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail || !normalizedEmail.includes("@")) {
    return { ok: false, error: "Enter a valid email address." };
  }
  if (password.length < 8) {
    return { ok: false, error: "Password must be at least 8 characters." };
  }

  const invitedEmail = await peekPendingInvitationEmail(token);
  if (!invitedEmail) {
    return { ok: false, error: "This invitation link is invalid or has already been used." };
  }
  if (invitedEmail !== normalizedEmail) {
    return { ok: false, error: "Use the email address this invitation was sent to." };
  }

  const signedIn = await createAndSignInTeamAccount(normalizedEmail, password);
  if (!signedIn.ok) return signedIn;

  const accepted = await acceptTeamInvitation(token);
  if (!accepted.ok) {
    return {
      ok: false,
      error: accepted.error === "email_mismatch"
        ? "Use the email address this invitation was sent to."
        : accepted.error === "already_a_member"
          ? "You're already an active team member at this venue."
          : "This invitation link is invalid or has already been used.",
      signedIn: true,
    };
  }
  return { ok: true, venueId: accepted.venueId };
}

export async function acceptTeamInvitation(
  token: string,
): Promise<{ ok: boolean; venueId?: string; error?: string }> {
  if (!isSupabaseConfigured) return { ok: false };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("accept_team_invitation", { p_token: token });
  if (error) return { ok: false };
  if (!data?.ok) return { ok: false, error: data?.error };

  const {
    data: { user },
  } = await supabase.auth.getUser();
  void recordEngagementEvent({
    venueId: data.venueId,
    eventType: "team.member_accepted",
    actorType: "team_member",
    actorId: user?.id,
  });

  if (data.venueId) {
    const { setActiveVenue } = await import("@/lib/venue/active-context");
    await setActiveVenue(data.venueId);
  }

  return { ok: true, venueId: data.venueId };
}

export async function removeStaffMember(staffId: string): Promise<TeamActionResult> {
  return withVenue(async (supabase) => {
    const actor = await getActiveTeamActor();
    if (!actor) return { ok: false, error: "Session expired." };

    const { data: target } = await supabase
      .from("venue_staff")
      .select(STAFF_SELECT)
      .eq("id", staffId)
      .maybeSingle();
    if (!target) return { ok: false, error: "Team member not found." };

    const targetMember = rowToStaffMember(target as Record<string, unknown>);

    if (targetMember.isOwner || targetMember.ownerInvitePending) {
      const membership = await getActiveVenueMembership();
      const venue = await getCurrentVenue();
      const enrollment = venue ? await getEnrollmentOwnershipForVenue(venue.id) : null;
      const mayEstablishOwners =
        actor.isOwner
        || canSetupPurchaserEstablishOwners({
          isOwner: membership?.isOwner === true,
          isActive: membership?.isActive === true,
          accessTitle: membership?.accessTitle ?? actor.accessTitle,
          actorEmail: membership?.email,
          enrollment,
        });
      if (!actor.isOwner && !(mayEstablishOwners && !targetMember.acceptedAt)) {
        return { ok: false, error: "Only an Owner can remove another Owner." };
      }
      if (actor.isOwner) {
        const ownerGate = await requireOwner("Only an Owner can remove another Owner.");
        if (!ownerGate.ok) return { ok: false, error: ownerGate.error };
      }
    } else {
      const removeGate = await requireCapability(
        "team.remove",
        "You do not have permission to remove team members.",
      );
      if (!removeGate.ok && !actor.isOwner) {
        return { ok: false, error: removeGate.error };
      }
      const scope = assertCanManageMember(actor, {
        accessTitle: targetMember.accessTitle,
        titleBasis: targetMember.titleBasis,
        overrides: targetMember.capabilityOverrides,
        isOwner: false,
      });
      if (!scope.ok) return { ok: false, error: scope.message };
    }

    const { data, error } = await supabase
      .from("venue_staff")
      .update({ is_active: false, owner_invite_pending: false, invite_token: null })
      .eq("id", staffId)
      .select("id");
    if (error) {
      if (error.message.includes("last_owner") || error.message.includes("P0001")) {
        return {
          ok: false,
          error: "This venue must keep at least one Owner. Add another Owner first, or transfer ownership.",
        };
      }
      return { ok: false, error: error.message };
    }
    if (!data || data.length === 0) {
      return { ok: false, error: "This team member couldn't be removed — the change wasn't permitted." };
    }
    return { ok: true };
  }) as Promise<TeamActionResult>;
}

export async function updateStaffAccess(
  staffId: string,
  update: StaffAccessUpdate,
): Promise<TeamActionResult> {
  return withVenue(async (supabase) => {
    const actor = await getActiveTeamActor();
    if (!actor) return { ok: false, error: "Session expired." };

    const { data: target } = await supabase
      .from("venue_staff")
      .select(STAFF_SELECT)
      .eq("id", staffId)
      .maybeSingle();
    if (!target) return { ok: false, error: "Team member not found." };

    const current = rowToStaffMember(target as Record<string, unknown>);
    const nextIsOwner = update.isOwner !== undefined ? update.isOwner : current.isOwner;

    if (nextIsOwner !== current.isOwner) {
      const ownerGate = await requireOwner("Only an Owner can change ownership.");
      if (!ownerGate.ok) return { ok: false, error: ownerGate.error };
    } else if (!actor.isOwner) {
      const changeGate = await requireCapability(
        "team.change_access",
        "You do not have permission to change team access.",
      );
      if (!changeGate.ok) return { ok: false, error: changeGate.error };
    }

    let nextOverrides = update.capabilityOverrides;
    if (update.accessTitle !== current.accessTitle) {
      nextOverrides = overridesAfterTitleChange(
        current.accessTitle,
        update.accessTitle,
        current.capabilityOverrides,
      );
      // Preserve explicit billing grant across title change only when still grantable
      // (title-change resets overrides per Wave 1 — do not silently keep overrides).
      if (update.capabilityOverrides) {
        nextOverrides = update.capabilityOverrides;
      }
    } else if (nextOverrides === undefined) {
      nextOverrides = current.capabilityOverrides;
    }

    const titleBasis =
      update.accessTitle === "custom"
        ? (update.titleBasis ?? current.titleBasis ?? "manager")
        : (update.titleBasis ?? (update.accessTitle as BasisTitle));

    const scope = assertCanManageMember(actor, {
      accessTitle: update.accessTitle,
      titleBasis,
      overrides: nextOverrides ?? {},
      isOwner: nextIsOwner,
    });
    if (!scope.ok) return { ok: false, error: scope.message };

    const patch: Record<string, unknown> = {
      access_title: update.accessTitle,
      title_basis: titleBasis,
      capability_overrides: nextOverrides ?? {},
    };
    if (update.jobTitle !== undefined) {
      patch.title = update.jobTitle?.trim() || null;
    }
    if (update.isOwner !== undefined) {
      patch.is_owner = update.isOwner;
      if (update.isOwner) {
        patch.owner_invite_pending = false;
      }
    }

    const { data, error } = await supabase
      .from("venue_staff")
      .update(patch)
      .eq("id", staffId)
      .select("id");
    if (error) {
      if (error.message.includes("last_owner") || error.message.includes("ownership_only")) {
        return { ok: false, error: error.message };
      }
      return { ok: false, error: error.message };
    }
    if (!data || data.length === 0) {
      return { ok: false, error: "This access change couldn't be made — it wasn't permitted." };
    }
    return { ok: true };
  }) as Promise<TeamActionResult>;
}

/**
 * @deprecated Use updateStaffAccess. Maps legacy role labels without touching ownership.
 */
export async function updateStaffRole(
  staffId: string,
  role: StaffRole,
): Promise<TeamActionResult> {
  if (role === "owner") {
    return updateStaffAccess(staffId, {
      accessTitle: "administrator",
      titleBasis: "administrator",
      isOwner: true,
      capabilityOverrides: {},
    });
  }
  const map: Record<Exclude<StaffRole, "owner">, AccessTitle> = {
    manager: "manager",
    coordinator: "coordinator",
    staff: "staff",
  };
  return updateStaffAccess(staffId, {
    accessTitle: map[role],
    titleBasis: map[role] as BasisTitle,
    capabilityOverrides: {},
  });
}

export async function transferVenueOwnership(
  fromStaffId: string,
  toStaffId: string,
): Promise<TeamActionResult> {
  const ownerGate = await requireOwner("Only an Owner can transfer ownership.");
  if (!ownerGate.ok) return { ok: false, error: ownerGate.error };
  if (!isSupabaseConfigured) return { ok: false, error: "Backend not configured." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("transfer_venue_ownership", {
    p_from_staff_id: fromStaffId,
    p_to_staff_id: toStaffId,
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export function memberHasBilling(member: StaffMember): boolean {
  return hasCapability(
    {
      isActive: true,
      isOwner: member.isOwner,
      accessTitle: member.accessTitle,
      titleBasis: member.titleBasis,
      overrides: member.capabilityOverrides,
    },
    "account.billing",
  );
}

export { rowToMembershipAccess };
