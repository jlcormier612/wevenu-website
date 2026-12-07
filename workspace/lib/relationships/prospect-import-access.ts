import { roleHasPermission } from "@/lib/program4/permissions";
import type { TeamRole } from "@/lib/program4/types";

/** Staff session plus edit_relationships. No public import. */
export function prospectImportDecision(
  role: TeamRole | null,
): "ok" | "unauthorized" | "forbidden" {
  if (!role) return "unauthorized";
  return roleHasPermission(role, "edit_relationships") ? "ok" : "forbidden";
}
