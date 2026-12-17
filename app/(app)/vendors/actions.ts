"use server";

import { revalidatePath } from "next/cache";

import { createVendor, deleteVendor_, reactivateVendor_ } from "@/lib/vendors/service";
import { previewVendorInvite, sendVendorInvite } from "@/lib/vendor-invites/service";
import type { VendorInviteEmailContent } from "@/lib/vendor-invites/preview";
import { getCurrentVenue } from "@/lib/venue/service";
import type { CreateVendorResult, VendorActionResult, VendorInput } from "@/lib/vendors/types";

export async function createVendorAction(input: VendorInput): Promise<CreateVendorResult> {
  const result = await createVendor(input);
  if (result.ok) revalidatePath("/vendors");
  return result;
}

export async function deleteVendorAction(vendorId: string): Promise<VendorActionResult> {
  const result = await deleteVendor_(vendorId);
  if (result.ok) { revalidatePath("/vendors"); revalidatePath(`/vendors/${vendorId}`); }
  return result;
}

export async function reactivateVendorAction(vendorId: string): Promise<VendorActionResult> {
  const result = await reactivateVendor_(vendorId);
  if (result.ok) { revalidatePath("/vendors"); revalidatePath(`/vendors/${vendorId}`); }
  return result;
}

/** Preview only — does not insert an invitation or send email. */
export async function previewVendorInviteAction(
  vendorId: string,
): Promise<{ ok: true; preview: VendorInviteEmailContent } | { ok: false; message: string }> {
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "Session expired." };
  return previewVendorInvite(venue.name, vendorId);
}

export async function sendVendorInviteAction(vendorId: string): Promise<VendorActionResult & { method?: string }> {
  const venue = await getCurrentVenue();
  if (!venue) return { ok: false, message: "Session expired." };
  return sendVendorInvite(venue.id, venue.name, vendorId);
}

export async function setRequiredVendorCategoriesAction(
  categories: string[],
): Promise<VendorActionResult> {
  const { setVenueRequiredVendorCategories } = await import("@/lib/vendors/required-categories");
  const result = await setVenueRequiredVendorCategories(categories);
  if (result.ok) revalidatePath("/vendors");
  return result;
}
