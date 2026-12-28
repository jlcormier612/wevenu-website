/**
 * Keeps an unfinished QR campaign while the venue leaves to create a public form.
 * Saved only when they follow "Create new form", and used up the next time the
 * QR campaign list opens, so an old draft never comes back later.
 */

const STORAGE_KEY = "htc:qr-campaign-draft";

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type QrCampaignDraft = { name: string };

export function saveQrCampaignDraft(storage: DraftStorage, draft: QrCampaignDraft): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({ name: draft.name }));
  } catch {
    /* Storage can be blocked or full. Leaving the page still works. */
  }
}

export function takeQrCampaignDraft(storage: DraftStorage): QrCampaignDraft | null {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    storage.removeItem(STORAGE_KEY);
    const parsed = JSON.parse(raw) as { name?: unknown } | null;
    return typeof parsed?.name === "string" ? { name: parsed.name } : null;
  } catch {
    return null;
  }
}
