import { NextResponse } from "next/server";

import { createClient } from "@/integrations/supabase/server";
import { groupPlanningTipsByCategory } from "@/lib/planning-tips/filters";
import type { PublishedPlanningTip } from "@/lib/planning-tips/types";

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  if (!token) return NextResponse.json({ error: "missing_token" }, { status: 400 });

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_planning_tips_for_portal", {
    p_token: token,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (data == null) return NextResponse.json({ tips: [], groups: [], hasTips: false });

  const raw = Array.isArray(data) ? data : [];
  const tips: PublishedPlanningTip[] = raw
    .filter((row): row is Record<string, unknown> => !!row && typeof row === "object")
    .map((row) => ({
      id: String(row.id ?? ""),
      category: typeof row.category === "string" ? row.category : "General",
      title: typeof row.title === "string" ? row.title : "",
      body: typeof row.body === "string" ? row.body : "",
      sortOrder: typeof row.sortOrder === "number" ? row.sortOrder : 0,
    }))
    .filter((t) => t.id && t.title);

  const groups = groupPlanningTipsByCategory(tips);
  return NextResponse.json({
    tips,
    groups,
    hasTips: tips.length > 0,
  });
}
