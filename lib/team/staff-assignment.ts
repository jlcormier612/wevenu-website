import type { createClient } from "@/integrations/supabase/server";
import { staffEligibleForAssignment } from "@/lib/team/staff-eligibility";

type Db = Awaited<ReturnType<typeof createClient>>;

/** Active + accepted staff on this venue — pending invitees cannot take operational assignments. */
export async function staffAssignableOnVenue(
  supabase: Db,
  venueId: string,
  staffId: string,
): Promise<boolean> {
  const { data } = await supabase
    .from("venue_staff")
    .select("id, is_active, accepted_at")
    .eq("id", staffId)
    .eq("venue_id", venueId)
    .maybeSingle<{ id: string; is_active: boolean | null; accepted_at: string | null }>();
  if (!data) return false;
  return staffEligibleForAssignment({
    isActive: data.is_active,
    acceptedAt: data.accepted_at,
  });
}

export const STAFF_NOT_ASSIGNABLE_MESSAGE =
  "That team member is not available for assignment yet.";

export async function persistLeadStaffAssignment(
  supabase: Db,
  venueId: string,
  leadId: string,
  staffId: string | null,
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (staffId) {
    const { data: current } = await supabase
      .from("leads")
      .select("assigned_staff_id")
      .eq("id", leadId)
      .eq("venue_id", venueId)
      .maybeSingle<{ assigned_staff_id: string | null }>();
    if (current?.assigned_staff_id === staffId) {
      return { ok: true };
    }
    if (!(await staffAssignableOnVenue(supabase, venueId, staffId))) {
      return { ok: false, message: STAFF_NOT_ASSIGNABLE_MESSAGE };
    }
  }
  const { error } = await supabase
    .from("leads")
    .update({ assigned_staff_id: staffId })
    .eq("id", leadId)
    .eq("venue_id", venueId);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}

/** Idempotent column write. Does not insert roster rows. */
export async function persistEventStaffAssignment(
  supabase: Db,
  venueId: string,
  eventId: string,
  staffId: string | null,
): Promise<{ ok: true } | { ok: false; message: string }> {
  // Preserve an already-persisted historical assignee without re-validating
  // eligibility (inactive / unaccepted rows must not be newly selectable).
  if (staffId) {
    const { data: current } = await supabase
      .from("events")
      .select("assigned_staff_id")
      .eq("id", eventId)
      .eq("venue_id", venueId)
      .maybeSingle<{ assigned_staff_id: string | null }>();
    if (current?.assigned_staff_id === staffId) {
      return { ok: true };
    }
    if (!(await staffAssignableOnVenue(supabase, venueId, staffId))) {
      return { ok: false, message: STAFF_NOT_ASSIGNABLE_MESSAGE };
    }
  }
  const { error } = await supabase
    .from("events")
    .update({ assigned_staff_id: staffId })
    .eq("id", eventId)
    .eq("venue_id", venueId);
  if (error) return { ok: false, message: error.message };
  return { ok: true };
}
