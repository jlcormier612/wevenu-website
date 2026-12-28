import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { LIBRARY_LABELS } from "@/components/library/labels";

describe("Library autosave labels — durable save certainty", () => {
  it("exposes All changes saved and teaching copy", () => {
    assert.equal(LIBRARY_LABELS.allChangesSaved, "All changes saved");
    assert.equal(LIBRARY_LABELS.autosaveTeaching, "Changes save as you work. You can leave anytime.");
    assert.equal(LIBRARY_LABELS.saving, "Saving…");
  });

  it("LibrarySaveStatus defaults to durable saved (no fade-to-blank)", () => {
    const src = readFileSync(resolve("components/library/library-save-status.tsx"), "utf8");
    assert.match(src, /export function useLibrarySaveStatus\(resetMs = 0\)/);
    assert.match(src, /LIBRARY_LABELS\.allChangesSaved/);
    assert.match(src, /LibraryAutosaveHint/);
  });

  it("the Inventory editor teaches autosave; the Event Order editor has a Save button and says so", () => {
    const inventory = readFileSync(resolve("components/event-inventory/inventory-template-detail.tsx"), "utf8");
    assert.match(inventory, /<LibraryAutosaveHint/);
    assert.match(inventory, /<LibrarySaveStatus [^>]*model="autosave"/);
    const eventOrder = readFileSync(resolve("components/event-order-templates/event-order-template-detail.tsx"), "utf8");
    assert.match(eventOrder, /<LibrarySaveStatus [^>]*model="explicit"/);
    assert.match(eventOrder, /useLibraryUnsavedGuard\(open && dirty\)/);
  });
});
