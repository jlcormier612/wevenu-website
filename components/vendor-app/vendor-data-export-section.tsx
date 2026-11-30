"use client";

import * as React from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const match = /filename="([^"]+)"/.exec(header);
  return match?.[1] ?? null;
}

/**
 * Vendor Portal Profile — Export my data.
 * Same interaction pattern as venue Settings DataExportSection /
 * couple portal "Export my data".
 */
export function VendorDataExportSection() {
  const [pending, setPending] = React.useState(false);

  async function handleExport() {
    setPending(true);
    try {
      const response = await fetch("/api/vendor/export", { method: "GET" });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        toast.error(body?.message ?? "Could not export your data.");
        return;
      }
      const blob = await response.blob();
      const filename =
        filenameFromDisposition(response.headers.get("Content-Disposition")) ??
        `my-hello-to-cheers-vendor-data-${new Date().toISOString().slice(0, 10)}.json`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.setAttribute("data-htc-vendor-export-download", "true");
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("Your data has been exported.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      className="rounded-xl border border-[color:var(--htc-border-warm)] bg-card p-5 space-y-3"
      data-htc-vendor-export="true"
      aria-labelledby="vendor-export-heading"
    >
      <div>
        <h2 id="vendor-export-heading" className="text-sm font-medium text-heading">
          Your data
        </h2>
        <p className="text-sm text-muted-foreground mt-1">
          Download a JSON copy of your vendor profile, venue relationships, event assignments,
          conversation history, and document library details (names and categories — not the
          files themselves). You can still open and download individual documents from Documents.
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        onClick={handleExport}
        disabled={pending}
        data-htc-vendor-export-control="true"
        aria-label="Export my data"
      >
        {pending ? (
          <>
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            Preparing export…
          </>
        ) : (
          <>
            <Download className="mr-1.5 h-4 w-4" />
            Export my data
          </>
        )}
      </Button>
    </section>
  );
}
