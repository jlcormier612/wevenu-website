import {
  guestGuideHasContent,
  type VenueGuideForAudience,
} from "@/lib/venue-guide/audience";
import { groupPlanningTipsByCategory } from "@/lib/planning-tips/filters";
import type { PublishedPlanningTip } from "@/lib/planning-tips/types";

export type FromTheVenueItem = {
  id: string;
  /** Accordion title */
  title: string;
  body: string;
  /** Optional category heading grouping */
  category?: string;
};

function pushProse(
  items: FromTheVenueItem[],
  id: string,
  title: string,
  body: string | null | undefined,
  category = "Venue info",
) {
  if (!body || !body.trim()) return;
  items.push({ id, title, body: body.trim(), category });
}

/** Build accordion rows from guest-projected guide + guest tips. */
export function buildFromTheVenueItems(input: {
  guide: VenueGuideForAudience | null | undefined;
  tips: ReadonlyArray<PublishedPlanningTip>;
}): FromTheVenueItem[] {
  const items: FromTheVenueItem[] = [];
  const guide = input.guide;

  if (guide) {
    pushProse(items, "guide-parking", "Parking", guide.parkingInfo);
    pushProse(items, "guide-transport", "Getting here", guide.transportation);
    pushProse(items, "guide-policies", "Property rules", guide.policies);
    pushProse(items, "guide-ceremony", "Ceremony & arrival", guide.ceremonyInstructions);
    pushProse(items, "guide-weather", "Weather & rain plan", guide.rainPlan);
    pushProse(items, "guide-things", "Things to know", guide.thingsToDo);
    pushProse(items, "guide-hotels", "Accommodations", guide.nearbyAccommodations);

    if (guide.hotelBlocks?.length) {
      const lines = (guide.hotelBlocks as {
        name?: string;
        code?: string;
        notes?: string;
        url?: string;
      }[])
        .filter((h) => h && typeof h.name === "string" && h.name.trim())
        .map((h) => {
          const bits = [h.name!.trim()];
          if (h.code) bits.push(`code ${h.code}`);
          if (h.notes) bits.push(h.notes);
          if (h.url) bits.push(h.url);
          return `• ${bits.join(" — ")}`;
        });
      if (lines.length) {
        items.push({
          id: "guide-hotel-blocks",
          title: "Hotel blocks",
          body: lines.join("\n"),
          category: "Venue info",
        });
      }
    }

    for (const [i, faq] of (guide.faqs ?? []).entries()) {
      if (!faq.question?.trim()) continue;
      items.push({
        id: `guide-faq-${i}`,
        title: faq.question.trim(),
        body: (faq.answer ?? "").trim() || "—",
        category: "Venue FAQs",
      });
    }
  }

  const tipGroups = groupPlanningTipsByCategory([...input.tips]);
  for (const group of tipGroups) {
    for (const tip of group.tips) {
      items.push({
        id: `tip-${tip.id}`,
        title: tip.title,
        body: tip.body,
        category: group.category,
      });
    }
  }

  return items;
}

export function fromTheVenueHasContent(input: {
  guide: VenueGuideForAudience | null | undefined;
  tips: ReadonlyArray<PublishedPlanningTip>;
}): boolean {
  if (input.tips.length > 0) return true;
  return guestGuideHasContent(input.guide);
}
