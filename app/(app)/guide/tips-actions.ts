"use server";

import { createClient } from "@/integrations/supabase/server";
import {
  normalizePlanningTipAudience,
} from "@/lib/planning-tips/filters";
import type { PlanningTip, PlanningTipAudience } from "@/lib/planning-tips/types";
import { getCurrentVenue } from "@/lib/venue/service";

type DbRow = {
  id: string;
  venue_id: string;
  category: string;
  title: string;
  body: string;
  published: boolean;
  audience: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

function mapRow(row: DbRow): PlanningTip {
  return {
    id: row.id,
    venueId: row.venue_id,
    category: row.category,
    title: row.title,
    body: row.body ?? "",
    published: row.published === true,
    audience: normalizePlanningTipAudience(row.audience),
    sortOrder: row.sort_order ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function loadPlanningTipsAction(): Promise<PlanningTip[]> {
  const venue = await getCurrentVenue();
  if (!venue) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("venue_planning_tips")
    .select("*")
    .eq("venue_id", venue.id)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (error || !data) return [];
  return (data as DbRow[]).map(mapRow);
}

export type UpsertPlanningTipInput = {
  id?: string;
  category: string;
  title: string;
  body: string;
  published: boolean;
  audience: PlanningTipAudience;
  sortOrder?: number;
};

export async function upsertPlanningTipAction(
  input: UpsertPlanningTipInput,
): Promise<{ ok: boolean; tip?: PlanningTip; error?: string }> {
  try {
    const venue = await getCurrentVenue();
    if (!venue) return { ok: false, error: "No venue found." };

    const category = input.category.trim() || "General";
    const title = input.title.trim();
    if (!title) return { ok: false, error: "Title is required." };

    const audience = normalizePlanningTipAudience(input.audience);
    const now = new Date().toISOString();
    const supabase = await createClient();

    if (input.id) {
      const { data, error } = await supabase
        .from("venue_planning_tips")
        .update({
          category,
          title,
          body: input.body ?? "",
          published: input.published === true,
          audience,
          sort_order: input.sortOrder ?? 0,
          updated_at: now,
        })
        .eq("id", input.id)
        .eq("venue_id", venue.id)
        .select("*")
        .maybeSingle<DbRow>();
      if (error) return { ok: false, error: error.message };
      if (!data) return { ok: false, error: "Tip not found." };
      return { ok: true, tip: mapRow(data) };
    }

    const { data, error } = await supabase
      .from("venue_planning_tips")
      .insert({
        venue_id: venue.id,
        category,
        title,
        body: input.body ?? "",
        published: input.published === true,
        audience,
        sort_order: input.sortOrder ?? 0,
        updated_at: now,
      })
      .select("*")
      .maybeSingle<DbRow>();
    if (error) return { ok: false, error: error.message };
    if (!data) return { ok: false, error: "Could not create tip." };
    return { ok: true, tip: mapRow(data) };
  } catch (err) {
    const message = err instanceof Error && err.message ? err.message : "Could not save tip.";
    return { ok: false, error: message };
  }
}

export async function deletePlanningTipAction(
  tipId: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const venue = await getCurrentVenue();
    if (!venue) return { ok: false, error: "No venue found." };
    const supabase = await createClient();
    const { error } = await supabase
      .from("venue_planning_tips")
      .delete()
      .eq("id", tipId)
      .eq("venue_id", venue.id);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error && err.message ? err.message : "Could not delete tip.";
    return { ok: false, error: message };
  }
}
