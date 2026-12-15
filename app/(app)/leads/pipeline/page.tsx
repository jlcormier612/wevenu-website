import type { Metadata } from "next";
import Link from "next/link";
import { GitBranch } from "lucide-react";

import { PipelineBoard } from "@/components/leads/pipeline-board";
import { PageHeader } from "@/components/shell/module-placeholder";
import { Button } from "@/components/ui/button";
import { ensureStandardSalesPipelineForCurrentVenue, getLeads } from "@/lib/leads/service";
import { getActiveTemplate } from "@/lib/pipeline-templates/service";

export const metadata: Metadata = { title: "Pipeline" };

export default async function PipelinePage() {
  await ensureStandardSalesPipelineForCurrentVenue();
  const [inventory, activeTemplate] = await Promise.all([getLeads(), getActiveTemplate()]);
  const venueStages = activeTemplate?.stages ?? null;
  const usingCustomPipeline = (venueStages?.length ?? 0) > 0;

  return (
    <div className="htc-hospitality-page space-y-4 sm:space-y-6">
      <div className="htc-hospitality-heading htc-hospitality-intro-accent">
        <PageHeader
          title="Pipeline"
          description={
            usingCustomPipeline
              ? `Live stages follow your active pipeline${activeTemplate?.name ? ` (${activeTemplate.name})` : ""}. Booked couples are worked in Clients.`
              : "Live stages follow the seven sales lifecycle labels. Booked and Lost are outcomes. Open Booked in Clients."
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="ghost" size="sm" render={<Link href="/library/pipeline-templates" />}>
                <GitBranch className="mr-1.5 h-3.5 w-3.5" />Customize Pipeline
              </Button>
              <Button variant="outline" size="sm" render={<Link href="/leads" />}>List View</Button>
            </div>
          }
        />
      </div>

      <PipelineBoard leads={inventory} venueStages={venueStages} />
    </div>
  );
}
