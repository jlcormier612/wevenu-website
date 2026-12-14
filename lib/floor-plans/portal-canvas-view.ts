/**
 * Couple portal floor-plan view math — fit-to-view zoom so the whole room
 * is visible in the viewport (matches Guest Seating canvas behavior).
 */

export const PORTAL_FLOOR_PLAN_ZOOM = {
  min: 0.25,
  max: 2.5,
  step: 0.15,
  /** Soft cap on auto-fit so tiny rooms don't explode to fill the pane. */
  fitMax: 1.5,
  padPx: 28,
} as const;

/**
 * Zoom factor that fits the full canvas inside the available viewport,
 * clamped to [min, fitMax] for auto-fit (manual zoom may go higher).
 */
export function fitCanvasZoom(input: {
  canvasW: number;
  canvasH: number;
  availW: number;
  availH: number;
  minZoom?: number;
  maxZoom?: number;
}): number {
  const canvasW = Math.max(1, Number(input.canvasW) || 1);
  const canvasH = Math.max(1, Number(input.canvasH) || 1);
  const availW = Math.max(1, Number(input.availW) || 1);
  const availH = Math.max(1, Number(input.availH) || 1);
  const minZoom = input.minZoom ?? PORTAL_FLOOR_PLAN_ZOOM.min;
  const maxZoom = input.maxZoom ?? PORTAL_FLOOR_PLAN_ZOOM.fitMax;
  const next = Math.min(availW / canvasW, availH / canvasH, maxZoom);
  return Math.max(minZoom, next);
}

export function clampPortalFloorPlanZoom(zoom: number): number {
  const z = Number(zoom);
  if (!Number.isFinite(z)) return 1;
  return Math.min(
    PORTAL_FLOOR_PLAN_ZOOM.max,
    Math.max(PORTAL_FLOOR_PLAN_ZOOM.min, z),
  );
}
