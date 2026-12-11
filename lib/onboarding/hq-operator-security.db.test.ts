/**
 * Local regression coverage for HQ operator grants, identity locks,
 * ownership transfer, provisioning, activation, and session audit.
 * Uses disposable local fixtures only.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

function loadLocalEnv() {
  const values = Object.fromEntries(
    readFileSync(".env.local", "utf8")
      .split("\n")
      .filter((line) => line.includes("="))
      .map((line) => {
        const index = line.indexOf("=");
        return [line.slice(0, index), line.slice(index + 1)];
      }),
  );
  return values;
}

const env = loadLocalEnv();
const url = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const local = url.includes("127.0.0.1") || url.includes("localhost");

function psql(sql: string): string {
  const result = spawnSync(
    "/opt/homebrew/opt/libpq/bin/psql",
    [DATABASE_URL, "-v", "ON_ERROR_STOP=1", "-t", "-A", "-c", sql],
    { encoding: "utf8" },
  );
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "psql failed");
  }
  return (result.stdout ?? "").trim();
}

function adminClient() {
  return createClient(url, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function createUser(admin: SupabaseClient, email: string) {
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: "LocalReview123!",
    email_confirm: true,
  });
  if (error || !data.user) throw error ?? new Error(`createUser ${email}`);
  return data.user;
}

async function clientFor(email: string) {
  const client = createClient(url, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.signInWithPassword({
    email,
    password: "LocalReview123!",
  });
  if (error) throw error;
  return client;
}

describe("HQ operator security database regression", { skip: !local }, () => {
  it("keeps enrollment functions executable only by the service role", async () => {
    const signatures = [
      "public.provision_enrollment_venue(uuid,uuid,boolean)",
      "public.activate_venue_enrollment(text,uuid)",
      "public.activate_venue_enrollment(text,uuid,boolean,text,text)",
    ];
    for (const signature of signatures) {
      assert.equal(psql(`select has_function_privilege('anon', '${signature}'::regprocedure, 'execute')`), "f");
      assert.equal(psql(`select has_function_privilege('authenticated', '${signature}'::regprocedure, 'execute')`), "f");
      assert.equal(psql(`select has_function_privilege('public', '${signature}'::regprocedure, 'execute')`), "f");
      assert.equal(psql(`select has_function_privilege('service_role', '${signature}'::regprocedure, 'execute')`), "t");
    }

    const admin = adminClient();
    const stamp = Date.now();
    const ownerEmail = `grant.owner.${stamp}@example.com`;
    const owner = await createUser(admin, ownerEmail);
    const { data: enrollment, error: enrollmentError } = await admin
      .from("venue_enrollments")
      .insert({
        venue_name: `Grant Ordinary ${stamp}`,
        owner_email: ownerEmail,
        owner_first_name: "Grant",
        owner_last_name: "Owner",
        onboarding_type: "self_setup",
        status: "pending",
      })
      .select("id")
      .single();
    if (enrollmentError) throw enrollmentError;

    const anon = createClient(url, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const anonProvision = await anon.rpc("provision_enrollment_venue", {
      p_enrollment_id: enrollment.id,
      p_owner_user_id: owner.id,
    });
    assert.ok(anonProvision.error, "anonymous provision must fail");
    assert.match(anonProvision.error?.message ?? "", /permission denied|not find|Could not find/i);

    const ownerClient = await clientFor(ownerEmail);
    const authProvision = await ownerClient.rpc("provision_enrollment_venue", {
      p_enrollment_id: enrollment.id,
      p_owner_user_id: owner.id,
    });
    assert.ok(authProvision.error, "authenticated provision must fail");
    assert.match(authProvision.error?.message ?? "", /permission denied|not find|Could not find/i);

    const authActivate = await ownerClient.rpc("activate_venue_enrollment", {
      p_activation_token: "missing",
      p_owner_user_id: owner.id,
      p_purchaser_is_owner: true,
    });
    assert.ok(authActivate.error, "authenticated activation must fail");
    assert.match(authActivate.error?.message ?? "", /permission denied|not find|Could not find/i);

    const provisioned = await admin.rpc("provision_enrollment_venue", {
      p_enrollment_id: enrollment.id,
      p_owner_user_id: owner.id,
    });
    assert.equal(provisioned.error, null);
    assert.equal(typeof provisioned.data, "string");
    const venueId = provisioned.data as string;
    const { data: venue } = await admin.from("venues").select("owner_user_id").eq("id", venueId).single();
    assert.equal(venue?.owner_user_id, owner.id);
    const { data: staffBefore } = await admin.from("venue_staff").select("id").eq("venue_id", venueId);
    assert.equal((staffBefore ?? []).length, 0);

    const token = `act_grant_${randomUUID().replaceAll("-", "")}`;
    await admin.from("venue_enrollments").update({
      activation_token: token,
      activation_token_created_at: new Date().toISOString(),
      venue_id: venueId,
      status: "provisioned",
    }).eq("id", enrollment.id);

    const activated = await admin.rpc("activate_venue_enrollment", {
      p_activation_token: token,
      p_owner_user_id: owner.id,
      p_purchaser_is_owner: true,
    });
    assert.equal(activated.error, null);
    const replay = await admin.rpc("activate_venue_enrollment", {
      p_activation_token: token,
      p_owner_user_id: owner.id,
      p_purchaser_is_owner: true,
    });
    assert.equal(replay.error, null);

    const { data: staffAfter } = await admin
      .from("venue_staff")
      .select("user_id, is_owner, access_title, title_basis, email")
      .eq("venue_id", venueId);
    assert.equal((staffAfter ?? []).length, 1);
    assert.equal(staffAfter?.[0]?.user_id, owner.id);
    assert.equal(staffAfter?.[0]?.is_owner, true);
    assert.equal(staffAfter?.[0]?.access_title, "administrator");
    assert.equal(staffAfter?.[0]?.title_basis, "administrator");
    const { data: venueAfter } = await admin.from("venues").select("owner_user_id").eq("id", venueId).single();
    assert.equal(venueAfter?.owner_user_id, owner.id);

    const wgEmail = `grant.wg.${stamp}@example.com`;
    const wgOwner = await createUser(admin, wgEmail);
    const { data: wgEnrollment, error: wgError } = await admin
      .from("venue_enrollments")
      .insert({
        venue_name: `Grant White Glove ${stamp}`,
        owner_email: wgEmail,
        owner_first_name: "Grant",
        owner_last_name: "White",
        onboarding_type: "white_glove",
        status: "pending",
        white_glove_status: "waiting",
      })
      .select("id")
      .single();
    if (wgError) throw wgError;
    const wgProvision = await admin.rpc("provision_enrollment_venue", {
      p_enrollment_id: wgEnrollment.id,
      p_owner_user_id: wgOwner.id,
    });
    assert.equal(wgProvision.error, null);
    const wgVenueId = wgProvision.data as string;
    const { data: wgStaff } = await admin.from("venue_staff").select("id").eq("venue_id", wgVenueId);
    assert.equal((wgStaff ?? []).length, 0);
    const { data: wgVenue } = await admin.from("venues").select("owner_user_id").eq("id", wgVenueId).single();
    assert.equal(wgVenue?.owner_user_id, wgOwner.id);
  });

  it("rejects operator identity changes and ownership transfer without altering records", async () => {
    const admin = adminClient();
    const stamp = Date.now();
    const operatorEmail = `audit.operator.${stamp}@example.com`;
    const ownerEmail = `audit.owner.${stamp}@example.com`;
    const successorEmail = `audit.successor.${stamp}@example.com`;
    const outsiderEmail = `audit.outsider.${stamp}@example.com`;
    const operator = await createUser(admin, operatorEmail);
    const owner = await createUser(admin, ownerEmail);
    const successor = await createUser(admin, successorEmail);
    const outsider = await createUser(admin, outsiderEmail);

    const { error: adminError } = await admin.from("hq_admins").insert({
      user_id: operator.id,
      is_active: true,
    });
    if (adminError) throw adminError;

    const { data: enrollment, error: enrollmentError } = await admin
      .from("venue_enrollments")
      .insert({
        venue_name: `Audit White Glove ${stamp}`,
        owner_email: ownerEmail,
        owner_first_name: "Audit",
        owner_last_name: "Owner",
        onboarding_type: "white_glove",
        status: "pending",
        white_glove_status: "waiting",
      })
      .select("id")
      .single();
    if (enrollmentError) throw enrollmentError;

    const provisioned = await admin.rpc("provision_enrollment_venue", {
      p_enrollment_id: enrollment.id,
      p_owner_user_id: owner.id,
    });
    if (provisioned.error) throw provisioned.error;
    const venueId = provisioned.data as string;

    const token = `act_audit_${randomUUID().replaceAll("-", "")}`;
    await admin.from("venue_enrollments").update({
      venue_id: venueId,
      status: "provisioned",
      activation_token: token,
      activation_token_created_at: new Date().toISOString(),
    }).eq("id", enrollment.id);
    const activated = await admin.rpc("activate_venue_enrollment", {
      p_activation_token: token,
      p_owner_user_id: owner.id,
      p_purchaser_is_owner: true,
    });
    if (activated.error) throw activated.error;

    const { data: successorStaff, error: successorError } = await admin.from("venue_staff").insert({
      venue_id: venueId,
      user_id: successor.id,
      full_name: "Audit Successor",
      email: successorEmail,
      role: "owner",
      is_owner: true,
      is_active: true,
      accepted_at: new Date().toISOString(),
      access_title: "administrator",
      title_basis: "administrator",
    }).select("id").single();
    if (successorError) throw successorError;

    const { data: ownerStaff } = await admin
      .from("venue_staff")
      .select("id, user_id, email, is_owner, owner_invite_pending")
      .eq("venue_id", venueId)
      .eq("user_id", owner.id)
      .single();
    assert.ok(ownerStaff);

    const operatorClient = await clientFor(operatorEmail);
    const started = await operatorClient.rpc("hq_start_operator_venue_context", {
      p_venue_id: venueId,
      p_ttl_seconds: 7200,
    });
    assert.equal(started.error, null);
    assert.equal(started.data?.ok, true);
    const firstSession = started.data?.session_id as string;
    assert.ok(firstSession);

    const ownerUpdate = await operatorClient
      .from("venues")
      .update({ owner_user_id: successor.id })
      .eq("id", venueId);
    assert.ok(ownerUpdate.error, "operator owner identity update must fail");
    assert.match(ownerUpdate.error?.message ?? "", /hq_operator_owner_identity_locked/);
    assert.doesNotMatch(ownerUpdate.error?.message ?? "", /RAISE option already specified/);

    const staffUpdate = await operatorClient
      .from("venue_staff")
      .update({ email: `changed.${stamp}@example.com` })
      .eq("id", ownerStaff.id);
    assert.ok(staffUpdate.error, "operator staff identity update must fail");
    assert.match(staffUpdate.error?.message ?? "", /hq_operator_staff_identity_locked/);
    assert.doesNotMatch(staffUpdate.error?.message ?? "", /RAISE option already specified/);

    const setupSameEmail = await operatorClient.rpc("complete_venue_setup", {
      payload: {
        name: `Audit White Glove ${stamp}`,
        phone: "555-0144",
        owner: { full_name: "Audit Owner", email: ownerEmail, title: "Owner" },
        business_hours: [],
        setup_completed: false,
      },
    });
    assert.equal(setupSameEmail.error, null, setupSameEmail.error?.message);
    const { data: staffAfterSetup } = await admin
      .from("venue_staff")
      .select("id, email, is_owner, user_id")
      .eq("venue_id", venueId);
    assert.equal(staffAfterSetup?.find((row) => row.id === ownerStaff.id)?.email, ownerEmail);
    assert.equal(staffAfterSetup?.find((row) => row.id === successorStaff.id)?.email, successorEmail);
    assert.equal(staffAfterSetup?.find((row) => row.id === ownerStaff.id)?.is_owner, true);

    const setupChangedEmail = await operatorClient.rpc("complete_venue_setup", {
      payload: {
        name: `Audit White Glove Changed ${stamp}`,
        phone: "555-0199",
        owner: { full_name: "Changed Owner", email: `changed.setup.${stamp}@example.com`, title: "Owner" },
        business_hours: [],
        setup_completed: false,
      },
    });
    assert.equal(setupChangedEmail.error, null, setupChangedEmail.error?.message);
    const { data: staffAfterChangedSetup } = await admin
      .from("venue_staff")
      .select("id, email, is_owner")
      .eq("venue_id", venueId);
    assert.equal(staffAfterChangedSetup?.find((row) => row.id === ownerStaff.id)?.email, ownerEmail);
    assert.equal(staffAfterChangedSetup?.find((row) => row.id === successorStaff.id)?.email, successorEmail);
    const { data: venueAfterSetup } = await admin.from("venues").select("owner_user_id").eq("id", venueId).single();
    assert.equal(venueAfterSetup?.owner_user_id, owner.id);

    const transfer = await operatorClient.rpc("transfer_venue_ownership", {
      p_from_staff_id: ownerStaff.id,
      p_to_staff_id: successorStaff.id,
    });
    assert.ok(transfer.error, "operator ownership transfer must fail");
    assert.match(transfer.error?.message ?? "", /hq_operator_ownership_transfer_forbidden/);
    assert.doesNotMatch(transfer.error?.message ?? "", /RAISE option already specified/);

    const { data: venueAfterDenied } = await admin.from("venues").select("owner_user_id").eq("id", venueId).single();
    assert.equal(venueAfterDenied?.owner_user_id, owner.id);
    const { data: staffAfterDenied } = await admin
      .from("venue_staff")
      .select("id, user_id, email, is_owner, owner_invite_pending")
      .eq("venue_id", venueId)
      .order("email");
    const ownerAfter = staffAfterDenied?.find((row) => row.id === ownerStaff.id);
    const successorAfter = staffAfterDenied?.find((row) => row.id === successorStaff.id);
    assert.equal(ownerAfter?.user_id, owner.id);
    assert.equal(ownerAfter?.email, ownerEmail);
    assert.equal(ownerAfter?.is_owner, true);
    assert.equal(successorAfter?.is_owner, true);
    assert.equal(successorAfter?.user_id, successor.id);
    const { data: operatorMembership } = await admin
      .from("venue_staff")
      .select("id")
      .eq("venue_id", venueId)
      .eq("user_id", operator.id);
    assert.equal((operatorMembership ?? []).length, 0);

    const { data: starts } = await admin
      .from("hq_operator_session_audit")
      .select("session_id, event_kind, actor_user_id, venue_id, purpose, started_at, ended_at, end_reason")
      .eq("session_id", firstSession);
    assert.equal((starts ?? []).filter((row) => row.event_kind === "start").length, 1);
    assert.equal(starts?.[0]?.actor_user_id, operator.id);
    assert.equal(starts?.[0]?.venue_id, venueId);
    assert.equal(starts?.[0]?.purpose, "white_glove_configure");

    const ended = await operatorClient.rpc("hq_end_operator_venue_context");
    assert.equal(ended.error, null);
    const repeated = await operatorClient.rpc("hq_end_operator_venue_context");
    assert.equal(repeated.error, null);
    const { data: firstHistory } = await admin
      .from("hq_operator_session_audit")
      .select("event_kind, end_reason, ended_at")
      .eq("session_id", firstSession);
    assert.equal((firstHistory ?? []).filter((row) => row.event_kind === "end").length, 1);
    assert.equal(firstHistory?.find((row) => row.event_kind === "end")?.end_reason, "explicit_return");
    assert.ok(firstHistory?.find((row) => row.event_kind === "end")?.ended_at);

    const restarted = await operatorClient.rpc("hq_start_operator_venue_context", {
      p_venue_id: venueId,
      p_ttl_seconds: 7200,
    });
    assert.equal(restarted.data?.ok, true);
    const secondSession = restarted.data?.session_id as string;
    assert.notEqual(secondSession, firstSession);
    const { data: secondStart } = await admin
      .from("hq_operator_session_audit")
      .select("event_kind")
      .eq("session_id", secondSession)
      .eq("event_kind", "start");
    assert.equal((secondStart ?? []).length, 1);

    psql(`update public.hq_operator_venue_context set expires_at = now() - interval '1 minute' where user_id = '${operator.id}'`);
    const expiredAt = psql(`select expires_at from public.hq_operator_venue_context where user_id = '${operator.id}'`);
    const observed = await operatorClient.rpc("hq_get_operator_venue_context");
    assert.equal(observed.data?.active, false);
    const { data: expiredHistory } = await admin
      .from("hq_operator_session_audit")
      .select("event_kind, end_reason, ended_at")
      .eq("session_id", secondSession)
      .eq("event_kind", "end");
    assert.equal((expiredHistory ?? []).length, 1);
    assert.equal(expiredHistory?.[0]?.end_reason, "expiration");
    assert.equal(new Date(expiredHistory?.[0]?.ended_at ?? "").toISOString(), new Date(expiredAt).toISOString());

    const third = await operatorClient.rpc("hq_start_operator_venue_context", {
      p_venue_id: venueId,
      p_ttl_seconds: 7200,
    });
    const thirdSession = third.data?.session_id as string;
    const fourth = await operatorClient.rpc("hq_start_operator_venue_context", {
      p_venue_id: venueId,
      p_ttl_seconds: 7200,
    });
    const fourthSession = fourth.data?.session_id as string;
    assert.notEqual(thirdSession, fourthSession);
    const { data: revoked } = await admin
      .from("hq_operator_session_audit")
      .select("end_reason")
      .eq("session_id", thirdSession)
      .eq("event_kind", "end");
    assert.equal(revoked?.[0]?.end_reason, "administrative_revocation");
    await operatorClient.rpc("hq_end_operator_venue_context");

    const hqRead = await operatorClient.from("hq_operator_session_audit").select("session_id").eq("actor_user_id", operator.id);
    assert.equal(hqRead.error, null);
    assert.ok((hqRead.data ?? []).length >= 2);

    const outsiderClient = await clientFor(outsiderEmail);
    const outsiderRead = await outsiderClient.from("hq_operator_session_audit").select("session_id");
    assert.equal((outsiderRead.data ?? []).length, 0);
    const outsiderUpdate = await outsiderClient
      .from("hq_operator_session_audit")
      .update({ end_reason: "explicit_return" })
      .eq("session_id", firstSession);
    assert.ok(outsiderUpdate.error || (outsiderUpdate.data ?? []).length === 0);
    const outsiderDelete = await outsiderClient
      .from("hq_operator_session_audit")
      .delete()
      .eq("session_id", firstSession);
    assert.ok(outsiderDelete.error || true);
    const { data: stillPresent } = await admin
      .from("hq_operator_session_audit")
      .select("id")
      .eq("session_id", firstSession);
    assert.equal((stillPresent ?? []).length, 2);

    const ownerClient = await clientFor(ownerEmail);
    const ownerRead = await ownerClient.from("hq_operator_session_audit").select("session_id");
    assert.equal((ownerRead.data ?? []).length, 0);

    const activeSet = await ownerClient.rpc("set_active_venue", { p_venue_id: venueId });
    assert.equal(activeSet.error, null);
    const customerTransfer = await ownerClient.rpc("transfer_venue_ownership", {
      p_from_staff_id: ownerStaff.id,
      p_to_staff_id: successorStaff.id,
    });
    assert.equal(customerTransfer.error, null, customerTransfer.error?.message ?? customerTransfer.data?.error);
    assert.equal(customerTransfer.data?.ok, true, JSON.stringify(customerTransfer.data));
    const { data: transferredVenue } = await admin.from("venues").select("owner_user_id").eq("id", venueId).single();
    assert.equal(transferredVenue?.owner_user_id, successor.id);
    const { data: transferredStaff } = await admin
      .from("venue_staff")
      .select("id, is_owner")
      .eq("venue_id", venueId);
    assert.equal(transferredStaff?.find((row) => row.id === successorStaff.id)?.is_owner, true);
    assert.equal(transferredStaff?.find((row) => row.id === ownerStaff.id)?.is_owner, false);

    void outsider;
  });
});
