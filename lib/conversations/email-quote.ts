/**
 * Conversation presentation — collapse common email quoted-history blocks
 * without destroying the stored original message body.
 */

const QUOTE_MARKERS = [
  // Gmail often splits "On … <addr>" and "wrote:" across two lines.
  /^On .+wrote:\s*$/im,
  /^On .+\r?\nwrote:\s*$/im,
  /^-{2,}\s*Original Message\s*-{2,}\s*$/im,
  /^From:\s.+$/im,
  /^_{2,}\s*$/m,
];

/**
 * Returns the visible reply portion for UI, and whether a quote was collapsed.
 * Prefer the content before the first reliable quote marker.
 */
export function splitEmailQuoteForDisplay(body: string): {
  visible: string;
  quoted: string | null;
} {
  const text = body ?? "";
  if (!text.trim()) return { visible: text, quoted: null };

  let cut = -1;
  for (const re of QUOTE_MARKERS) {
    const m = re.exec(text);
    if (m?.index != null && m.index > 0) {
      if (cut < 0 || m.index < cut) cut = m.index;
    }
  }
  if (cut < 0) return { visible: text, quoted: null };

  const visible = text.slice(0, cut).trimEnd();
  const quoted = text.slice(cut).trim();
  if (!visible.trim()) return { visible: text, quoted: null };
  return { visible, quoted: quoted || null };
}
