/**
 * Vendor invite preview — same builders as send, never persists or emails.
 */
import { buildVendorInviteHtml, buildVendorInviteText } from "@/lib/email/vendor-invite";
import { publicAppOrigin } from "@/lib/env";

export const VENDOR_INVITE_ACCESS_WARNING =
  "Sending this invitation emails the vendor a Vendor Portal claim link. They can create or access a vendor login, take ownership of their profile, and collaborate on events once selected. This is separate from assigning them to a specific event.";

export type VendorInviteEmailContent = {
  to: string;
  subject: string;
  html: string;
  text: string;
  vendorName: string;
  venueName: string;
  acceptUrl: string;
};

/** Stand-in accept URL for preview only — never a real claim token. */
export function vendorInvitePreviewAcceptUrl(appOrigin = publicAppOrigin()): string {
  return `${appOrigin.replace(/\/$/, "")}/vendor/accept?token=preview`;
}

export function vendorInviteAcceptUrl(
  claimToken: string,
  appOrigin = publicAppOrigin(),
): string {
  return `${appOrigin.replace(/\/$/, "")}/vendor/accept?token=${claimToken}`;
}

export function buildVendorInviteEmailContent({
  to,
  vendorName,
  venueName,
  acceptUrl,
}: {
  to: string;
  vendorName: string;
  venueName: string;
  acceptUrl: string;
}): VendorInviteEmailContent {
  const subject = `${venueName} has included you as a vendor on Hello to Cheers`;
  return {
    to,
    subject,
    html: buildVendorInviteHtml({ vendorName, venueName, acceptUrl }),
    text: buildVendorInviteText({ vendorName, venueName, acceptUrl }),
    vendorName,
    venueName,
    acceptUrl,
  };
}
