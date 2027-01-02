import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/integrations/supabase/server";

type SearchHit = {
  id: string;
  kind: string;
  title: string;
  subtitle: string | null;
  link: string;
  emoji: string;
};

function clientTitle(row: {
  first_name: string | null;
  last_name: string | null;
  partner_first_name: string | null;
  partner_last_name: string | null;
}): string {
  const primary = [row.first_name, row.last_name].filter(Boolean).join(" ").trim();
  const partner = [row.partner_first_name, row.partner_last_name].filter(Boolean).join(" ").trim();
  if (primary && partner) return `${primary} & ${partner}`;
  return primary || partner || "Client";
}

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q") ?? "";
  if (!q.trim()) return NextResponse.json({ results: [] });

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("search_global", {
    p_query: q.trim(),
    p_limit: 5,
  });

  if (error) return NextResponse.json({ results: [], error: error.message }, { status: 500 });

  const result = data as { results?: SearchHit[]; error?: string } | null;
  if (result?.error) return NextResponse.json({ results: [], error: result.error }, { status: 401 });

  const results = [...(result?.results ?? [])];
  const term = q.trim().replace(/[%_,]/g, " ").replace(/\s+/g, " ").trim();
  if (term) {
    let clientQuery = supabase
      .from("clients")
      .select("id, first_name, last_name, partner_first_name, partner_last_name, email, status, events!inner(id, status)")
      .neq("status", "cancelled")
      .in("events.status", ["confirmed", "in_progress", "complete"]);
    for (const token of term.split(" ")) {
      const pattern = `%${token}%`;
      clientQuery = clientQuery.or([
        `first_name.ilike.${pattern}`,
        `last_name.ilike.${pattern}`,
        `partner_first_name.ilike.${pattern}`,
        `partner_last_name.ilike.${pattern}`,
        `email.ilike.${pattern}`,
      ].join(","));
    }
    const { data: clients } = await clientQuery.limit(5);
    const seen = new Set(results.filter((row) => row.kind === "client").map((row) => row.id));
    for (const client of clients ?? []) {
      if (seen.has(client.id)) continue;
      results.push({
        id: client.id,
        kind: "client",
        title: clientTitle(client),
        subtitle: client.email || "Client",
        link: `/clients/${client.id}`,
        emoji: "💍",
      });
    }
  }

  return NextResponse.json({ results });
}
