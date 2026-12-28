/**
 * The calendar day a payment or refund happened (YYYY-MM-DD).
 *
 * Payments the venue records are saved as midnight UTC on the day they typed,
 * so that day is already right. Card payments and refunds are saved at the
 * moment they happened. In the evening that moment is already tomorrow in UTC,
 * so those need the venue's time zone.
 *
 * Without a time zone, uses the reader's own. Only do that in the browser.
 */
export function paymentDay(value: string | null | undefined, timeZone?: string | null): string {
  if (!value) return "";
  const day = value.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  if (!day) return "";
  if (value.length === 10 || /T00:00:00(\.0+)?(Z|\+00(:?00)?)$/.test(value)) return day;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return day;
  // en-CA writes dates as YYYY-MM-DD.
  return at.toLocaleDateString("en-CA", {
    year: "numeric", month: "2-digit", day: "2-digit",
    ...(timeZone ? { timeZone } : {}),
  });
}
