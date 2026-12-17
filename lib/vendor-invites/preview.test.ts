import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import {
  VENDOR_INVITE_ACCESS_WARNING,
  buildVendorInviteEmailContent,
  vendorInviteAcceptUrl,
  vendorInvitePreviewAcceptUrl,
} from "@/lib/vendor-invites/preview";

function source(path: string) {
  return readFileSync(resolve(process.cwd(), path), "utf8");
}

describe("vendor invite preview content", () => {
  it("uses the same builders as send, with a stand-in accept URL", () => {
    const preview = buildVendorInviteEmailContent({
      to: "cakes@example.test",
      vendorName: "Cuppity Cakes",
      venueName: "Jen's Fancy Venue",
      acceptUrl: vendorInvitePreviewAcceptUrl("https://app.example.com"),
    });
    const send = buildVendorInviteEmailContent({
      to: "cakes@example.test",
      vendorName: "Cuppity Cakes",
      venueName: "Jen's Fancy Venue",
      acceptUrl: vendorInviteAcceptUrl("tok-abc", "https://app.example.com"),
    });

    assert.equal(preview.to, "cakes@example.test");
    assert.equal(preview.subject, send.subject);
    assert.equal(
      preview.html.replace(/token=preview/g, "token=tok-abc"),
      send.html,
    );
    assert.equal(
      preview.text.replace(/token=preview/g, "token=tok-abc"),
      send.text,
    );
    assert.match(preview.acceptUrl, /token=preview$/);
    assert.doesNotMatch(preview.acceptUrl, /tok-abc/);
  });

  it("warns that invite grants Vendor Portal login", () => {
    assert.match(VENDOR_INVITE_ACCESS_WARNING, /Vendor Portal/);
    assert.match(VENDOR_INVITE_ACCESS_WARNING, /separate from assigning/i);
  });
});

describe("manual Send Invite requires preview then confirm", () => {
  it("vendor detail opens preview and only sends from confirm", () => {
    const detail = source("components/vendors/vendor-detail.tsx");
    const overlay = source("components/vendors/vendor-invite-preview-overlay.tsx");
    const actions = source("app/(app)/vendors/actions.ts");
    const service = source("lib/vendor-invites/service.ts");

    assert.match(detail, /previewVendorInviteAction/);
    assert.match(detail, /openInvitePreview/);
    assert.match(detail, /confirmSendInvite/);
    assert.match(detail, /VendorInvitePreviewOverlay/);
    assert.match(detail, /data-testid="open-vendor-invite-preview"/);
    assert.doesNotMatch(
      detail,
      /onClick=\{[^}]*sendVendorInviteAction/,
    );

    assert.match(overlay, /confirm-send-vendor-invite/);
    assert.match(overlay, /VENDOR_INVITE_ACCESS_WARNING/);
    assert.match(overlay, /Opening this must not send/);

    assert.match(actions, /previewVendorInviteAction/);
    assert.match(service, /Preview only — does not upsert/);
    assert.match(service, /vendorInvitePreviewAcceptUrl/);
  });
});
