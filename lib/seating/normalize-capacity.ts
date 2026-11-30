/**
 * Align seating RPC payloads with guest-seating capacity truth.
 *
 * get_seating_data / get_operational_seating_plan sum raw floor_plan_objects.capacity
 * for every table_* object. Specialty inventory placed via portal inherits shape-meta
 * default_capacity (often 8). Application layer nulls those capacities for stats and
 * occupancy without rewriting historical rows.
 */

import { objectProvidesGuestSeating } from "@/lib/floor-plans/specialty-furniture";

type SeatingTableRow = {
  id?: string;
  label?: string | null;
  capacity?: number | null;
  displayShape?: string | null;
  guests?: unknown;
  [key: string]: unknown;
};

function isGuestSeatingTable(table: SeatingTableRow): boolean {
  const shape = (table.displayShape ?? "").toLowerCase();
  const objectType =
    shape === "oval" ? "table_oval"
    : shape === "round" || shape === "cocktail" ? "table_round"
    : "table_rect";
  return objectProvidesGuestSeating({
    objectType,
    label: table.label,
    capacity: table.capacity,
  });
}

/**
 * Mutates a successful seating payload in place for capacity consistency.
 * Error / non-object bodies are returned unchanged.
 */
export function normalizeSeatingCapacityPayload(
  body: Record<string, unknown>,
): Record<string, unknown> {
  if (body.ok === false || body.error) return body;
  const tablesRaw = body.tables;
  if (!Array.isArray(tablesRaw)) return body;

  const tables = tablesRaw as SeatingTableRow[];
  const normalizedTables = tables.map((table) => {
    if (isGuestSeatingTable(table)) return table;
    if (table.capacity == null) return table;
    return { ...table, capacity: null };
  });

  const guestSeatingTables = normalizedTables.filter(isGuestSeatingTable);
  const totalCapacity = guestSeatingTables.reduce((sum, t) => {
    const c = t.capacity;
    return sum + (typeof c === "number" && Number.isFinite(c) && c > 0 ? c : 0);
  }, 0);

  const stats = (body.stats && typeof body.stats === "object")
    ? { ...(body.stats as Record<string, unknown>) }
    : null;

  if (stats) {
    stats.totalCapacity = totalCapacity;
    stats.tableCount = guestSeatingTables.length;
  }

  return {
    ...body,
    tables: normalizedTables,
    ...(stats ? { stats } : {}),
  };
}
