/**
 * Vendor Portal data export. Server-only.
 * Authorization: getVendorUser() + get_vendor_export RPC (current_user_vendor_id).
 */
import { createVendorClient as createClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import { getVendorUser } from "@/lib/vendor-auth/service";

export type VendorExportResult =
  | { ok: true; payload: Record<string, unknown>; filename: string }
  | { ok: false; status: 401 | 403 | 500 | 503; message: string };

export async function buildVendorExport(): Promise<VendorExportResult> {
  if (!isSupabaseConfigured) {
    return { ok: false, status: 503, message: "Backend not configured." };
  }
  const vendorUser = await getVendorUser();
  if (!vendorUser) {
    return { ok: false, status: 401, message: "You need to be signed in as a vendor." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_vendor_export");
  if (error) {
    console.error("[vendor-export] rpc failed", error.message);
    return { ok: false, status: 500, message: "Could not export your data." };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, status: 500, message: "Could not export your data." };
  }
  const payload = data as Record<string, unknown>;
  if (payload.error === "not_authorized") {
    return { ok: false, status: 403, message: "You do not have permission to export this data." };
  }
  if (payload.vendorId && String(payload.vendorId) !== vendorUser.vendorId) {
    return { ok: false, status: 403, message: "You do not have permission to export this data." };
  }

  const date = new Date().toISOString().slice(0, 10);
  return {
    ok: true,
    payload,
    filename: `my-hello-to-cheers-vendor-data-${date}.json`,
  };
}
