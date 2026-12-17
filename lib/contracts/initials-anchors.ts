/**
 * Required client-initials anchors in contract body text.
 *
 * Authoring token (survives merge — colon form is not a {{word}} merge key):
 *   {{client_initials:cancellation_policy}}
 *
 * Stored sent/signed content keeps the token. Presentation fills blanks or
 * completed initials at render time only — content hashes stay honest.
 */

export const CLIENT_INITIALS_TOKEN_PREFIX = "client_initials";

/** `{{client_initials:slug}}` — slug is lowercase letter then [a-z0-9_]. */
export const CLIENT_INITIALS_ANCHOR_RE =
  /\{\{client_initials:([a-z][a-z0-9_]{0,63})\}\}/g;

export type ContractInitialsAnchor = {
  key: string;
  /** Human label derived from the slug (e.g. cancellation_policy → Cancellation Policy). */
  label: string;
  /** Exact token substring in the body. */
  token: string;
};

export type ContractInitialsEvidence = {
  anchorKey: string;
  initialsText: string;
  /** When multiple required clients initialed the same spot. */
  signerName?: string | null;
};

/** Turn a venue-authored label into a stable slug key. */
export function slugifyInitialsLabel(label: string): string {
  const base = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");
  if (!base) return "";
  if (!/^[a-z]/.test(base)) return `spot_${base}`.slice(0, 64);
  return base.slice(0, 64);
}

export function humanizeInitialsKey(key: string): string {
  return key
    .split("_")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export function buildClientInitialsToken(key: string): string {
  return `{{${CLIENT_INITIALS_TOKEN_PREFIX}:${key}}}`;
}

/**
 * Insert token for a labeled initials spot. If the label slug is empty,
 * allocates `spot_<n>` from existing anchors in the content.
 */
export function allocateClientInitialsToken(
  content: string,
  label: string,
): { token: string; key: string; label: string } {
  let key = slugifyInitialsLabel(label);
  if (!key) {
    const existing = new Set(parseClientInitialsAnchors(content).map((a) => a.key));
    let n = existing.size + 1;
    key = `spot_${n}`;
    while (existing.has(key)) {
      n += 1;
      key = `spot_${n}`;
    }
  }
  const displayLabel = label.trim() || humanizeInitialsKey(key);
  return { token: buildClientInitialsToken(key), key, label: displayLabel };
}

/** Ordered unique anchors as they first appear in the body. */
export function parseClientInitialsAnchors(content: string): ContractInitialsAnchor[] {
  const seen = new Set<string>();
  const out: ContractInitialsAnchor[] = [];
  const re = new RegExp(CLIENT_INITIALS_ANCHOR_RE.source, "g");
  for (const match of content.matchAll(re)) {
    const key = match[1];
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      label: humanizeInitialsKey(key),
      token: match[0],
    });
  }
  return out;
}

export function countClientInitialsAnchors(content: string): number {
  return parseClientInitialsAnchors(content).length;
}

/** Typed initials: 1–10 letters (allow hyphenated couples like J-D). */
export function normalizeInitialsText(raw: string): string {
  return raw.trim().replace(/\s+/g, "").toUpperCase();
}

export function isValidInitialsText(raw: string): boolean {
  const n = normalizeInitialsText(raw);
  return /^[A-Z]([A-Z.\-']{0,9})$/.test(n) && n.length >= 1 && n.length <= 10;
}

export type InitialsCompletionInput = { key: string; text: string };

/**
 * Every required anchor must be present with valid initials text.
 * Extra keys are ignored (forward-compatible).
 */
export function validateInitialsCompletions(
  content: string,
  completions: InitialsCompletionInput[],
): { ok: true; normalized: { key: string; label: string; text: string }[] } | { ok: false; message: string } {
  const anchors = parseClientInitialsAnchors(content);
  if (anchors.length === 0) {
    return { ok: true, normalized: [] };
  }
  const byKey = new Map(
    completions.map((c) => [c.key, normalizeInitialsText(c.text)]),
  );
  const normalized: { key: string; label: string; text: string }[] = [];
  for (const a of anchors) {
    const text = byKey.get(a.key) ?? "";
    if (!isValidInitialsText(text)) {
      return {
        ok: false,
        message: `Please enter your initials for “${a.label}”.`,
      };
    }
    normalized.push({ key: a.key, label: a.label, text: normalizeInitialsText(text) });
  }
  return { ok: true, normalized };
}

/** Blank lines for signing / preview display (does not mutate stored content). */
export function presentInitialsAnchorsForSigning(content: string): string {
  return content.replace(
    new RegExp(CLIENT_INITIALS_ANCHOR_RE.source, "g"),
    (_m, key: string) => `Initials — ${humanizeInitialsKey(key)}: __________`,
  );
}

/**
 * Fill initials tokens from evidence at render time.
 * Multiple signers for the same key are joined with " / ".
 */
export function fillCompletedInitialsAnchors(
  content: string,
  evidence: ContractInitialsEvidence[],
): string {
  const byKey = new Map<string, string[]>();
  for (const e of evidence) {
    const text = normalizeInitialsText(e.initialsText);
    if (!text) continue;
    const list = byKey.get(e.anchorKey) ?? [];
    const label = e.signerName?.trim();
    list.push(label ? `${text} (${label})` : text);
    byKey.set(e.anchorKey, list);
  }

  return content.replace(
    new RegExp(CLIENT_INITIALS_ANCHOR_RE.source, "g"),
    (token, key: string) => {
      const parts = byKey.get(key);
      if (!parts || parts.length === 0) {
        return `Initials — ${humanizeInitialsKey(key)}: __________`;
      }
      const joined = [...new Set(parts)].join(" / ");
      return `Initials — ${humanizeInitialsKey(key)}: ${joined} (electronically initialed)`;
    },
  );
}
