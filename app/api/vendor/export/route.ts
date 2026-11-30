/**
 * GET /api/vendor/export
 *
 * Vendor Portal "Export my data" — authenticated vendor session only.
 * Mirrors couple portal /api/portal/export (JSON download) and venue
 * Settings export authorization discipline (server-side gate + RPC).
 */
import { buildVendorExport } from "@/lib/vendor-export/service";

export const dynamic = "force-dynamic";

export async function GET() {
  const result = await buildVendorExport();
  if (!result.ok) {
    return Response.json({ message: result.message }, { status: result.status });
  }
  const body = JSON.stringify(result.payload, null, 2);
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${result.filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
