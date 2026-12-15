/**
 * Pure helpers for Automation "exit when pipeline stage changes".
 * Default off per sequence — venues opt in (Oehme Tour Requested nurture).
 */

export function pipelineStageChanged(
  previousPipelineStageId: string | null | undefined,
  nextPipelineStageId: string | null | undefined,
): boolean {
  const prev = previousPipelineStageId ?? null;
  const next = nextPipelineStageId ?? null;
  if (prev === next) return false;
  return true;
}

/** Whether opt-in sequences should exit for this pipeline move. */
export function shouldExitOptInOnPipelineMove(args: {
  exitOnStageChange: boolean;
  previousPipelineStageId: string | null | undefined;
  nextPipelineStageId: string | null | undefined;
}): boolean {
  if (!args.exitOnStageChange) return false;
  return pipelineStageChanged(args.previousPipelineStageId, args.nextPipelineStageId);
}
