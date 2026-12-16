import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { LibraryPreviewChrome } from "@/components/library/library-preview-chrome";
import { Badge } from "@/components/ui/badge";
import { getItems, getTemplate } from "@/lib/timeline-templates/service";
import { getTimelineStarterMaster } from "@/lib/timeline-templates/starters";
import {
  formatStarterTimelineDayLabel,
  groupTimelineItemsByDay,
} from "@/lib/timeline-templates/constants";
import { summarizeTemplateItemTiming } from "@/lib/timeline/timing-presentation";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const template = await getTemplate(id);
  return { title: template ? `Preview — ${template.name}` : "Preview timeline template" };
}

export default async function TimelineTemplatePreviewPage({ params }: Props) {
  const { id } = await params;
  const [template, items] = await Promise.all([getTemplate(id), getItems(id)]);
  if (!template) notFound();

  const master = template.sourceMasterKey ? getTimelineStarterMaster(template.sourceMasterKey) : undefined;
  const groups = groupTimelineItemsByDay(items);
  const multiDay = groups.length > 1;
  const timedCount = items.filter((item) => summarizeTemplateItemTiming(item) != null).length;
  const helperText =
    timedCount > 0
      ? "Times shown here apply to the Working Timeline when you use this template. Activities without a time stay blank for you to set per event."
      : "Activities and sequence only — add times on the Working Timeline after you apply this template.";

  return (
    <LibraryPreviewChrome
      caption="Timeline template preview — activities, sequence, and any times set on the template. Clients see a working timeline after you apply this to an event."
      editHref={`/library/timeline-templates/${template.id}`}
      libraryHref="/library/timeline-templates"
      libraryLabel="Timeline Templates"
      contentMaxWidthClassName="max-w-xl"
    >
      <div className="space-y-4 pb-10">
        <div className="space-y-1">
          <h1 className="font-heading text-xl font-medium text-heading">{template.name}</h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>Timeline Template</span>
            {template.sourceMasterKey && <Badge variant="muted" className="text-[10px]">Starter</Badge>}
            <span>· {items.length} {items.length === 1 ? "activity" : "activities"}</span>
            {timedCount > 0 && (
              <span>· {timedCount} with time</span>
            )}
          </div>
          {master?.description && <p className="text-sm text-muted-foreground">{master.description}</p>}
          <p className="text-xs text-muted-foreground">{helperText}</p>
        </div>
        <div className="rounded-lg border border-border bg-background p-6 space-y-4">
          {groups.length === 0 ? (
            <p className="text-sm text-muted-foreground">No activities yet.</p>
          ) : (
            groups.map((group) => (
              <div key={group.dayOffset} className="space-y-1.5">
                {multiDay && (
                  <p className="text-xs font-medium text-heading">
                    {formatStarterTimelineDayLabel(group.dayOffset, template.sourceMasterKey)}
                  </p>
                )}
                <ul className="space-y-1">
                  {group.items.map((item) => {
                    const timing = summarizeTemplateItemTiming(item);
                    return (
                      <li
                        key={item.id}
                        className="flex items-baseline gap-3 text-sm text-foreground"
                        data-testid="timeline-template-preview-item"
                      >
                        <span
                          className="w-20 shrink-0 text-xs tabular-nums text-muted-foreground"
                          data-testid="timeline-template-preview-time"
                        >
                          {timing ?? "—"}
                        </span>
                        <span>· {item.title}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </div>
      </div>
    </LibraryPreviewChrome>
  );
}
