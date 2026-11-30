/**
 * Floor-plan pointer → canvas helpers.
 * Use SVG screen CTM so zoom/pan/aspect-ratio letterboxing cannot invent
 * invisible placement margins inside the configured room.
 */

export type Point = { x: number; y: number };

/** Convert a client (screen) point into SVG user-space coordinates. */
export function clientPointToSvgUser(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
): Point {
  const ctm = svg.getScreenCTM();
  if (!ctm) return { x: 0, y: 0 };
  const pt = svg.createSVGPoint();
  pt.x = clientX;
  pt.y = clientY;
  const local = pt.matrixTransform(ctm.inverse());
  return { x: local.x, y: local.y };
}

/**
 * Axis-aligned bounding-box half-extents for a centered rectangle after rotation.
 * Keeps the full footprint inside the room when clamping the center.
 */
export function rotatedAabbHalfExtents(
  width: number,
  height: number,
  rotationDeg: number,
): { halfW: number; halfH: number } {
  const w = Math.max(0, Number(width) || 0);
  const h = Math.max(0, Number(height) || 0);
  const rad = ((Number(rotationDeg) || 0) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  return {
    halfW: (w * cos + h * sin) / 2,
    halfH: (w * sin + h * cos) / 2,
  };
}

/**
 * Clamp a centered object's position so its rotated footprint stays inside
 * the room [0, roomW] × [0, roomH]. Degenerate rooms fall back to the point.
 */
export function clampCenterInRoom(
  x: number,
  y: number,
  width: number,
  height: number,
  rotationDeg: number,
  roomW: number,
  roomH: number,
): Point {
  if (!(roomW > 0) || !(roomH > 0)) return { x, y };
  const { halfW, halfH } = rotatedAabbHalfExtents(width, height, rotationDeg);
  const minX = Math.min(halfW, roomW / 2);
  const maxX = Math.max(roomW - halfW, roomW / 2);
  const minY = Math.min(halfH, roomH / 2);
  const maxY = Math.max(roomH - halfH, roomH / 2);
  return {
    x: Math.min(maxX, Math.max(minX, x)),
    y: Math.min(maxY, Math.max(minY, y)),
  };
}
