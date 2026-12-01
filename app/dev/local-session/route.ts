import { readFile } from "node:fs/promises";

import { NextResponse } from "next/server";
import { cookies } from "next/headers";

/**
 * Local-only screenshot helper. Not linked from product UI.
 * Disabled outside development. POST body tokens, or GET ?from=/tmp/...session.json
 * for browser navigation during local evidence capture.
 */
async function applySession(body: {
  access_token?: string;
  refresh_token?: string;
  expires_at?: number;
}) {
  if (!body?.access_token || !body?.refresh_token) {
    return NextResponse.json({ ok: false, message: "missing tokens" }, { status: 400 });
  }

  const projectRef = process.env.NEXT_PUBLIC_SUPABASE_URL
    ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0]
    : null;
  if (!projectRef) {
    return NextResponse.json({ ok: false, message: "missing supabase url" }, { status: 500 });
  }

  // Pass raw JSON — Next cookie store encodes once. Do not pre-encodeURIComponent.
  const payload = JSON.stringify({
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    expires_at: body.expires_at,
    expires_in: 3600,
    token_type: "bearer",
  });
  const name = `sb-${projectRef}-auth-token`;
  const jar = await cookies();
  jar.set(name, payload, {
    path: "/",
    sameSite: "lax",
    // localhost HTTP — Secure would drop the cookie in some agents
    secure: false,
    httpOnly: true,
  });

  return null;
}

export async function POST(request: Request) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  const body = (await request.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
    expires_at?: number;
  } | null;
  const err = await applySession(body ?? {});
  if (err) return err;
  return NextResponse.json({ ok: true });
}

export async function GET(request: Request) {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  const url = new URL(request.url);
  const from = url.searchParams.get("from");
  const next = url.searchParams.get("next") || "/setup-hub/make-htc-yours";
  // Only allow the fixed local evidence session file path.
  if (from !== "/tmp/htc-usability-session.json") {
    return NextResponse.json({ ok: false, message: "invalid from" }, { status: 400 });
  }
  const raw = await readFile(from, "utf8");
  const body = JSON.parse(raw) as {
    access_token?: string;
    refresh_token?: string;
    expires_at?: number;
  };
  const err = await applySession(body);
  if (err) return err;
  if (!next.startsWith("/") || next.startsWith("//")) {
    return NextResponse.json({ ok: false, message: "invalid next" }, { status: 400 });
  }
  return NextResponse.redirect(new URL(next, url.origin));
}
