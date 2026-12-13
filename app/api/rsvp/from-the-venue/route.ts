import { NextResponse } from "next/server";

import { createClient } from "@/integrations/supabase/server";
import {
  buildFromTheVenueItems,
  fromTheVenueHasContent,
} from "@/lib/planning-tips/from-the-venue";
import type { PublishedPlanningTip } from "@/lib/planning-tips/types";
import {
  projectGuideForGuests,
  type VenueGuideRaw,
} from "@/lib/venue-guide/audience";

type ConciergeContext = {
  venueInfo?: VenueGuideRaw | null;
  error?: string;
};

function mapTips(raw: unknown): PublishedPlanningTip[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((row): row is Record<string, unknown> => !!row && typeof row === "object")
    .map((row) => ({
      id: String(row.id ?? ""),
      category: typeof row.category === "string" ? row.category : "General",
      title: typeof row.title === "string" ? row.title : "",
      body: typeof row.body === "string" ? row.body : "",
      sortOrder: typeof row.sortOrder === "number" ? row.sortOrder : 0,
    }))
    .filter((t) => t.id && t.title);
}

/**
 * GET /api/rsvp/from-the-venue?token=
 * Guest-facing venue info + tips. Empty → hasContent false (no UI chrome).
 */
export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  if (!token) return NextResponse.json({ error: "missing_token" }, { status: 400 });

  const supabase = await createClient();
  const [ctxRes, tipsRes] = await Promise.all([
    supabase.rpc("get_guest_concierge_context", { p_rsvp_token: token }),
    supabase.rpc("get_planning_tips_for_guest", { p_rsvp_token: token }),
  ]);

  if (ctxRes.error) {
    return NextResponse.json({ error: ctxRes.error.message }, { status: 500 });
  }
  const ctx = ctxRes.data as ConciergeContext | null;
  if (!ctx || ctx.error) {
    return NextResponse.json({ error: "invalid_token" }, { status: 401 });
  }
  if (tipsRes.error) {
    return NextResponse.json({ error: tipsRes.error.message }, { status: 500 });
  }

  const guide = projectGuideForGuests(ctx.venueInfo ?? null);
  const tips = mapTips(tipsRes.data);
  const hasContent = fromTheVenueHasContent({ guide, tips });
  if (!hasContent) {
    return NextResponse.json({ hasContent: false, items: [], groups: [] });
  }

  const items = buildFromTheVenueItems({ guide, tips });
  const groupOrder: string[] = [];
  const grouped = new Map<string, typeof items>();
  for (const item of items) {
    const cat = item.category?.trim() || "From the venue";
    if (!grouped.has(cat)) {
      grouped.set(cat, []);
      groupOrder.push(cat);
    }
    grouped.get(cat)!.push(item);
  }

  return NextResponse.json({
    hasContent: true,
    items,
    groups: groupOrder.map((category) => ({
      category,
      items: grouped.get(category) ?? [],
    })),
  });
}
