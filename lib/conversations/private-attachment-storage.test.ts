/**
 * Private selected-conversation attachment storage contracts.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import {
  PRIVATE_ATTACHMENT_REF_PREFIX,
  PRIVATE_ATTACHMENT_SIGNED_TTL_SECONDS,
  PRIVATE_CONVERSATION_ATTACHMENT_BUCKET,
  PUBLIC_CONVERSATION_ATTACHMENT_BUCKET,
  buildConversationAttachmentStoragePath,
  clientFileUrlForPortalAttachment,
  clientFileUrlForVenueAttachment,
  conversationUsesPrivateAttachments,
  isPrivateAttachmentRef,
  storagePathFromPrivateAttachmentRef,
  toPrivateAttachmentRef,
} from "@/lib/conversations/private-attachment-storage";

describe("private attachment storage helpers", () => {
  it("only selected_participants use the private bucket", () => {
    assert.equal(conversationUsesPrivateAttachments("selected_participants"), true);
    assert.equal(conversationUsesPrivateAttachments("relationship_shared"), false);
    assert.equal(conversationUsesPrivateAttachments(null), false);
  });

  it("encodes and parses private refs without exposing public URLs", () => {
    const path = buildConversationAttachmentStoragePath({
      venueId: "venue-1",
      conversationId: "convo-1",
      fileName: "Floor Plan.pdf",
      nowMs: 1700000000000,
    });
    assert.match(path, /^conversations\/venue-1\/convo-1\/1700000000000-Floor_Plan\.pdf$/);
    const ref = toPrivateAttachmentRef(path);
    assert.equal(ref.startsWith(PRIVATE_ATTACHMENT_REF_PREFIX), true);
    assert.equal(isPrivateAttachmentRef(ref), true);
    assert.equal(storagePathFromPrivateAttachmentRef(ref), path);
    assert.equal(isPrivateAttachmentRef("https://example.supabase.co/storage/v1/object/public/couple-messages/x"), false);
  });

  it("rewrites private refs to ACL file routes for venue and portal", () => {
    const ref = toPrivateAttachmentRef("conversations/v/c/1-a.pdf");
    assert.equal(
      clientFileUrlForVenueAttachment({ attachmentId: "att-1", fileUrl: ref }),
      "/api/conversations/attachments/att-1/file",
    );
    assert.equal(
      clientFileUrlForPortalAttachment({
        attachmentId: "att-1",
        fileUrl: ref,
        portalToken: "tok&1",
      }),
      "/api/portal/messages/attachments/att-1/file?token=tok%261",
    );
    const publicUrl = "https://cdn.example/couple-messages/x.pdf";
    assert.equal(
      clientFileUrlForVenueAttachment({ attachmentId: "att-1", fileUrl: publicUrl }),
      publicUrl,
    );
  });

  it("keeps signed TTL short and documents expiry behavior", () => {
    assert.equal(PRIVATE_ATTACHMENT_SIGNED_TTL_SECONDS, 120);
    assert.ok(PRIVATE_ATTACHMENT_SIGNED_TTL_SECONDS <= 300);
  });
});

describe("private attachment wiring in routes and migration", () => {
  it("adds a private bucket migration without flipping couple-messages public=false", () => {
    const mig = readFileSync(
      resolve("supabase/migrations/20270409130000_private_conversation_attachment_storage.sql"),
      "utf8",
    );
    assert.match(mig, /conversation-private-attachments/);
    assert.match(mig, /public,\s*false|public = excluded\.public/);
    assert.doesNotMatch(mig, /update storage\.buckets[\s\S]*couple-messages[\s\S]*public = false/);
  });

  it("venue upload routes selected threads to the private bucket", () => {
    const src = readFileSync(resolve("app/api/conversations/upload/route.ts"), "utf8");
    assert.match(src, /PRIVATE_CONVERSATION_ATTACHMENT_BUCKET/);
    assert.match(src, /conversationUsesPrivateAttachments/);
    assert.match(src, /toPrivateAttachmentRef/);
    assert.match(src, /assertStaffMaySendInConversation/);
    assert.match(src, new RegExp(PUBLIC_CONVERSATION_ATTACHMENT_BUCKET));
  });

  it("portal upload requires conversation ACL for selected and passes conversationId", () => {
    const upload = readFileSync(resolve("app/api/portal/messages/upload/route.ts"), "utf8");
    assert.match(upload, /portal_session_may_access_conversation/);
    assert.match(upload, /PRIVATE_CONVERSATION_ATTACHMENT_BUCKET/);
    const ui = readFileSync(resolve("components/portal/message-section.tsx"), "utf8");
    assert.match(ui, /form\.append\("conversationId", threadId\)/);
  });

  it("download routes exist for venue and portal with membership checks", () => {
    const venue = readFileSync(
      resolve("app/api/conversations/attachments/[id]/file/route.ts"),
      "utf8",
    );
    assert.match(venue, /assertStaffMayViewConversation/);
    assert.match(venue, /resolveAuthorizedAttachmentRedirectUrl/);
    const portal = readFileSync(
      resolve("app/api/portal/messages/attachments/[id]/file/route.ts"),
      "utf8",
    );
    assert.match(portal, /assertPortalTokenMayAccessAttachment/);
    assert.match(portal, /createSignedUrl|resolveAuthorizedAttachmentRedirectUrl/);
  });

  it("repository rewrites private attachment URLs for venue and portal message loads", () => {
    const repo = readFileSync(resolve("lib/conversations/repository.ts"), "utf8");
    assert.match(repo, /mapVenueAttachmentUrls/);
    assert.match(repo, /mapPortalAttachmentUrls/);
  });

  it("email outbound resolves private refs to fetchable signed URLs", () => {
    const service = readFileSync(resolve("lib/conversations/service.ts"), "utf8");
    assert.match(service, /resolveAttachmentUrlForOutboundFetch/);
  });

  it("bucket constant names stay aligned", () => {
    assert.equal(PRIVATE_CONVERSATION_ATTACHMENT_BUCKET, "conversation-private-attachments");
    assert.equal(PUBLIC_CONVERSATION_ATTACHMENT_BUCKET, "couple-messages");
  });
});
