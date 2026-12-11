/**
 * HQ White Glove operator configuration context.
 * Authorizes Setup Hub work on one provisioned venue without creating
 * venue_staff membership and without changing ordinary active venue context.
 */
import { createAdminClient } from "@/integrations/supabase/admin";
import { createClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import { requireAdminUser } from "@/lib/hq/crm-service";
import {
  clearOperatorVenueCookie,
  writeOperatorVenueCookie,
} from "@/lib/onboarding/operator-context";

export async function startOperatorVenueSession(
  venueId: string,
): Promise<{ ok: true; venueId: string; venueName: string | null } | { ok: false; error: string }> {
  if (!isSupabaseConfigured) return { ok: false, error: "not_configured" };
  const actor = await requireAdminUser();
  if (!actor) return { ok: false, error: "unauthorized" };
  const target = venueId.trim();
  if (!target) return { ok: false, error: "venue_required" };

  const admin = createAdminClient();
  const { data: venue } = await admin
    .from("venues")
    .select("id, name")
    .eq("id", target)
    .maybeSingle<{ id: string; name: string | null }>();
  if (!venue) return { ok: false, error: "venue_not_found" };

  const supabase = await createClient();
  try {
    await supabase.rpc("htc_end_support_context");
  } catch {
    // Support context is independent; absence must not block configuration.
  }
  const { data, error } = await supabase.rpc("hq_start_operator_venue_context", {
    p_venue_id: target,
    p_ttl_seconds: 7200,
  });
  if (error) return { ok: false, error: error.message };
  const payload = data as { ok?: boolean; error?: string; venue_id?: string } | null;
  if (!payload?.ok || payload.venue_id !== target) {
    return { ok: false, error: payload?.error ?? "operator_context_failed" };
  }

  await writeOperatorVenueCookie(target);
  return { ok: true, venueId: target, venueName: venue.name };
}

export async function startOrdinaryCustomerOperatorSession(
  venueId: string,
): Promise<{ ok: true; venueId: string; venueName: string | null } | { ok: false; error: string }> {
  if (!isSupabaseConfigured) return { ok: false, error: "not_configured" };
  const actor = await requireAdminUser();
  if (!actor) return { ok: false, error: "unauthorized" };
  const target = venueId.trim();
  if (!target) return { ok: false, error: "venue_required" };

  const admin = createAdminClient();
  const { data: venue } = await admin
    .from("venues")
    .select("id, name, owner_user_id")
    .eq("id", target)
    .maybeSingle<{ id: string; name: string | null; owner_user_id: string | null }>();
  if (!venue) return { ok: false, error: "venue_not_found" };

  const supabase = await createClient();
  try {
    await supabase.rpc("htc_end_support_context");
  } catch {
    // Support context is independent; absence must not block configuration.
  }
  const { data, error } = await supabase.rpc("hq_start_ordinary_customer_operator_context", {
    p_venue_id: target,
    p_ttl_seconds: 7200,
  });
  if (error) return { ok: false, error: error.message };
  const payload = data as { ok?: boolean; error?: string; venue_id?: string } | null;
  if (!payload?.ok || payload.venue_id !== target) {
    return { ok: false, error: payload?.error ?? "operator_context_failed" };
  }

  await writeOperatorVenueCookie(target);
  return { ok: true, venueId: target, venueName: venue.name };
}

export async function endOperatorVenueSession(
  venueId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isSupabaseConfigured) return { ok: false, error: "not_configured" };
  const actor = await requireAdminUser();
  if (!actor) return { ok: false, error: "unauthorized" };

  const supabase = await createClient();
  const { data: current } = await supabase.rpc("hq_get_operator_venue_context");
  const payload = current as { active?: boolean; venue_id?: string | null } | null;
  if (payload?.active && payload.venue_id && venueId && payload.venue_id !== venueId) {
    return { ok: false, error: "operator_context_venue_mismatch" };
  }

  const { data, error } = await supabase.rpc("hq_end_operator_venue_context");
  if (error) return { ok: false, error: error.message };
  const ended = data as { ok?: boolean; error?: string } | null;
  if (ended && ended.ok === false) {
    return { ok: false, error: ended.error ?? "operator_context_end_failed" };
  }
  await clearOperatorVenueCookie();
  return { ok: true };
}
