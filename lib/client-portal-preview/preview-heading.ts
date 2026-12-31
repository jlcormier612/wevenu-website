/**
 * Staff portal preview heading. Event names default to the couple name,
 * so repeating both would print the same name twice.
 */
export function portalPreviewHeading(coupleName: string, eventName: string): string {
  const couple = coupleName.trim();
  const event = eventName.trim();
  if (!couple) return event || "Event";
  if (!event || event.localeCompare(couple, undefined, { sensitivity: "accent" }) === 0) {
    return couple;
  }
  return `${couple} · ${event}`;
}
