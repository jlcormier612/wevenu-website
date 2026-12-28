import { readFileSync } from "node:fs";

/** Pages whose content loads in separate sections, listed in the order they appear on screen. */
const SECTIONS: Record<string, string[]> = {
  "app/(app)/dashboard/page.tsx": [
    "components/dashboard/dashboard-header-island.tsx",
    "components/dashboard/dashboard-snapshot-island.tsx",
    "components/dashboard/dashboard-focus-island.tsx",
  ],
  "app/(app)/leads/page.tsx": ["components/leads/leads-list-island.tsx", "lib/leads/list-page-query.ts"],
  "app/(app)/clients/[id]/page.tsx": ["app/(app)/clients/[id]/booked-workspace-detail.tsx"],
};

/** A page's source together with the sections it loads. */
export function readPage(page: string): string {
  return [page, ...(SECTIONS[page] ?? [])].map((file) => readFileSync(file, "utf8")).join("\n");
}
