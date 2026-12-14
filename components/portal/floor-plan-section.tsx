"use client";

/**
 * Couple Floor Plan section:
 * - Zero offers / no shared plans → waiting state
 * - One offer → venue seeds working layout (auto-shared)
 * - Multiple offers → selection establishes working layout (no preference approval)
 * - Move unlocked furniture / add tables only when permitted (server-enforced)
 * - Furniture submit/review is separate from layout selection
 */

import * as React from "react";

import { FloorPlanShapeSvg, DISPLAY_SHAPE_STYLE } from "@/components/floor-plan/floor-plan-shapes";
import { FloorPlanSubmitConfirmDialog } from "@/components/portal/floor-plan-submit-confirm-dialog";
import { OBJECT_STYLE } from "@/lib/floor-plans/constants";
import {
  clampCenterInRoom,
  clientPointToSvgUser,
} from "@/lib/floor-plans/pointer-canvas";
import {
  clampPortalFloorPlanZoom,
  fitCanvasZoom,
  PORTAL_FLOOR_PLAN_ZOOM,
} from "@/lib/floor-plans/portal-canvas-view";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  floorPlanCapacityNeedsAttention,
  formatFloorPlanCapacityCompact,
  formatFloorPlanCapacitySentence,
  summarizeFloorPlanCapacity,
} from "@/lib/floor-plans/capacity";
import {
  clientLayoutStatusLabel,
  clientMayEditLayout,
  clientMaySubmitLayout,
  normalizeClientLayoutStatus,
} from "@/lib/floor-plans/client-layout-review";
import {
  portalFloorPlanEditingHelpItems,
  portalFloorPlanGuidance,
} from "@/lib/floor-plans/portal-guidance";
import type { DisplayShape, ObjectType } from "@/lib/floor-plans/types";
import { resolveDisplayShape } from "@/lib/floor-plans/resolve-display-shape";
import type {
  PortalFloorPlanCatalogItem,
  PortalFloorPlanDetail,
  PortalFloorPlanFurnitureCatalog,
  PortalFloorPlanObject,
  PortalFloorPlanOfferSummary,
  PortalFloorPlanSummary,
} from "@/lib/portal/types";
import { catalogLimitLabel, isLimitReason } from "@/lib/portal/floor-plan-catalog-limit";
import {
  catalogItemShowsSeatingCapacity,
  effectiveGuestSeatingCapacity,
} from "@/lib/floor-plans/specialty-furniture";

const SAGE = "#5F8A5B";
const SEATABLE = new Set(["table_round", "table_rect", "table_oval"]);

function formatInches(n: number | null | undefined): string | null {
  if (n == null || !Number.isFinite(Number(n)) || Number(n) <= 0) return null;
  return `${Math.round(Number(n))}"`;
}

function catalogDimsLabel(item: PortalFloorPlanCatalogItem): string {
  const w = formatInches(item.placeWidth ?? item.width);
  const h = formatInches(item.placeHeight ?? item.length);
  if (w && h) return `${w} × ${h}`;
  if (w) return w;
  return "Dimensions not set";
}

/** Customer-facing furniture shape — never expose raw object_type keys. */
function catalogShapeLabel(item: PortalFloorPlanCatalogItem): string {
  const shape = (item.shape ?? "").trim().toLowerCase();
  if (shape === "round") return "Round";
  if (shape === "rectangular" || shape === "rect") return "Rectangular";
  if (shape === "square") return "Square";
  if (shape === "oval") return "Oval";
  if (shape === "cocktail") return "Cocktail";
  if (shape) return shape.charAt(0).toUpperCase() + shape.slice(1);
  const t = (item.objectType ?? "").toLowerCase();
  if (t === "table_round") return "Round table";
  if (t === "table_rect") return "Rectangular table";
  if (t === "table_oval") return "Oval table";
  if (t === "cake_table") return "Cake table";
  if (t === "gift_table") return "Gift table";
  if (t === "bar") return "Bar";
  return "Table";
}

/** Customer-facing catalog title — strip object_type jargon from API names. */
function catalogItemTitle(item: PortalFloorPlanCatalogItem): string {
  const raw = (item.name ?? "").trim();
  if (!raw) return catalogShapeLabel(item);
  const normalized = raw.toLowerCase().replace(/[_-]+/g, " ");
  if (/ceremony\s*row/.test(normalized)) return "Ceremony row";
  if (/table\s*rect/.test(normalized) || normalized === "rect" || normalized === "rectangular") {
    return "Rectangular table";
  }
  if (/table\s*round/.test(normalized) || normalized === "round") return "Round table";
  if (/table\s*oval/.test(normalized) || normalized === "oval") return "Oval table";
  if (/cake/.test(normalized)) return "Cake table";
  if (/gift/.test(normalized)) return "Gift table";
  if (normalized === "bar") return "Bar";
  // "Add another …" plan-type prefixes — keep human prefix when present.
  const addAnother = raw.match(/^add another\s+(.+)$/i);
  if (addAnother) {
    const rest = catalogItemTitle({ ...item, name: addAnother[1]! });
    return `Add another ${rest.replace(/^add another\s+/i, "")}`;
  }
  if (/table_(rect|round|oval)|object_type/i.test(raw)) return catalogShapeLabel(item);
  return raw;
}

function catalogCapacityLabel(item: PortalFloorPlanCatalogItem): string {
  if (!catalogItemShowsSeatingCapacity(item)) return "";
  const n = Math.round(Number(item.capacity));
  return ` · ${n} seat${n === 1 ? "" : "s"}`;
}

/** Matching-layout adds use a server safety cap — never present as venue stock. */
function planTypeAvailabilityLabel(item: PortalFloorPlanCatalogItem): string {
  if (!item.addable) return " · Cannot add more right now";
  return " · You can add another like this";
}

function renderObjectStatic(obj: PortalFloorPlanObject): React.ReactNode {
  const legacyStyle = OBJECT_STYLE[obj.objectType as ObjectType] ?? OBJECT_STYLE.other;
  const shape = resolveDisplayShape({
    displayShape: obj.displayShape,
    objectType: obj.objectType,
    width: obj.width,
    height: obj.height,
    label: obj.label,
  });
  const style = DISPLAY_SHAPE_STYLE[shape] ?? legacyStyle;
  const fill = obj.color ?? style.fill;
  const hw = obj.width / 2;
  const hh = obj.height / 2;
  const fontSize = Math.max(9, Math.min(13, obj.width / 6));
  const transform = `rotate(${obj.rotation}, ${obj.x}, ${obj.y})`;
  const guestCapacity = effectiveGuestSeatingCapacity({
    objectType: obj.objectType,
    label: obj.label,
    capacity: obj.capacity,
  });
  const showCapacity = SEATABLE.has(obj.objectType) && guestCapacity != null;

  return (
    <g key={obj.id} transform={transform}>
      {obj.objectType === "text_label" ? null : (
        <FloorPlanShapeSvg
          shape={shape} x={obj.x} y={obj.y} width={obj.width} height={obj.height}
          fill={fill} stroke={style.stroke} strokeWidth={1.5}
        />
      )}
      {obj.objectType !== "text_label" && obj.label ? (
        <text x={obj.x} y={showCapacity ? obj.y - 5 : obj.y} textAnchor="middle" dominantBaseline="middle"
          fontSize={fontSize} fill={style.textFill} fontFamily="sans-serif">
          {obj.label}
        </text>
      ) : null}
      {showCapacity ? (
        <text x={obj.x} y={obj.label ? obj.y + 9 : obj.y} textAnchor="middle" dominantBaseline="middle"
          fontSize={Math.max(8, fontSize - 2)} fill={style.textFill} fontFamily="sans-serif" opacity={0.85}>
          {guestCapacity} seats
        </text>
      ) : null}
      {obj.objectType === "text_label" && (
        <text x={obj.x} y={obj.y} textAnchor="middle" dominantBaseline="middle"
          fontSize={13} fill={style.textFill} fontFamily="sans-serif" fontWeight="500">
          {obj.label ?? "Label"}
        </text>
      )}
      {obj.locked ? (
        <circle cx={obj.x + hw - 6} cy={obj.y - hh + 6} r={5} fill="#64748b" opacity={0.85} />
      ) : null}
    </g>
  );
}

function LayoutPreviewSvg({
  planName,
  roomWidthFt,
  roomDepthFt,
  backgroundImageUrl,
  backgroundImageOpacity,
  objects,
}: {
  planName: string;
  roomWidthFt: number;
  roomDepthFt: number;
  backgroundImageUrl?: string | null;
  backgroundImageOpacity?: number;
  objects: PortalFloorPlanObject[];
}) {
  const roomW = Number(roomWidthFt) * 12 || 800;
  const roomH = Number(roomDepthFt) * 12 || 600;
  let maxX = roomW;
  let maxY = roomH;
  for (const obj of objects) {
    const hw = Number(obj.width) / 2 || 0;
    const hh = Number(obj.height) / 2 || 0;
    maxX = Math.max(maxX, Number(obj.x) + hw);
    maxY = Math.max(maxY, Number(obj.y) + hh);
  }
  const canvasW = Math.ceil(maxX);
  const canvasH = Math.ceil(maxY);
  const viewportRef = React.useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = React.useState(1);

  function fitPlan() {
    const el = viewportRef.current;
    if (!el) return;
    const pad = PORTAL_FLOOR_PLAN_ZOOM.padPx;
    setZoom(
      fitCanvasZoom({
        canvasW,
        canvasH,
        availW: Math.max(120, el.clientWidth - pad * 2),
        availH: Math.max(120, el.clientHeight - pad * 2),
      }),
    );
  }

  React.useEffect(() => {
    fitPlan();
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => fitPlan());
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refit when canvas size changes
  }, [canvasW, canvasH]);

  return (
    <div className="relative overflow-hidden bg-[#F7F5F1]">
      <div className="absolute top-2 right-2 z-10 flex items-center gap-1 rounded-lg border border-[#E6E3DC] bg-white/95 p-1 shadow-sm">
        <button
          type="button"
          className="min-h-9 min-w-9 rounded-md px-2 text-sm font-medium text-[#446B56]"
          onClick={() => setZoom((z) => clampPortalFloorPlanZoom(z + PORTAL_FLOOR_PLAN_ZOOM.step))}
          aria-label="Zoom in"
          data-testid="floor-plan-preview-zoom-in"
        >
          +
        </button>
        <button
          type="button"
          className="min-h-9 min-w-9 rounded-md px-2 text-sm font-medium text-[#446B56]"
          onClick={() => setZoom((z) => clampPortalFloorPlanZoom(z - PORTAL_FLOOR_PLAN_ZOOM.step))}
          aria-label="Zoom out"
          data-testid="floor-plan-preview-zoom-out"
        >
          −
        </button>
        <button
          type="button"
          className="min-h-9 rounded-md px-2 text-xs font-semibold text-[#446B56]"
          onClick={() => fitPlan()}
          data-testid="floor-plan-preview-fit"
        >
          Fit plan
        </button>
      </div>
      <div
        ref={viewportRef}
        className="overflow-auto p-3 max-h-[min(50vh,520px)] min-h-[220px]"
        data-testid="floor-plan-preview-viewport"
      >
        <div
          className="mx-auto"
          style={{ width: canvasW * zoom, height: canvasH * zoom }}
        >
          <svg
            width={canvasW * zoom}
            height={canvasH * zoom}
            viewBox={`0 0 ${canvasW} ${canvasH}`}
            className="block"
            role="img"
            aria-label={`Layout preview: ${planName}`}
          >
            <rect x={0} y={0} width={canvasW} height={canvasH} fill="#F7F5F1" />
            {backgroundImageUrl && (
              <image
                href={backgroundImageUrl}
                x={0} y={0} width={canvasW} height={canvasH}
                opacity={Number(backgroundImageOpacity ?? 0.25)}
                preserveAspectRatio="xMidYMid slice"
              />
            )}
            {objects.map(renderObjectStatic)}
          </svg>
        </div>
      </div>
    </div>
  );
}

/** Interactive working canvas — drag unlocked objects; locked items show a lock cue. */
function WorkingLayoutCanvas({
  token,
  planName,
  roomWidthFt,
  roomDepthFt,
  backgroundImageUrl,
  backgroundImageOpacity,
  objects,
  editable,
  onObjectsChange,
}: {
  token: string;
  planName: string;
  roomWidthFt: number;
  roomDepthFt: number;
  backgroundImageUrl?: string | null;
  backgroundImageOpacity?: number;
  objects: PortalFloorPlanObject[];
  editable: boolean;
  onObjectsChange: (next: PortalFloorPlanObject[]) => void;
}) {
  const svgRef = React.useRef<SVGSVGElement | null>(null);
  const viewportRef = React.useRef<HTMLDivElement | null>(null);
  const [localObjects, setLocalObjects] = React.useState(objects);
  const [moveError, setMoveError] = React.useState<string | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [removing, setRemoving] = React.useState(false);
  const [zoom, setZoom] = React.useState(1);
  const roomConfigured = Number(roomWidthFt) > 0 && Number(roomDepthFt) > 0;
  const roomW = roomConfigured ? Number(roomWidthFt) * 12 : 800;
  const roomH = roomConfigured ? Number(roomDepthFt) * 12 : 600;
  const dragRef = React.useRef<{
    id: string;
    startUserX: number;
    startUserY: number;
    originX: number;
    originY: number;
    lastX: number;
    lastY: number;
    width: number;
    height: number;
    rotation: number;
  } | null>(null);

  React.useEffect(() => {
    setLocalObjects(objects);
  }, [objects]);

  function onPointerDown(e: React.PointerEvent, obj: PortalFloorPlanObject) {
    setSelectedId(obj.id);
    if (!editable || obj.locked) {
      if (obj.locked) setMoveError("This element is locked by your venue and cannot be moved.");
      return;
    }
    const svg = svgRef.current;
    if (!svg) return;
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const start = clientPointToSvgUser(svg, e.clientX, e.clientY);
    dragRef.current = {
      id: obj.id,
      startUserX: start.x,
      startUserY: start.y,
      originX: Number(obj.x),
      originY: Number(obj.y),
      lastX: Number(obj.x),
      lastY: Number(obj.y),
      width: Number(obj.width) || 0,
      height: Number(obj.height) || 0,
      rotation: Number(obj.rotation) || 0,
    };
    setMoveError(null);
  }

  function onPointerMove(e: React.PointerEvent) {
    const drag = dragRef.current;
    if (!drag) return;
    const svg = svgRef.current;
    if (!svg) return;
    const now = clientPointToSvgUser(svg, e.clientX, e.clientY);
    const rawX = drag.originX + (now.x - drag.startUserX);
    const rawY = drag.originY + (now.y - drag.startUserY);
    const clamped = roomConfigured
      ? clampCenterInRoom(
          rawX,
          rawY,
          drag.width,
          drag.height,
          drag.rotation,
          roomW,
          roomH,
        )
      : { x: rawX, y: rawY };
    drag.lastX = clamped.x;
    drag.lastY = clamped.y;
    setLocalObjects((prev) =>
      prev.map((o) => (o.id === drag.id ? { ...o, x: clamped.x, y: clamped.y } : o)),
    );
  }

  async function onPointerUp() {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    const x = drag.lastX;
    const y = drag.lastY;
    if (Math.abs(x - drag.originX) < 0.5 && Math.abs(y - drag.originY) < 0.5) return;
    try {
      const r = await fetch("/api/portal/floor-plans/move-object", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, objectId: drag.id, x, y }),
      });
      const d = await r.json() as { ok?: boolean; error?: string };
      if (!r.ok || !d.ok) {
        const code = d.error ?? "move_failed";
        setMoveError(
          code === "object_locked" ? "This element is locked by your venue."
            : code === "plan_ready" ? "This layout is Ready — ask your venue to Make Changes if you need edits."
              : code === "outside_room" ? "That placement is outside the room boundary."
                : "Could not save the move.",
        );
        setLocalObjects(objects);
        return;
      }
      const next = localObjects.map((o) => (o.id === drag.id ? { ...o, x, y } : o));
      setLocalObjects(next);
      onObjectsChange(next);
    } catch {
      setMoveError("Could not save the move.");
      setLocalObjects(objects);
    }
  }

  async function removeSelected(confirmUnassign = false) {
    if (!selectedId || !editable) return;
    const obj = localObjects.find((o) => o.id === selectedId);
    if (!obj || obj.locked || !SEATABLE.has(obj.objectType)) return;
    setRemoving(true);
    setMoveError(null);
    try {
      const r = await fetch("/api/portal/floor-plans/remove-object", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, objectId: selectedId, confirmUnassign }),
      });
      const d = await r.json() as { ok?: boolean; error?: string; assignedCount?: number };
      if (d.error === "has_assignments") {
        const n = d.assignedCount ?? 0;
        const ok = window.confirm(
          `This table has ${n} guest${n === 1 ? "" : "s"} assigned. Remove it and return those guests to Unassigned?`,
        );
        if (ok) {
          await removeSelected(true);
        }
        return;
      }
      if (!r.ok || !d.ok) {
        setMoveError(
          d.error === "object_locked" ? "This element is locked by your venue."
            : d.error === "plan_ready" ? "This layout is Ready — ask your venue to Make Changes if you need edits."
              : d.error === "type_not_removable" ? "Only seating tables can be removed here."
                : "Could not remove this element.",
        );
        return;
      }
      const next = localObjects.filter((o) => o.id !== selectedId);
      setLocalObjects(next);
      onObjectsChange(next);
      setSelectedId(null);
    } catch {
      setMoveError("Could not remove this element.");
    } finally {
      setRemoving(false);
    }
  }

  let maxX = roomW;
  let maxY = roomH;
  for (const obj of localObjects) {
    const hw = Number(obj.width) / 2 || 0;
    const hh = Number(obj.height) / 2 || 0;
    maxX = Math.max(maxX, Number(obj.x) + hw);
    maxY = Math.max(maxY, Number(obj.y) + hh);
  }
  const canvasW = Math.ceil(maxX);
  const canvasH = Math.ceil(maxY);

  function fitPlan() {
    const el = viewportRef.current;
    if (!el) return;
    const pad = PORTAL_FLOOR_PLAN_ZOOM.padPx;
    setZoom(
      fitCanvasZoom({
        canvasW,
        canvasH,
        availW: Math.max(120, el.clientWidth - pad * 2),
        availH: Math.max(120, el.clientHeight - pad * 2),
      }),
    );
  }

  React.useEffect(() => {
    fitPlan();
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => fitPlan());
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refit when canvas size changes
  }, [canvasW, canvasH]);

  const selected = localObjects.find((o) => o.id === selectedId) ?? null;
  const canRemove = Boolean(
    editable && selected && !selected.locked && SEATABLE.has(selected.objectType),
  );

  return (
    <div className="space-y-2">
      <div className="relative overflow-hidden rounded-lg border border-[#E6E3DC] bg-[#F7F5F1]">
        <div className="absolute top-2 right-2 z-10 flex items-center gap-1 rounded-lg border border-[#E6E3DC] bg-white/95 p-1 shadow-sm">
          <button
            type="button"
            className="min-h-9 min-w-9 rounded-md px-2 text-sm font-medium text-[#446B56]"
            onClick={() => setZoom((z) => clampPortalFloorPlanZoom(z + PORTAL_FLOOR_PLAN_ZOOM.step))}
            aria-label="Zoom in"
            data-testid="floor-plan-zoom-in"
          >
            +
          </button>
          <button
            type="button"
            className="min-h-9 min-w-9 rounded-md px-2 text-sm font-medium text-[#446B56]"
            onClick={() => setZoom((z) => clampPortalFloorPlanZoom(z - PORTAL_FLOOR_PLAN_ZOOM.step))}
            aria-label="Zoom out"
            data-testid="floor-plan-zoom-out"
          >
            −
          </button>
          <button
            type="button"
            className="min-h-9 rounded-md px-2 text-xs font-semibold text-[#446B56]"
            onClick={() => fitPlan()}
            data-testid="floor-plan-fit-plan"
          >
            Fit plan
          </button>
        </div>
        <div
          ref={viewportRef}
          className="overflow-auto p-3 min-h-[min(340px,55vh)] max-h-[min(70vh,720px)] md:min-h-[420px] md:max-h-[75vh] touch-pan-x touch-pan-y"
          data-testid="floor-plan-working-canvas"
        >
          <div
            className="mx-auto"
            style={{ width: canvasW * zoom, height: canvasH * zoom }}
          >
            <svg
              ref={svgRef}
              width={canvasW * zoom}
              height={canvasH * zoom}
              viewBox={`0 0 ${canvasW} ${canvasH}`}
              className="block touch-none"
              preserveAspectRatio="xMidYMid meet"
              role="img"
              aria-label={`Your floor plan: ${planName}`}
              data-zoom={zoom}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerLeave={onPointerUp}
            >
              <rect x={0} y={0} width={canvasW} height={canvasH} fill="#F7F5F1" />
              {roomConfigured && (
                <rect
                  x={0} y={0} width={roomW} height={roomH}
                  fill="none" stroke="#8A7F72" strokeWidth={2} strokeDasharray="8 6"
                  data-testid="floor-plan-room-boundary"
                />
              )}
              {backgroundImageUrl && (
                <image
                  href={backgroundImageUrl}
                  x={0} y={0} width={roomConfigured ? roomW : canvasW} height={roomConfigured ? roomH : canvasH}
                  opacity={Number(backgroundImageOpacity ?? 0.25)}
                  preserveAspectRatio="xMidYMid slice"
                />
              )}
              {localObjects.map((obj) => {
                const locked = Boolean(obj.locked);
                const canDrag = editable && !locked;
                const isSelected = obj.id === selectedId;
                return (
                  <g
                    key={obj.id}
                    style={{ cursor: canDrag ? "grab" : locked ? "not-allowed" : "default" }}
                    onPointerDown={(e) => onPointerDown(e, obj)}
                    data-testid={locked ? "floor-plan-object-locked" : "floor-plan-object-movable"}
                    data-object-id={obj.id}
                    data-object-type={obj.objectType}
                    data-capacity={obj.capacity ?? ""}
                  >
                    {isSelected ? (
                      <rect
                        x={obj.x - obj.width / 2 - 4}
                        y={obj.y - obj.height / 2 - 4}
                        width={obj.width + 8}
                        height={obj.height + 8}
                        fill="none"
                        stroke={SAGE}
                        strokeWidth={1.5}
                        strokeDasharray="4 3"
                        rx={4}
                      />
                    ) : null}
                    {renderObjectStatic(obj)}
                  </g>
                );
              })}
            </svg>
          </div>
        </div>
      </div>
      <div className="px-1 flex flex-wrap items-center gap-2 justify-between">
        <p className="text-[11px] text-muted-foreground" data-testid="floor-plan-room-scale">
          {roomConfigured
            ? `Room ${Number(roomWidthFt)} × ${Number(roomDepthFt)} ft · canvas 1 unit = 1 inch`
            : "Room dimensions not set by venue — layout uses canvas scale (not claimed as feet)."}
          {` · ${Math.round(zoom * 100)}%`}
        </p>
        {canRemove && (
          <button
            type="button"
            disabled={removing}
            onClick={() => void removeSelected(false)}
            className="text-[11px] font-semibold text-destructive disabled:opacity-50"
            data-testid="floor-plan-remove-table"
          >
            {removing ? "Removing…" : "Remove selected table"}
          </button>
        )}
      </div>
      {selected && (
        <p className="text-[11px] text-muted-foreground px-1" data-testid="floor-plan-selected-meta">
          {selected.label ?? selected.objectType}
          {(() => {
            const seats = effectiveGuestSeatingCapacity({
              objectType: selected.objectType,
              label: selected.label,
              capacity: selected.capacity,
            });
            return seats != null ? ` · ${seats} seats` : "";
          })()}
          {formatInches(selected.width) && formatInches(selected.height)
            ? ` · ${formatInches(selected.width)} × ${formatInches(selected.height)}`
            : ""}
          {selected.locked ? " · Locked by venue" : ""}
        </p>
      )}
      {moveError && (
        <p className="text-xs text-destructive px-1" data-testid="floor-plan-move-error">{moveError}</p>
      )}
    </div>
  );
}

type PortalSetupPackage = {
  setupId: string;
  name: string;
  sortOrder: number;
  coupleSelectedFloorPlanId: string | null;
  couplePreferenceStatus: string | null;
  coupleApprovedFloorPlanId: string | null;
  operationalFloorPlanId: string | null;
  layouts: Array<{
    floorPlanId: string;
    name: string;
    sortOrder: number;
    sharedWithCouple: boolean;
    isPreference: boolean;
    isApproved: boolean;
    isWorking: boolean;
  }>;
};

/**
 * Client overview for required setups — co-equal layouts with independent open.
 * Single prepared layout: no forced “selection.” Alternatives choose within setup only.
 */
function FloorPlansOverviewSection({
  token,
  setups,
  activeFloorPlanId,
  onOpenLayout,
  onPreferenceChanged,
}: {
  token: string;
  setups: PortalSetupPackage[];
  activeFloorPlanId: string | null;
  onOpenLayout: (floorPlanId: string, setupName: string) => void;
  onPreferenceChanged: () => void;
}) {
  const [pendingKey, setPendingKey] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  async function chooseAlternative(setupId: string, floorPlanId: string, setupName: string) {
    setPendingKey(`${setupId}:${floorPlanId}`);
    setError(null);
    try {
      const r = await fetch("/api/portal/floor-plan-setups/select", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, setupId, floorPlanId }),
      });
      const d = await r.json() as { ok?: boolean; error?: string };
      if (!r.ok || !d.ok) {
        setError(d.error ?? "Could not update this setup’s layout.");
        return;
      }
      onPreferenceChanged();
      onOpenLayout(floorPlanId, setupName);
    } catch {
      setError("Could not update this setup’s layout. Nothing was changed — you can try again.");
    } finally {
      setPendingKey(null);
    }
  }

  function openPrimary(setup: PortalSetupPackage) {
    const primary =
      setup.layouts.find((l) => l.isWorking)
      ?? setup.layouts.find((l) => l.isPreference)
      ?? setup.layouts[0];
    if (!primary) return;
    onOpenLayout(primary.floorPlanId, setup.name);
  }

  return (
    <section className="space-y-4" data-testid="floor-plan-wedding-setups">
      <div>
        <h2 className="text-lg font-semibold text-heading">Your Floor Plans</h2>
        <p className="text-xs text-muted-foreground mt-0.5" data-testid="floor-plan-wedding-setups-copy">
          Open a setup to arrange that part of your event.
        </p>
      </div>
      {setups.map((setup) => {
        const status = setup.couplePreferenceStatus ?? null;
        const proposed = status === "proposed_replacement";
        const multi = setup.layouts.length > 1;
        const primary =
          setup.layouts.find((l) => l.isWorking)
          ?? setup.layouts.find((l) => l.isPreference)
          ?? setup.layouts[0]
          ?? null;
        return (
          <div
            key={setup.setupId}
            className="rounded-xl border border-border bg-background p-4 space-y-3"
            data-testid={`floor-plan-wedding-setup-${setup.setupId}`}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  Setup
                </p>
                <p className="text-sm font-semibold text-heading">{setup.name}</p>
                {proposed ? (
                  <p className="text-xs text-amber-800 mt-1">
                    Layout change requested — waiting on your venue. The current layout stays until they accept.
                  </p>
                ) : primary ? (
                  <p className="text-xs text-muted-foreground mt-1">
                    {multi
                      ? "Choose an option below, then open the layout."
                      : `Prepared layout: ${primary.name}`}
                  </p>
                ) : null}
              </div>
              {primary ? (
                <button
                  type="button"
                  data-testid={`floor-plan-setup-open-${setup.setupId}`}
                  className="shrink-0 rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-heading hover:border-heading/40"
                  onClick={() => openPrimary(setup)}
                >
                  Open {setup.name}
                </button>
              ) : null}
            </div>
            {setup.layouts.length === 0 ? (
              <p className="text-xs text-muted-foreground" data-testid={`floor-plan-setup-empty-${setup.setupId}`}>
                Your venue has not shared a layout for this setup yet.
              </p>
            ) : multi ? (
              <ul className="grid gap-2 sm:grid-cols-2">
                {setup.layouts.map((layout) => {
                  const selected = layout.isPreference || layout.isWorking;
                  const busy = pendingKey === `${setup.setupId}:${layout.floorPlanId}`;
                  const activeEditor = activeFloorPlanId === layout.floorPlanId;
                  return (
                    <li key={layout.floorPlanId}>
                      <button
                        type="button"
                        disabled={busy}
                        data-testid={`floor-plan-setup-option-${setup.setupId}-${layout.floorPlanId}`}
                        className={`w-full rounded-lg border px-3 py-3 text-left text-sm transition ${
                          activeEditor || selected
                            ? "border-heading bg-muted/40"
                            : "border-border hover:border-heading/40"
                        }`}
                        onClick={() => {
                          if (layout.isWorking || layout.isPreference) {
                            onOpenLayout(layout.floorPlanId, setup.name);
                            return;
                          }
                          void chooseAlternative(setup.setupId, layout.floorPlanId, setup.name);
                        }}
                      >
                        <span className="font-medium text-heading">{layout.name}</span>
                        <span className="mt-1 block text-[0.7rem] text-muted-foreground">
                          {layout.isWorking
                            ? "Current layout for this setup"
                            : proposed && layout.isPreference
                              ? "Proposed replacement"
                              : "Alternative for this setup"}
                          {activeEditor ? " · Open below" : ""}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : primary ? (
              <p className="text-[11px] text-muted-foreground" data-testid={`floor-plan-setup-single-${setup.setupId}`}>
                {activeFloorPlanId === primary.floorPlanId
                  ? "This layout is open below."
                  : "Tap Open to view or edit this layout."}
              </p>
            ) : null}
          </div>
        );
      })}
      {error ? (
        <p className="text-sm text-destructive" data-testid="floor-plan-wedding-setups-error">{error}</p>
      ) : null}
    </section>
  );
}

function ChooseLayoutSection({
  token,
  offers,
  onSelected,
}: {
  token: string;
  offers: PortalFloorPlanOfferSummary[];
  onSelected: () => void;
}) {
  const [previewOfferId, setPreviewOfferId] = React.useState<string | null>(
    () => offers.find((o) => o.isCurrentSelection)?.offerId ?? offers[0]?.offerId ?? null,
  );
  const [preview, setPreview] = React.useState<{
    name: string;
    roomWidthFt: number;
    roomDepthFt: number;
    backgroundImageUrl: string | null;
    backgroundImageOpacity: number;
    objects: PortalFloorPlanObject[];
  } | null>(null);
  const [selecting, setSelecting] = React.useState(false);
  const [selectError, setSelectError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!previewOfferId) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    fetch(`/api/portal/floor-plan-offers/${previewOfferId}?token=${encodeURIComponent(token)}`)
      .then(async (r) => {
        const d = await r.json() as {
          plan?: {
            name: string;
            roomWidthFt: number;
            roomDepthFt: number;
            backgroundImageUrl: string | null;
            backgroundImageOpacity: number;
          };
          objects?: PortalFloorPlanObject[];
          error?: string;
        };
        if (cancelled) return;
        if (!r.ok || d.error || !d.plan) {
          setPreview(null);
          return;
        }
        setPreview({
          name: d.plan.name,
          roomWidthFt: Number(d.plan.roomWidthFt),
          roomDepthFt: Number(d.plan.roomDepthFt),
          backgroundImageUrl: d.plan.backgroundImageUrl,
          backgroundImageOpacity: Number(d.plan.backgroundImageOpacity ?? 0.25),
          objects: d.objects ?? [],
        });
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      });
    return () => { cancelled = true; };
  }, [token, previewOfferId]);

  async function choose(offerId: string) {
    setSelecting(true);
    setSelectError(null);
    try {
      const r = await fetch("/api/portal/floor-plan-offers/select", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, offerId }),
      });
      const d = await r.json() as { ok?: boolean; error?: string; preferenceStatus?: string; mode?: string };
      if (!r.ok || !d.ok) {
        setSelectError(d.error ?? "Could not select this layout.");
        return;
      }
      onSelected();
    } catch {
      setSelectError("Could not select this layout. Nothing was changed — you can try again.");
    } finally {
      setSelecting(false);
    }
  }

  const active = offers.find((o) => o.offerId === previewOfferId) ?? null;

  return (
    <section className="space-y-3" data-testid="floor-plan-choose-layout">
      <div>
        <h2 className="text-lg font-semibold text-heading">Choose your starting layout</h2>
        <p className="text-xs text-muted-foreground mt-0.5" data-testid="floor-plan-choose-preference-copy">
          Your venue has prepared a few options for your celebration. Select the one that works best for you —
          that becomes your working layout. You do not need an extra approval step for this choice.
        </p>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {offers.map((o) => {
          const selected = o.offerId === previewOfferId;
          return (
            <button
              key={o.offerId}
              type="button"
              onClick={() => setPreviewOfferId(o.offerId)}
              className={`text-left rounded-xl border px-3 py-3 transition-colors ${
                o.isCurrentSelection
                  ? "border-[color-mix(in_srgb,var(--venue-primary)_45%,transparent)] bg-[color-mix(in_srgb,var(--venue-primary)_8%,transparent)]"
                  : selected
                    ? "border-border bg-card ring-1 ring-[color-mix(in_srgb,var(--venue-primary)_35%,transparent)]"
                    : "border-border bg-card hover:border-primary/30"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-semibold text-heading">{o.name}</p>
                {o.isCurrentSelection && (
                  <span className="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full"
                    style={{ background: `${SAGE}18`, color: SAGE }}>
                    Your choice
                  </span>
                )}
              </div>
              {o.blurb?.trim() && (
                <p className="text-xs text-muted-foreground mt-1 line-clamp-3">{o.blurb}</p>
              )}
              <p className="text-[11px] text-muted-foreground mt-1.5">
                {o.objectCount} element{o.objectCount === 1 ? "" : "s"}
              </p>
            </button>
          );
        })}
      </div>

      {preview && (
        <div className="rounded-2xl border border-border bg-card overflow-hidden">
          <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-heading">{preview.name}</p>
              <p className="text-[11px] text-muted-foreground">Preview</p>
            </div>
            <button
              type="button"
              disabled={selecting || active?.isCurrentSelection}
              onClick={() => active && choose(active.offerId)}
              className="text-xs font-semibold px-3 py-1.5 rounded-xl text-white disabled:opacity-50"
              style={{ background: SAGE }}
            >
              {active?.isCurrentSelection
                ? "Current layout"
                : selecting
                  ? "Selecting…"
                  : "Use this layout"}
            </button>
          </div>
          <LayoutPreviewSvg
            planName={preview.name}
            roomWidthFt={preview.roomWidthFt}
            roomDepthFt={preview.roomDepthFt}
            backgroundImageUrl={preview.backgroundImageUrl}
            backgroundImageOpacity={preview.backgroundImageOpacity}
            objects={preview.objects}
          />
        </div>
      )}

      {selectError && <p className="text-xs text-destructive">{selectError}</p>}
    </section>
  );
}

export default function FloorPlanSection({
  token,
  guestCount: guestCountProp = null,
}: {
  token: string;
  /** Optional fallback from portal context when detail payload omits it. */
  guestCount?: number | null;
}) {
  const [list, setList] = React.useState<PortalFloorPlanSummary[]>([]);
  const [offers, setOffers] = React.useState<PortalFloorPlanOfferSummary[]>([]);
  const [setups, setSetups] = React.useState<PortalSetupPackage[]>([]);
  const [hasSetups, setHasSetups] = React.useState(false);
  const [activeSetupName, setActiveSetupName] = React.useState<string | null>(null);
  const [operationalId, setOperationalId] = React.useState<string | null>(null);
  const [coupleSelectedIdFromApi, setCoupleSelectedIdFromApi] = React.useState<string | null>(null);
  const [preferenceStatus, setPreferenceStatus] = React.useState<string | null>(null);
  const [, setApprovedId] = React.useState<string | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<PortalFloorPlanDetail | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [reloadTick, setReloadTick] = React.useState(0);
  const [adding, setAdding] = React.useState(false);
  const [addError, setAddError] = React.useState<string | null>(null);
  const [catalogOpen, setCatalogOpen] = React.useState(false);
  const [helpOpen, setHelpOpen] = React.useState(false);
  const [capacityDetailsOpen, setCapacityDetailsOpen] = React.useState(false);
  const [requestLayoutOpen, setRequestLayoutOpen] = React.useState(false);
  const [requestSelecting, setRequestSelecting] = React.useState(false);
  const [requestError, setRequestError] = React.useState<string | null>(null);

  const [catalog, setCatalog] = React.useState<PortalFloorPlanFurnitureCatalog | null>(null);
  const [catalogLoading, setCatalogLoading] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [submitConfirmOpen, setSubmitConfirmOpen] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [submitOk, setSubmitOk] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);

    async function load() {
      try {
        await fetch("/api/portal/floor-plans/ensure-assignment", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token }),
        }).catch(() => null);

        const [plansRes, offersRes, setupsRes] = await Promise.all([
          fetch(`/api/portal/floor-plans?token=${encodeURIComponent(token)}`).then(async (r) => ({
            ok: r.ok,
            body: await r.json() as {
              floorPlans?: PortalFloorPlanSummary[];
              operationalFloorPlanId?: string | null;
              coupleSelectedFloorPlanId?: string | null;
              couplePreferenceStatus?: string | null;
              coupleApprovedFloorPlanId?: string | null;
              error?: string;
            },
          })),
          fetch(`/api/portal/floor-plan-offers?token=${encodeURIComponent(token)}`).then(async (r) => ({
            ok: r.ok,
            body: await r.json() as {
              offers?: PortalFloorPlanOfferSummary[];
              error?: string;
            },
          })),
          fetch(`/api/portal/floor-plan-setups?token=${encodeURIComponent(token)}`).then(async (r) => ({
            ok: r.ok,
            body: await r.json() as {
              setups?: PortalSetupPackage[];
              hasSetups?: boolean;
              error?: string;
            },
          })).catch(() => ({
            ok: false,
            body: {
              setups: [] as PortalSetupPackage[],
              hasSetups: false,
              error: "unavailable",
            },
          })),
        ]);

        if (cancelled) return;

        if (!plansRes.ok || plansRes.body.error) {
          setError(plansRes.body.error ?? "Could not load Floor Plan.");
          setList([]);
        } else {
          const plans = plansRes.body.floorPlans ?? [];
          setList(plans);
          setOperationalId(plansRes.body.operationalFloorPlanId ?? null);
          const coupleSelected = plansRes.body.coupleSelectedFloorPlanId ?? null;
          setCoupleSelectedIdFromApi(coupleSelected);
          const prefStatus = plansRes.body.couplePreferenceStatus ?? null;
          setPreferenceStatus(prefStatus);
          setApprovedId(plansRes.body.coupleApprovedFloorPlanId ?? null);
          // Pending replacement: keep showing the operational Ready layout.
          // The couple-selected pointer is the requested layout — never open it
          // as an editable working canvas while the venue decides.
          const operationalPtr = plansRes.body.operationalFloorPlanId
            && plans.find((p) => p.id === plansRes.body.operationalFloorPlanId)?.id;
          const couplePtr = coupleSelected && plans.find((p) => p.id === coupleSelected)?.id;
          const preferred = prefStatus === "proposed_replacement"
            ? (operationalPtr ?? couplePtr ?? plans[0]?.id ?? null)
            : (couplePtr ?? operationalPtr ?? plans[0]?.id ?? null);
          setSelectedId(preferred);
          setError(null);
        }
        setOffers(offersRes.ok && !offersRes.body.error ? (offersRes.body.offers ?? []) : []);
        if (setupsRes.ok && !setupsRes.body.error) {
          setHasSetups(Boolean(setupsRes.body.hasSetups));
          setSetups(setupsRes.body.setups ?? []);
        } else {
          setHasSetups(false);
          setSetups([]);
        }
      } catch {
        if (!cancelled) setError("Could not load Floor Plan.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => { cancelled = true; };
  }, [token, reloadTick]);

  React.useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    fetch(`/api/portal/floor-plans/${selectedId}?token=${encodeURIComponent(token)}`)
      .then(async (r) => {
        const d = await r.json() as PortalFloorPlanDetail & { error?: string };
        if (cancelled) return;
        if (!r.ok || d.error || !d.plan) {
          setDetail(null);
          return;
        }
        setDetail(d);
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      });
    return () => { cancelled = true; };
  }, [token, selectedId, reloadTick]);

  function addErrorMessage(code: string): string {
    switch (code) {
      case "add_not_permitted":
        return "Your venue has not allowed adding tables.";
      case "plan_ready":
        return "This layout is Ready — ask your venue to Make Changes if you need edits.";
      case "awaiting_review":
        return "This layout is with your venue for review — editing is paused.";
      case "plan_approved":
        return "Your venue approved this layout — placement is locked.";
      case "order_limit_reached":
        return "You've placed all of that item on your order. Ask your venue about adding more.";
      case "quantity_exceeded":
        return "No more of that item are available. Ask your venue about adding more.";
      case "quantity_not_configured":
        return "Ask your venue about adding more of that item.";
      case "outside_room":
        return "That placement is outside the room boundary.";
      case "type_not_permitted":
        return "That furniture type is not permitted for client addition.";
      case "inventory_not_found":
        return "That furniture item is not available.";
      default:
        return "Could not add that furniture.";
    }
  }

  async function openCatalog() {
    if (!selectedId) return;
    setCatalogOpen(true);
    setCatalogLoading(true);
    setAddError(null);
    try {
      const r = await fetch(
        `/api/portal/floor-plans/furniture-catalog?token=${encodeURIComponent(token)}&floorPlanId=${encodeURIComponent(selectedId)}`,
      );
      const d = await r.json() as PortalFloorPlanFurnitureCatalog & { error?: string };
      if (!r.ok || d.error) {
        setCatalog(null);
        setAddError(addErrorMessage(d.error ?? "catalog_failed"));
        return;
      }
      setCatalog(d);
    } catch {
      setCatalog(null);
      setAddError("Could not load furniture catalog.");
    } finally {
      setCatalogLoading(false);
    }
  }

  function openSubmitConfirm() {
    if (submitting) return;
    setSubmitError(null);
    setSubmitOk(false);
    setSubmitConfirmOpen(true);
  }

  function cancelSubmitConfirm() {
    if (submitting) return;
    setSubmitConfirmOpen(false);
  }

  async function submitToVenue() {
    if (!selectedId || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    setSubmitOk(false);
    try {
      const res = await fetch("/api/portal/floor-plans/submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, floorPlanId: selectedId }),
      });
      const body = await res.json().catch(() => ({})) as {
        ok?: boolean;
        error?: string;
        alreadySubmitted?: boolean;
      };
      if (!res.ok || !body.ok) {
        setSubmitError(submitErrorMessage(body.error));
        setSubmitOk(false);
        setSubmitConfirmOpen(false);
        return;
      }
      setSubmitOk(true);
      setSubmitConfirmOpen(false);
      setReloadTick((n) => n + 1);
    } catch {
      setSubmitError("Could not submit right now. Please try again.");
      setSubmitOk(false);
      setSubmitConfirmOpen(false);
    } finally {
      setSubmitting(false);
    }
  }

  function submitErrorMessage(code?: string): string {
    switch (code) {
      case "plan_ready":
        return "This layout is already Ready for the event.";
      case "plan_approved":
        return "Your venue already approved this layout.";
      case "not_selected_layout":
        return "Submit the layout you selected for your event.";
      case "awaiting_review":
        return "This layout is already with your venue for review.";
      default:
        return "Could not submit this layout. Please try again.";
    }
  }

  async function addFromCatalog(item: PortalFloorPlanCatalogItem) {
    if (!selectedId || !item.addable) return;
    setAdding(true);
    setAddError(null);
    const roomW = Number(detail?.plan?.roomWidthFt) > 0 ? Number(detail?.plan?.roomWidthFt) * 12 : 800;
    const roomH = Number(detail?.plan?.roomDepthFt) > 0 ? Number(detail?.plan?.roomDepthFt) * 12 : 600;
    const placeW = Number(item.placeWidth ?? item.width ?? 60);
    const placeH = Number(item.placeHeight ?? item.length ?? 60);
    const x = Math.min(roomW - placeW / 2, Math.max(placeW / 2, roomW / 2));
    const y = Math.min(roomH - placeH / 2, Math.max(placeH / 2, roomH / 2));
    try {
      const r = await fetch("/api/portal/floor-plans/add-table", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token,
          floorPlanId: selectedId,
          inventoryItemId: item.inventoryItemId ?? undefined,
          objectType: item.inventoryItemId ? undefined : item.objectType,
          x,
          y,
        }),
      });
      const d = await r.json() as { ok?: boolean; error?: string };
      if (!r.ok || !d.ok) {
        setAddError(addErrorMessage(d.error ?? "add_failed"));
        return;
      }
      setCatalogOpen(false);
      setReloadTick((n) => n + 1);
    } catch {
      setAddError("Could not add that furniture.");
    } finally {
      setAdding(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-muted-foreground">
        <div className="animate-pulse text-sm">Loading Floor Plan…</div>
      </div>
    );
  }

  const plan = detail?.plan;
  const objects = detail?.objects ?? [];
  const hasOffers = offers.length > 0;
  const hasShared = list.length > 0;
  const coupleSelectedId =
    coupleSelectedIdFromApi
    ?? list.find((p) => p.isCoupleSelected)?.id
    ?? null;
  const showPackageView = hasSetups;
  const multiOffer = !showPackageView && offers.length > 1;
  /** Multi-offer: couple must select a working layout before furniture submit. */
  const requiresPreferenceSelection = multiOffer;
  const proposedReplacementPending = preferenceStatus === "proposed_replacement";
  const selectedSummary = list.find((p) => p.id === selectedId) ?? null;
  const selectedIsCoupleChoice = Boolean(plan?.isCoupleSelected ?? selectedSummary?.isCoupleSelected);
  const selectedIsReady = Boolean(
    plan?.isReady
      ?? selectedSummary?.isReady
      ?? list.some((p) => p.isReady),
  );
  const layoutStatus = normalizeClientLayoutStatus(
    plan?.clientLayoutStatus ?? selectedSummary?.clientLayoutStatus,
  );
  const hasSelectedWorking = Boolean(coupleSelectedId) || (hasShared && !multiOffer);
  /** Initial chooser only before review starts — never during submitted / changes / approved / Ready. */
  const awaitingInitialSelection =
    multiOffer
    && !coupleSelectedId
    && layoutStatus === "working"
    && !selectedIsReady
    && !proposedReplacementPending;
  /** Pre-submit multi-offer selector (not after furniture review has begun). */
  const showPreSubmitSelector =
    multiOffer
    && !proposedReplacementPending
    && !selectedIsReady
    && layoutStatus === "working"
    && Boolean(coupleSelectedId || awaitingInitialSelection);
  /** Post-submit / changes / approved: static layout summary; replacement when lifecycle allows. */
  const showPostSubmitLayoutSummary =
    multiOffer
    && (
      proposedReplacementPending
      || selectedIsReady
      || layoutStatus === "submitted"
      || layoutStatus === "changes_requested"
      || layoutStatus === "approved"
    );
  const canRequestDifferentLayout =
    multiOffer
    && !proposedReplacementPending
    && (layoutStatus === "approved" || selectedIsReady);
  // Pending replacement is view-only: never imply physical edits on either
  // the operational Ready layout or the requested (non-operational) copy.
  const canEditLayout = !proposedReplacementPending && clientMayEditLayout({
    clientLayoutStatus: layoutStatus,
    isReady: selectedIsReady,
  });
  const canSubmitLayout = !proposedReplacementPending && clientMaySubmitLayout({
    clientLayoutStatus: layoutStatus,
    isReady: selectedIsReady,
    // Once furniture review has begun (or Ready), a shared plan is the working layout
    // even if the couple-selected pointer was never written for multi-offer.
    isCoupleSelected:
      selectedIsCoupleChoice
      || Boolean(coupleSelectedId)
      || !requiresPreferenceSelection
      || layoutStatus === "changes_requested"
      || layoutStatus === "submitted"
      || layoutStatus === "approved"
      || selectedIsReady,
    requiresPreferenceSelection,
  });
  const mayAddTables = Boolean(plan?.coupleMayAddTables !== false) && canEditLayout;
  const editable = hasShared && canEditLayout;
  const reviewNote = plan?.clientReviewNote ?? selectedSummary?.clientReviewNote ?? null;
  // Effective seating permission from floor_plans.client_access (exposed as seatingEnabled).
  const seatingEnabled = Boolean(
    plan?.seatingEnabled === true
      || selectedSummary?.seatingEnabled === true
      || (selectedId
        ? list.find((p) => p.id === selectedId)?.seatingEnabled === true
        : list.some((p) => p.seatingEnabled === true)),
  );
  const guidance = portalFloorPlanGuidance({
    needsChooser: awaitingInitialSelection,
    hasWorkingShared: hasShared,
    hasSelectedWorking,
    clientLayoutStatus: layoutStatus,
    isReady: selectedIsReady,
    furnitureEditingAllowed: editable,
    coupleMayAddTables: mayAddTables,
    seatingEnabled,
    proposedReplacementPending,
  });
  const editingHelpItems = portalFloorPlanEditingHelpItems({
    furnitureEditingAllowed: editable,
    coupleMayAddTables: mayAddTables,
    canSubmit: Boolean(canSubmitLayout && guidance.showSubmitPrompt),
  });
  const capacitySummary = summarizeFloorPlanCapacity({
    objects: (detail?.objects ?? []).map((o) => ({
      objectType: o.objectType,
      capacity: o.capacity,
      label: o.label,
    })),
    guestCount: detail?.eventGuestCount ?? guestCountProp,
    spaceCapacity: detail?.spaceCapacity ?? null,
  });
  const capacityHasShortfall = floorPlanCapacityNeedsAttention(capacitySummary)
    && (capacitySummary.level === "seating_short" || capacitySummary.level === "both_short");
  const statusBadgeLabel = selectedIsReady
    ? "Ready"
    : proposedReplacementPending
      ? "Replacement requested"
      : clientLayoutStatusLabel(layoutStatus);
  const currentLayoutName = selectedSummary?.name ?? plan?.name ?? null;

  async function selectOfferLayout(offerId: string) {
    setRequestSelecting(true);
    setRequestError(null);
    try {
      const r = await fetch("/api/portal/floor-plan-offers/select", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, offerId }),
      });
      const d = await r.json() as { ok?: boolean; error?: string };
      if (!r.ok || !d.ok) {
        setRequestError(d.error ?? "Could not update your layout choice.");
        return;
      }
      setRequestLayoutOpen(false);
      setReloadTick((n) => n + 1);
    } catch {
      setRequestError("Could not update your layout choice. Nothing was changed — you can try again.");
    } finally {
      setRequestSelecting(false);
    }
  }

  if (!hasOffers && !hasShared) {
    return (
      <div className="px-4 py-12 text-muted-foreground" data-testid="floor-plan-waiting-no-offer">
        <h2
          className="text-[24px] font-semibold leading-[30px] text-heading"
          data-testid="floor-plan-empty-heading"
        >
          Your Floor Plan
        </h2>
        <p className="text-[13px] mt-3 max-w-sm" data-testid="floor-plan-waiting-copy">
          Your venue hasn&apos;t shared a floor plan yet. Once one is available, you&apos;ll find it here.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 px-4 md:px-0">
      <FloorPlanSubmitConfirmDialog
        open={submitConfirmOpen}
        pending={submitting}
        onCancel={cancelSubmitConfirm}
        onConfirm={() => void submitToVenue()}
      />

      <Dialog open={requestLayoutOpen} onOpenChange={setRequestLayoutOpen}>
        <DialogContent className="sm:max-w-md" data-testid="floor-plan-request-layout-dialog">
          <DialogHeader>
            <DialogTitle>Request a different layout</DialogTitle>
            <DialogDescription>
              Your current approved arrangement will stay in place while your venue reviews this request.
              Guest seating is not moved automatically.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2 pt-1">
            {offers
              .filter((o) => !o.isCurrentSelection)
              .map((o) => (
                <button
                  key={o.offerId}
                  type="button"
                  disabled={requestSelecting}
                  onClick={() => void selectOfferLayout(o.offerId)}
                  className="min-h-11 rounded-xl border border-border bg-card px-3 py-2.5 text-left text-sm font-medium text-heading disabled:opacity-50"
                  data-testid="floor-plan-request-layout-option"
                >
                  {o.name}
                </button>
              ))}
          </div>
          {requestError && (
            <p className="text-xs text-destructive" data-testid="floor-plan-request-layout-error">
              {requestError}
            </p>
          )}
        </DialogContent>
      </Dialog>

      {showPackageView && !(selectedId && activeSetupName) ? (
        <FloorPlansOverviewSection
          token={token}
          setups={setups}
          activeFloorPlanId={null}
          onOpenLayout={(floorPlanId, setupName) => {
            setSelectedId(floorPlanId);
            setActiveSetupName(setupName);
          }}
          onPreferenceChanged={() => setReloadTick((n) => n + 1)}
        />
      ) : null}

      {/* Initial multi-offer pick before a working shared plan exists */}
      {awaitingInitialSelection && !hasShared && (
        <ChooseLayoutSection
          token={token}
          offers={offers}
          onSelected={() => setReloadTick((n) => n + 1)}
        />
      )}

      {((hasShared || (awaitingInitialSelection && hasShared))
        && (!showPackageView || Boolean(selectedId && activeSetupName))) && (
        <section className="space-y-3" data-testid="floor-plan-working-view">
          {/* A2 — Header */}
          <header className="space-y-1.5 pb-0" data-testid="floor-plan-header">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[24px] font-semibold leading-[30px] text-heading">
                {showPackageView && activeSetupName
                  ? `${activeSetupName} floor plan`
                  : showPackageView
                    ? "Floor plan"
                    : "Your Floor Plan"}
              </h2>
              {showPackageView && selectedId ? (
                <button
                  type="button"
                  className="text-xs font-semibold text-heading underline-offset-2 hover:underline"
                  data-testid="floor-plan-back-to-overview"
                  onClick={() => {
                    setActiveSetupName(null);
                    setSelectedId(null);
                  }}
                >
                  All floor plans
                </button>
              ) : null}
            </div>
            <span
              className="inline-flex text-[11px] font-medium px-2 py-0.5 rounded-full border border-border text-muted-foreground"
              data-testid="floor-plan-status-label"
            >
              {statusBadgeLabel}
            </span>
            {selectedIsReady && (
              <span className="sr-only" data-testid="floor-plan-ready-badge">Ready for the event</span>
            )}
          </header>

          {/* A3 — Contextual instruction */}
          <div className="space-y-2" data-testid="floor-plan-guidance">
            <p
              className="text-[13px] leading-snug text-foreground"
              data-testid="floor-plan-guidance-copy"
            >
              {guidance.instruction}
            </p>
            <p className="sr-only" data-testid="floor-plan-guidance-headline">
              {guidance.headline}
            </p>
            {(layoutStatus === "changes_requested" || Boolean(reviewNote?.trim()))
              && reviewNote?.trim() && (
              <div
                className="rounded-xl border border-border bg-card px-3 py-2.5 space-y-1"
                data-testid="floor-plan-changes-note"
              >
                <p className="text-[11px] font-semibold text-heading">Notes from your venue</p>
                <p className="text-[13px] text-foreground whitespace-pre-wrap">{reviewNote.trim()}</p>
              </div>
            )}
          </div>

          {/* A4 — Layout selection / summary */}
          {showPreSubmitSelector && (
            <div className="space-y-2" data-testid="floor-plan-layout-selector">
              {awaitingInitialSelection && (
                <p className="text-[12px] text-muted-foreground" data-testid="floor-plan-choose-preference-copy">
                  Select the layout that works best for you — that becomes your working layout.
                </p>
              )}
              <div className="flex flex-wrap gap-2 overflow-x-auto pb-0.5">
                {offers.map((o) => {
                  const active = Boolean(o.isCurrentSelection);
                  return (
                    <button
                      key={o.offerId}
                      type="button"
                      disabled={requestSelecting}
                      onClick={() => {
                        if (active) return;
                        void selectOfferLayout(o.offerId);
                      }}
                      className={`min-h-11 min-w-[7rem] shrink-0 rounded-xl border px-3 text-[13px] font-semibold transition-colors ${
                        active
                          ? "border-transparent text-white"
                          : "border-border bg-card text-heading"
                      }`}
                      style={active ? { background: SAGE } : undefined}
                      data-testid="floor-plan-layout-option"
                      aria-pressed={active}
                    >
                      {o.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {showPostSubmitLayoutSummary && currentLayoutName && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5"
              data-testid="floor-plan-current-layout-summary"
            >
              <div className="min-w-0 space-y-2">
                {proposedReplacementPending ? (
                  <>
                    <div>
                      <p className="text-[11px] font-medium text-muted-foreground">Current approved layout</p>
                      <p className="text-sm font-semibold text-heading truncate" data-testid="floor-plan-approved-layout-name">
                        {list.find((p) => p.id === operationalId)?.name
                          ?? currentLayoutName}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] font-medium text-muted-foreground">Requested layout</p>
                      <p className="text-sm font-semibold text-heading truncate" data-testid="floor-plan-requested-layout-name">
                        {list.find((p) => p.id === coupleSelectedId)?.name
                          ?? "Awaiting venue review"}
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-[11px] font-medium text-muted-foreground">Selected layout</p>
                    <p className="text-sm font-semibold text-heading truncate">{currentLayoutName}</p>
                  </>
                )}
              </div>
              {canRequestDifferentLayout && (
                <button
                  type="button"
                  onClick={() => {
                    setRequestError(null);
                    setRequestLayoutOpen(true);
                  }}
                  className="min-h-11 shrink-0 rounded-xl border border-border bg-card px-3 text-[13px] font-semibold text-heading"
                  data-testid="floor-plan-request-different-layout"
                >
                  Request a different layout
                </button>
              )}
            </div>
          )}

          {error && <p className="text-xs text-destructive">{error}</p>}

          {selectedId && !plan && !error && (
            <div
              className="rounded-2xl border border-border bg-card px-4 py-10 text-center text-sm text-muted-foreground"
              data-testid="floor-plan-detail-loading"
            >
              Loading your layout…
            </div>
          )}

          {/* A5 — Canvas */}
          {plan && (
            <div className="rounded-2xl border border-border bg-card overflow-hidden mt-1">
              <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2 flex-wrap">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-heading truncate">{plan.name}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {proposedReplacementPending
                      ? "View only — your current approved layout stays until your venue decides"
                      : selectedIsReady
                      ? "Ready — furniture placement is set"
                      : layoutStatus === "submitted"
                        ? "Submitted — awaiting venue review"
                        : layoutStatus === "approved"
                          ? "Approved — placement locked"
                          : layoutStatus === "changes_requested"
                            ? "Updates requested — edit, then send again"
                            : editable
                              ? "Drag unlocked items — changes save as you go"
                              : "Shared layout"}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                  {mayAddTables && (
                    <button
                      type="button"
                      disabled={adding || catalogLoading}
                      onClick={() => void openCatalog()}
                      className="min-h-11 text-[13px] font-semibold px-3 rounded-xl border border-border text-heading bg-card disabled:opacity-50"
                      data-testid="floor-plan-add-table"
                    >
                      {catalogLoading ? "Loading…" : "Add furniture"}
                    </button>
                  )}
                </div>
              </div>
              <WorkingLayoutCanvas
                token={token}
                planName={plan.name}
                roomWidthFt={Number(plan.roomWidthFt)}
                roomDepthFt={Number(plan.roomDepthFt)}
                backgroundImageUrl={plan.backgroundImageUrl}
                backgroundImageOpacity={Number(plan.backgroundImageOpacity ?? 0.25)}
                objects={objects}
                editable={editable}
                onObjectsChange={(next) => {
                  setDetail((prev) => (prev ? { ...prev, objects: next } : prev));
                }}
              />
              {catalogOpen && (
                <div
                  className="border-t border-border px-4 py-3 space-y-3 bg-[#FAF8F5]"
                  data-testid="floor-plan-furniture-catalog"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-heading">Venue furniture</p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        {catalog?.hasSharedEventOrder
                          ? "Items on your Event Order can be placed up to the number you ordered. Counts are for this layout."
                          : "Add furniture your venue makes available for floor plans. Quantities follow venue inventory for your date. Counts are for this layout."}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="text-[11px] text-muted-foreground"
                      onClick={() => setCatalogOpen(false)}
                      data-testid="floor-plan-catalog-close"
                    >
                      Close
                    </button>
                  </div>
                  {catalogLoading && (
                    <p className="text-xs text-muted-foreground">Loading catalog…</p>
                  )}
                  {!catalogLoading && catalog && (
                    <div className="space-y-4">
                      {(catalog.inventoryItems?.length ?? 0) === 0
                        && (catalog.planTableTypes?.length ?? 0) === 0 && (
                        <p className="text-xs text-muted-foreground" data-testid="floor-plan-catalog-empty">
                          No addable furniture is configured yet. Ask your venue to mark tables available for floor
                          plans and set inventory quantities.
                        </p>
                      )}
                      {(() => {
                        const items = catalog.inventoryItems ?? [];
                        const available = items.filter((i) => i.addable);
                        const unavailable = items.filter((i) => !i.addable);
                        const planTypes = (catalog.planTableTypes ?? []).filter((i) => i.addable);
                        const hasPrimaryAdds = available.length > 0;
                        const hasMatching = planTypes.length > 0;
                        return (
                          <div className="space-y-3">
                            {hasPrimaryAdds ? (
                              <div className="space-y-2">
                                <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                                  Available to add
                                </p>
                                <ul className="space-y-2">
                                  {available.map((item) => (
                                    <li
                                      key={item.inventoryItemId}
                                      className="rounded-xl border border-border bg-card px-3 py-2 flex items-start justify-between gap-3"
                                      data-testid="floor-plan-catalog-item"
                                      data-addable="true"
                                    >
                                      <div className="min-w-0">
                                        <p className="text-sm font-medium text-heading truncate">{catalogItemTitle(item)}</p>
                                        <p className="text-[11px] text-muted-foreground">
                                          {catalogShapeLabel(item)}
                                          {" · "}
                                          {catalogDimsLabel(item)}
                                          {catalogCapacityLabel(item)}
                                        </p>
                                        <p className="text-[11px] text-muted-foreground" data-testid="floor-plan-catalog-item-limit">
                                          {catalogLimitLabel(item)}
                                        </p>
                                      </div>
                                      <button
                                        type="button"
                                        disabled={adding}
                                        onClick={() => void addFromCatalog(item)}
                                        className="shrink-0 text-xs font-semibold px-3 py-1.5 rounded-lg border border-border"
                                        style={{ background: SAGE, color: "#fff", borderColor: SAGE }}
                                        data-testid="floor-plan-catalog-add"
                                      >
                                        {adding ? "Adding…" : "Add"}
                                      </button>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            ) : null}
                            {!hasPrimaryAdds && !hasMatching ? (
                              <p className="text-[11px] text-muted-foreground" data-testid="floor-plan-catalog-nothing-addable">
                                Nothing is available to add right now. Ask your venue if you need more furniture
                                on this layout.
                              </p>
                            ) : null}
                            {hasMatching ? (
                              <div className="space-y-2" data-testid="floor-plan-catalog-matching">
                                <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                                  Matching furniture on this layout
                                </p>
                                <p className="text-[11px] text-muted-foreground">
                                  Add another piece like one already placed here. This is limited — not unlimited
                                  venue stock.
                                </p>
                                <ul className="space-y-2">
                                  {planTypes.map((item) => (
                                    <li
                                      key={item.objectType}
                                      className="rounded-xl border border-border bg-card px-3 py-2 flex items-start justify-between gap-3"
                                      data-testid="floor-plan-catalog-plan-type"
                                      data-addable="true"
                                    >
                                      <div className="min-w-0">
                                        <p className="text-sm font-medium text-heading truncate">
                                          {catalogItemTitle(item)}
                                        </p>
                                        <p className="text-[11px] text-muted-foreground">
                                          {catalogDimsLabel(item)}
                                          {catalogCapacityLabel(item)}
                                          {planTypeAvailabilityLabel(item)}
                                        </p>
                                      </div>
                                      <button
                                        type="button"
                                        disabled={adding}
                                        onClick={() => void addFromCatalog(item)}
                                        className="shrink-0 text-xs font-semibold px-3 py-1.5 rounded-lg border border-border"
                                        style={{ background: SAGE, color: "#fff", borderColor: SAGE }}
                                        data-testid="floor-plan-catalog-add-plan-type"
                                      >
                                        {adding ? "Adding…" : "Add"}
                                      </button>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            ) : null}
                            {unavailable.length > 0 ? (
                              <details className="rounded-xl border border-border bg-muted/20 px-3 py-2" data-testid="floor-plan-catalog-unavailable">
                                <summary className="cursor-pointer text-[11px] font-semibold text-muted-foreground list-none flex items-center justify-between gap-2">
                                  <span>More furniture ({unavailable.length}) — not available to add</span>
                                  <span className="text-[10px] font-normal uppercase tracking-wide">Show</span>
                                </summary>
                                <ul className="mt-2 space-y-2">
                                  {unavailable.map((item) => (
                                    <li
                                      key={item.inventoryItemId}
                                      className="rounded-xl border border-border bg-card px-3 py-2 flex items-start justify-between gap-3"
                                      data-testid="floor-plan-catalog-item"
                                      data-addable="false"
                                    >
                                      <div className="min-w-0">
                                        <p className="text-sm font-medium text-heading truncate">{catalogItemTitle(item)}</p>
                                        <p className="text-[11px] text-muted-foreground">
                                          {catalogShapeLabel(item)}
                                          {" · "}
                                          {catalogDimsLabel(item)}
                                          {catalogCapacityLabel(item)}
                                        </p>
                                        <p className="text-[11px] text-muted-foreground" data-testid="floor-plan-catalog-item-limit">
                                          {catalogLimitLabel(item)}
                                        </p>
                                      </div>
                                      {isLimitReason(item.unavailableReason) ? (
                                        <p
                                          className="shrink-0 max-w-[9rem] text-right text-[11px] text-muted-foreground"
                                          data-testid="floor-plan-catalog-ask-venue"
                                        >
                                          Ask your venue about adding more
                                        </p>
                                      ) : (
                                        <span className="shrink-0 text-[11px] text-muted-foreground">Unavailable</span>
                                      )}
                                    </li>
                                  ))}
                                </ul>
                              </details>
                            ) : null}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              )}
              {addError && (
                <p className="text-xs text-destructive px-4 py-2" data-testid="floor-plan-add-error">{addError}</p>
              )}
              {plan.notes?.trim() && (
                <div className="px-4 py-3 border-t border-border">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-1">Notes</p>
                  <p className="text-xs text-heading whitespace-pre-wrap">{plan.notes}</p>
                </div>
              )}
            </div>
          )}

          {/* A6 — Primary action */}
          <div className="space-y-2 pt-1" data-testid="floor-plan-primary-action-slot">
            {canSubmitLayout && guidance.showSubmitPrompt && selectedId && (
              <button
                type="button"
                disabled={submitting}
                onClick={openSubmitConfirm}
                className="w-full min-h-11 text-[14px] font-semibold px-4 rounded-xl text-white disabled:opacity-50"
                style={{ background: SAGE }}
                data-testid="floor-plan-submit-to-venue"
              >
                {submitting ? "Sending…" : "Send layout for review"}
              </button>
            )}
            {!canSubmitLayout
              && hasShared
              && !selectedIsReady
              && layoutStatus === "working"
              && requiresPreferenceSelection
              && !coupleSelectedId && (
              <p
                className="text-[13px] text-amber-800"
                data-testid="floor-plan-submit-needs-preference"
              >
                Choose a starting layout above before you can send furniture placement for review.
              </p>
            )}
            {layoutStatus === "submitted" && !selectedIsReady && (
              <p
                className="text-[13px] text-muted-foreground"
                data-testid="floor-plan-submitted-badge"
              >
                Your layout is with your venue for review.
              </p>
            )}
            {layoutStatus === "approved" && !selectedIsReady && (
              <p
                className="text-[13px] text-muted-foreground"
                data-testid="floor-plan-approved-badge"
              >
                Your venue has approved this arrangement.
              </p>
            )}
            {(submitError || submitOk) && (
              <div>
                {submitError && (
                  <p className="text-xs text-destructive" data-testid="floor-plan-submit-error">{submitError}</p>
                )}
                {submitOk && !submitError && (
                  <p className="text-xs font-medium" style={{ color: SAGE }} data-testid="floor-plan-submit-success">
                    Sent to your venue. Placement is locked until they review.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* A7 — Compact capacity */}
          {capacitySummary.tableCount > 0 && (
            <div className="space-y-1.5 py-1" data-testid="floor-plan-client-capacity">
              <p
                className="text-[13px] text-muted-foreground"
                data-testid="floor-plan-client-capacity-sentence"
              >
                {formatFloorPlanCapacityCompact(capacitySummary)}
              </p>
              {capacityHasShortfall && (
                <div>
                  <button
                    type="button"
                    className="min-h-11 text-[13px] font-medium text-heading underline-offset-2 hover:underline"
                    onClick={() => setCapacityDetailsOpen((v) => !v)}
                    data-testid="floor-plan-capacity-details-toggle"
                    aria-expanded={capacityDetailsOpen}
                  >
                    View seating capacity details
                  </button>
                  {capacityDetailsOpen && (
                    <p
                      className="mt-1 text-[13px] text-foreground"
                      data-testid="floor-plan-capacity-details"
                    >
                      {formatFloorPlanCapacitySentence(capacitySummary)}
                      {detail?.spaceName ? ` · ${detail.spaceName}` : ""}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* A8 — Editing help (collapsed) */}
          {guidance.showEditingHelp && editingHelpItems.length > 0 && (
            <div className="rounded-xl border border-border bg-card" data-testid="floor-plan-editing-help">
              <button
                type="button"
                className="flex w-full min-h-11 items-center justify-between gap-2 px-3 text-left text-[13px] font-semibold text-heading"
                onClick={() => setHelpOpen((v) => !v)}
                aria-expanded={helpOpen}
                data-testid="floor-plan-editing-help-toggle"
              >
                How to edit your layout
                <span className="text-muted-foreground font-normal">{helpOpen ? "Hide" : "Show"}</span>
              </button>
              {helpOpen && (
                <ul className="px-3 pb-3 text-[13px] text-muted-foreground space-y-1.5 list-disc pl-7">
                  {editingHelpItems.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* C2 — Guest Seating route */}
          {guidance.showGuestSeatingRoute && seatingEnabled && (
            <div
              className="rounded-xl border border-border bg-card px-3 py-3 space-y-2"
              data-testid="floor-plan-seating-next-hint"
            >
              <p className="text-[13px] text-foreground">
                Your layout is set. You can arrange your guests in Guest Seating.
              </p>
              <button
                type="button"
                className="min-h-11 w-full rounded-xl border border-border text-[13px] font-semibold text-heading"
                onClick={() => {
                  window.location.hash = "seating";
                }}
                data-testid="floor-plan-open-guest-seating"
              >
                Open Guest Seating
              </button>
            </div>
          )}
        </section>
      )}

      {awaitingInitialSelection && !hasShared && (
        <p className="text-[13px] text-muted-foreground text-center" data-testid="floor-plan-awaiting-selection-view">
          Choose a layout above to open your working plan.
        </p>
      )}
    </div>
  );
}
