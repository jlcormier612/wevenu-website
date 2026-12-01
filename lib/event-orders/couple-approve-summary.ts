/**
 * Short “what’s included vs additional” summary before couple approve.
 * Classification uses the authoritative line `isIncluded` flag only.
 */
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
  };
}

export function buildCoupleApproveSummary(input: {
  lines: CoupleApproveSummaryLineInput[];
  definition: ChoicesDefinition | null;
  answers: ChoicesAnswers;
}): CoupleApproveSummary {
  const included: CoupleApproveSummaryLine[] = [];
  const additional: CoupleApproveSummaryLine[] = [];
  for (const line of input.lines) {
    const summaryLine = toSummaryLine(line);
    if (summaryLine.isIncluded) included.push(summaryLine);
    else additional.push(summaryLine);
  }

  const additionalTotal = Number(
    additional
      .reduce((sum, line) => {
        if (line.unitPrice == null) return sum;
        return sum + (line.amount ?? 0);
      }, 0)
      .toFixed(2),
  );

  const choices: CoupleApproveSummaryChoice[] = [];
  if (input.definition) {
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

  return { included, additional, additionalTotal, choices };
}
