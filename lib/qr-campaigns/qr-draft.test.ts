import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { saveQrCampaignDraft, takeQrCampaignDraft } from "@/lib/qr-campaigns/qr-draft";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    data,
  };
}

describe("QR campaign draft", () => {
  it("gives the typed name back once, then forgets it", () => {
    const storage = memoryStorage();
    saveQrCampaignDraft(storage, { name: "Bridal Show" });
    assert.deepEqual(takeQrCampaignDraft(storage), { name: "Bridal Show" });
    assert.equal(takeQrCampaignDraft(storage), null);
  });

  it("keeps the unfinished campaign even when no name was typed yet", () => {
    const storage = memoryStorage();
    saveQrCampaignDraft(storage, { name: "" });
    assert.deepEqual(takeQrCampaignDraft(storage), { name: "" });
  });

  it("ignores unreadable data and blocked storage", () => {
    const storage = memoryStorage();
    storage.setItem("htc:qr-campaign-draft", "{not json");
    assert.equal(takeQrCampaignDraft(storage), null);
    const blocked = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
      removeItem: () => { throw new Error("blocked"); },
    };
    assert.doesNotThrow(() => saveQrCampaignDraft(blocked, { name: "x" }));
    assert.equal(takeQrCampaignDraft(blocked), null);
  });

  it("the QR form saves on Create new form and reopens with the name", () => {
    const src = readFileSync("components/qr-campaigns/qr-campaign-list.tsx", "utf8");
    assert.match(src, /href="\/library\/public-forms"\s*onClick=\{\(\) => saveQrCampaignDraft\(window\.sessionStorage, \{ name \}\)\}/);
    assert.match(src, /takeQrCampaignDraft\(window\.sessionStorage\)[\s\S]*?setName\(draft\.name\)[\s\S]*?setDestinationType\("public_form"\)[\s\S]*?setShowForm\(true\)/);
  });
});
