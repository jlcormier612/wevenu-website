/**
 * GET  /api/portal/guest-count?token=...
 *      Live suggested count, lock state, last submission, pending change request.
 *
 * POST /api/portal/guest-count
 *      Body: { token, count, note? } — first final submit only (locks after).
 *      Body: { token, count, reason?, action: "request_change" } — locked change request.
 */

import { NextResponse } from "next/server";
import { createClient } from "@/integrations/supabase/server";

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  if (!token) return NextResponse.json({ error: "missing_token" }, { status: 400 });

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_guest_count_status", { p_token: token });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data || (data as Record<string, unknown>).error) {
    return NextResponse.json({ error: "invalid_token" }, { status: 401 });
  }

  return NextResponse.json(data);
}

export async function POST(request: Request) {
  const body = await request.json() as {
    token?: string;
    count?: number;
    note?: string;
    reason?: string;
    action?: string;
  };
  const { token, count } = body;
  if (!token || count === undefined || count === null) {
    return NextResponse.json({ ok: false, error: "missing_params" }, { status: 400 });
  }

  const supabase = await createClient();

  if (body.action === "request_change") {
    const { data, error } = await supabase.rpc("request_guest_count_change", {
      p_token: token,
      p_count: count,
      p_reason: body.reason ?? null,
    });
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    return NextResponse.json(data ?? { ok: false });
  }

  const { data, error } = await supabase.rpc("submit_guest_count", {
    p_token: token,
    p_count: count,
    p_note: body.note ?? null,
  });
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });

  return NextResponse.json(data ?? { ok: false });
}
