import type { InquiryFormQuestion, InquiryMode } from "@/lib/inquiry-form/types";

/**
 * Free-text “best times / tour availability” is only useful on Request
 * information. Schedule a tour already collects a concrete tour slot.
 */
export function isScheduleTourRedundantCustomQuestion(questionText: string): boolean {
  const t = questionText.trim().toLowerCase();
  if (!t) return false;
  if (t.includes("tour availability")) return true;
  if (t.includes("best times that work")) return true;
  return false;
}

/** Custom questions shown for the active public form mode. */
export function customQuestionsVisibleForMode(
  questions: readonly InquiryFormQuestion[],
  mode: InquiryMode | null,
): InquiryFormQuestion[] {
  if (mode !== "schedule_tour") return [...questions];
  return questions.filter((q) => !isScheduleTourRedundantCustomQuestion(q.questionText));
}
