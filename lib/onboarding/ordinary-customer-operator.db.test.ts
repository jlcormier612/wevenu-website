/**
 * Local regression coverage for ordinary customer HQ operator access.
 * Uses disposable local fixtures only.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

function loadLocalEnv() {
  return Object.fromEntries(
    readFileSync(".env.local", "utf8")
      .split("\n")
      .filter((line) => line.includes("="))
      .map((line) => {
        const index = line.indexOf("=");
        return [line.slice(0, index), line.slice(index + 1)];
      }),
  );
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

describe("Ordinary customer HQ operator database regression", { skip: !local }, () => {
  it("enters an ordinary venue without changing customer identity or ordinary context", async () => {
    const admin = adminClient();
    const stamp = Date.now();
    const operatorEmail = `ordinary.operator.${stamp}@example.com`;
    const ownerEmail = `ordinary.owner.${stamp}@example.com`;
    const outsiderEmail = `ordinary.outsider.${stamp}@example.com`;
    const operator = await createUser(admin, operatorEmail);
    const owner = await createUser(admin, ownerEmail);
    await createUser(admin, outsiderEmail);

    const { error: adminError } = await admin.from("hq_admins").insert({
      user_id: operator.id,
      is_active: true,
    });
    if (adminError) throw adminError;

    const { data: ordinaryVenue, error: venueError } = await admin
      .from("venues")
      .insert({
        owner_user_id: owner.id,
        name: `Ordinary Review Venue ${stamp}`,
        email: ownerEmail,
        setup_completed: true,
      })
      .select("id, owner_user_id")
      .single();
    if (venueError) throw venueError;

    const { error: staffError } = await admin.from("venue_staff").insert({
      venue_id: ordinaryVenue.id,
      user_id: owner.id,
      full_name: "Ordinary Owner",
      email: ownerEmail,
      role: "owner",
      is_owner: true,
      is_active: true,
      accepted_at: new Date().toISOString(),
      access_title: "administrator",
      title_basis: "administrator",
    });
    if (staffError) throw staffError;

    const { error: enrollmentError } = await admin.from("venue_enrollments").insert({
      venue_name: `Ordinary Review Venue ${stamp}`,
      owner_email: ownerEmail,
      owner_first_name: "Ordinary",
      owner_last_name: "Owner",
      onboarding_type: "self_setup",
      status: "activated",
      venue_id: ordinaryVenue.id,
    });
    if (enrollmentError) throw enrollmentError;

    const { data: wgEnrollment, error: wgError } = await admin
      .from("venue_enrollments")
      .insert({
        venue_name: `Ordinary White Glove ${stamp}`,
        owner_email: `ordinary.wg.${stamp}@example.com`,
        owner_first_name: "White",
        owner_last_name: "Glove",
        onboarding_type: "white_glove",
        status: "pending",
        white_glove_status: "waiting",
      })
      .select("id")
      .single();
    if (wgError) throw wgError;
    const wgOwner = await createUser(admin, `ordinary.wg.${stamp}@example.com`);
    const wgProvision = await admin.rpc("provision_enrollment_venue", {
      p_enrollment_id: wgEnrollment.id,
      p_owner_user_id: wgOwner.id,
    });
    if (wgProvision.error) throw wgProvision.error;

    const operatorClient = await clientFor(operatorEmail);
    const ordinaryActiveBefore = psql(
      `select coalesce(active_venue_id::text, '') from public.venue_staff_active_context where user_id = '${operator.id}'`,
    );

    const outsiderClient = await clientFor(outsiderEmail);
    const outsiderStart = await outsiderClient.rpc("hq_start_ordinary_customer_operator_context", {
      p_venue_id: ordinaryVenue.id,
      p_ttl_seconds: 7200,
    });
    assert.equal(outsiderStart.data?.ok, false);
    assert.equal(outsiderStart.data?.error, "not_hq_admin");

    const whiteGloveStart = await operatorClient.rpc("hq_start_ordinary_customer_operator_context", {
      p_venue_id: wgProvision.data,
      p_ttl_seconds: 7200,
    });
    assert.equal(whiteGloveStart.data?.ok, false);
    assert.equal(whiteGloveStart.data?.error, "white_glove_venue_uses_existing_entry");

    const started = await operatorClient.rpc("hq_start_ordinary_customer_operator_context", {
      p_venue_id: ordinaryVenue.id,
      p_ttl_seconds: 7200,
    });
    assert.equal(started.error, null, started.error?.message);
    assert.equal(started.data?.ok, true, JSON.stringify(started.data));
    assert.equal(started.data?.purpose, "customer_configure");
    const sessionId = started.data?.session_id as string;

    const active = await operatorClient.rpc("hq_get_operator_venue_context");
    assert.equal(active.data?.active, true);
    assert.equal(active.data?.venue_id, ordinaryVenue.id);
    assert.equal(active.data?.purpose, "customer_configure");

    const { data: venueDuring } = await admin
      .from("venues")
      .select("owner_user_id")
      .eq("id", ordinaryVenue.id)
      .single();
    assert.equal(venueDuring?.owner_user_id, owner.id);
    const { data: operatorMembership } = await admin
      .from("venue_staff")
      .select("id")
      .eq("venue_id", ordinaryVenue.id)
      .eq("user_id", operator.id);
    assert.equal((operatorMembership ?? []).length, 0);
    const { data: enrollmentDuring } = await admin
      .from("venue_enrollments")
      .select("status, onboarding_type, access_email_sent_at")
      .eq("venue_id", ordinaryVenue.id)
      .single();
    assert.equal(enrollmentDuring?.status, "activated");
    assert.equal(enrollmentDuring?.onboarding_type, "self_setup");
    assert.equal(enrollmentDuring?.access_email_sent_at, null);
    assert.equal(
      psql(`select coalesce(active_venue_id::text, '') from public.venue_staff_active_context where user_id = '${operator.id}'`),
      ordinaryActiveBefore,
    );

    const { data: startRows } = await admin
      .from("hq_operator_session_audit")
      .select("event_kind, purpose, venue_id, actor_user_id")
      .eq("session_id", sessionId);
    assert.equal((startRows ?? []).filter((row) => row.event_kind === "start").length, 1);
    assert.equal(startRows?.[0]?.purpose, "customer_configure");

    const ended = await operatorClient.rpc("hq_end_operator_venue_context");
    assert.equal(ended.error, null);
    const repeated = await operatorClient.rpc("hq_end_operator_venue_context");
    assert.equal(repeated.error, null);
    const { data: history } = await admin
      .from("hq_operator_session_audit")
      .select("event_kind, end_reason")
      .eq("session_id", sessionId);
    assert.equal((history ?? []).filter((row) => row.event_kind === "end").length, 1);
    assert.equal(history?.find((row) => row.event_kind === "end")?.end_reason, "explicit_return");

    const reentered = await operatorClient.rpc("hq_start_ordinary_customer_operator_context", {
      p_venue_id: ordinaryVenue.id,
      p_ttl_seconds: 7200,
    });
    assert.equal(reentered.data?.ok, true);
    assert.notEqual(reentered.data?.session_id, sessionId);
    await operatorClient.rpc("hq_end_operator_venue_context");

    const { data: venueAfter } = await admin
      .from("venues")
      .select("owner_user_id")
      .eq("id", ordinaryVenue.id)
      .single();
    assert.equal(venueAfter?.owner_user_id, owner.id);

    const { data: unenrolled, error: unenrolledError } = await admin
      .from("venues")
      .insert({
        owner_user_id: owner.id,
        name: `Ordinary Unenrolled Venue ${stamp}`,
        email: ownerEmail,
        setup_completed: true,
      })
      .select("id, owner_user_id")
      .single();
    if (unenrolledError) throw unenrolledError;
    const unenrolledStart = await operatorClient.rpc("hq_start_ordinary_customer_operator_context", {
      p_venue_id: unenrolled.id,
      p_ttl_seconds: 7200,
    });
    assert.equal(unenrolledStart.error, null, unenrolledStart.error?.message);
    assert.equal(unenrolledStart.data?.ok, true, JSON.stringify(unenrolledStart.data));
    assert.equal(unenrolledStart.data?.purpose, "customer_configure");
    await operatorClient.rpc("hq_end_operator_venue_context");
    const { data: unenrolledAfter } = await admin
      .from("venues")
      .select("owner_user_id")
      .eq("id", unenrolled.id)
      .single();
    assert.equal(unenrolledAfter?.owner_user_id, owner.id);
    void randomUUID;
  });
});
