/**
 * Short “what’s included vs additional” summary before couple approve.
 * Classification uses the authoritative line `isIncluded` flag only.
 * Selected choices are projected with the same resolveSelectedOptions /
 * guest-count rules that apply on approval — never a separate formula.
 */
import {
  financialDeltaFromLines,
  resolveSelectedOptions,
  type AppliedChoiceLine,
} from "@/lib/client-choices/apply-to-event-order";
import { orderedVisibleChoiceGroups } from "@/lib/client-choices/conditional-groups";
import type { ChoicesAnswers, ChoicesDefinition } from "@/lib/client-choices/types";
import { isEventOrderPortalLineIncluded } from "@/lib/client-portal/event-order-portal-display";

export type CoupleApproveSummaryLine = {
  id: string;
  description: string;
  quantity: number;
  unit: string | null;
  unitPrice: number | null;
  amount: number;
  isIncluded: boolean;
  /** Optional basis for display (e.g. "per person"). */
  pricingBasis: string | null;
  /** True when this row is a not-yet-applied couple selection. */
  fromChoice: boolean;
};

export type CoupleApproveSummaryChoice = {
  groupId: string;
  groupName: string;
  optionLabels: string[];
};

export type CoupleApproveSummary = {
  included: CoupleApproveSummaryLine[];
  additional: CoupleApproveSummaryLine[];
  additionalTotal: number;
  /** Extended total of selected additional choices only (guest-scaled). */
  choiceExtrasTotal: number;
  choices: CoupleApproveSummaryChoice[];
};

export type CoupleApproveSummaryLineInput = {
  id: string;
  description: string;
  sectionId: string | null;
  quantity: number;
  unit: string | null;
  unitPrice: number | null;
  amount: number;
  isIncluded: boolean | null;
};

function toSummaryLine(l: CoupleApproveSummaryLineInput): CoupleApproveSummaryLine {
  const included = isEventOrderPortalLineIncluded(l);
  return {
    id: l.id,
    description: l.description,
    quantity: l.quantity,
    unit: l.unit,
    unitPrice: l.unitPrice,
    amount: l.amount,
    isIncluded: included,
    pricingBasis: null,
    fromChoice: false,
  };
}

function unitForAppliedChoice(line: AppliedChoiceLine): string | null {
  if (line.boundToHeadcount) {
    return line.quantity === 1 ? "guest" : "guests";
  }
  return null;
}

function basisForAppliedChoice(line: AppliedChoiceLine): string | null {
  if (line.boundToHeadcount) return "per person";
  return null;
}

function choiceToSummaryLine(line: AppliedChoiceLine): CoupleApproveSummaryLine {
  return {
    id: `choice:${line.optionId}`,
    description: line.description,
    quantity: line.quantity,
    unit: unitForAppliedChoice(line),
    unitPrice: line.unitPrice,
    amount: line.amount,
    isIncluded: line.isIncluded,
    pricingBasis: basisForAppliedChoice(line),
    fromChoice: true,
  };
}

/**
 * Authoritative projected additional commitment the couple is about to approve:
 * existing Event Order additional lines + guest-scaled selected choices.
 */
export function buildCoupleApproveSummary(input: {
  lines: CoupleApproveSummaryLineInput[];
  definition: ChoicesDefinition | null;
  answers: ChoicesAnswers;
  guestCount?: number | null;
}): CoupleApproveSummary {
  const included: CoupleApproveSummaryLine[] = [];
  const additional: CoupleApproveSummaryLine[] = [];
  for (const line of input.lines) {
    const summaryLine = toSummaryLine(line);
    if (summaryLine.isIncluded) included.push(summaryLine);
    else additional.push(summaryLine);
  }

  let choiceExtrasTotal = 0;
  const choices: CoupleApproveSummaryChoice[] = [];
  if (input.definition) {
    const projected = resolveSelectedOptions(input.definition, input.answers, {
      guestCount: input.guestCount ?? null,
    });
    choiceExtrasTotal = financialDeltaFromLines(projected);
    for (const line of projected) {
      const summaryLine = choiceToSummaryLine(line);
      if (summaryLine.isIncluded) included.push(summaryLine);
      else additional.push(summaryLine);
    }

    const visible = orderedVisibleChoiceGroups(input.definition, input.answers);
    for (const group of visible) {
      const selectedIds = input.answers[group.id]?.optionIds ?? [];
      if (selectedIds.length === 0) continue;
      const optionLabels = input.definition.options
        .filter((o) => o.groupId === group.id && selectedIds.includes(o.id))
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((o) => o.label);
      if (optionLabels.length === 0) continue;
      choices.push({
        groupId: group.id,
        groupName: group.name,
        optionLabels,
      });
    }
  }

  const additionalTotal = Number(
    additional
      .reduce((sum, line) => {
        if (line.isIncluded) return sum;
        if (line.unitPrice == null && !line.fromChoice) return sum;
        return sum + (line.amount ?? 0);
      }, 0)
      .toFixed(2),
  );

  return { included, additional, additionalTotal, choiceExtrasTotal, choices };
}

function displayUnit(unit: string | null | undefined, quantity: number): string | null {
  const raw = unit?.trim() || null;
  if (!raw) return null;
  if (quantity === 1) return raw;
  // Pluralize simple singular units for couple-facing copy (hour → hours).
  if (/s$/i.test(raw)) return raw;
  if (/^(hour|guest|chair|each|unit|person)$/i.test(raw)) {
    if (/^each$/i.test(raw)) return raw;
    if (/^person$/i.test(raw)) return "people";
    return `${raw}s`;
  }
  return raw;
}

/** Format one additional / included approve-summary row for couple display. */
export function formatCoupleApproveSummaryLine(
  line: CoupleApproveSummaryLine,
  formatMoney: (n: number) => string,
): string {
  const unit = displayUnit(line.unit, line.quantity);
  const qtyPart = unit
    ? `${line.quantity} ${unit}`
    : line.quantity === 1
      ? "1"
      : `×${line.quantity}`;
  if (line.isIncluded) {
    return `${line.description} — ${qtyPart} — Included`;
  }
  if (line.unitPrice == null) {
    return `${line.description} — ${qtyPart} — —`;
  }
  const basis = line.pricingBasis ? ` ${line.pricingBasis}` : "";
  return `${line.description} — ${qtyPart} × ${formatMoney(line.unitPrice)}${basis} — ${formatMoney(line.amount)}`;
}
