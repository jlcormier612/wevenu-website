/**
 * Mandatory abort guards for future automated Sandbox / DB tests.
 *
 * Import and call `createAutomationGuard` at the start of any script that
 * hits Sandbox, Production-adjacent APIs, or runs multi-request workloads.
 * Do not disable these limits to "finish" a run — raise a tracked exception
 * instead of expanding load.
 */

export type AutomationGuardOptions = {
  /** Wall-clock abort (ms). Default 90s. */
  maxRuntimeMs?: number;
  /** Max outbound HTTP / DB-style requests. Default 40. */
  maxRequests?: number;
  /** Human label for abort messages. */
  label?: string;
};

export type AutomationGuard = {
  /** Record one outbound request; throws when over maxRequests. */
  trackRequest: (detail?: string) => void;
  /** Throws when wall clock exceeded. Call between steps. */
  checkRuntime: (detail?: string) => void;
  /** Combined check after each unit of work. */
  checkpoint: (detail?: string) => void;
  /** Current counters (for reports). */
  snapshot: () => {
    requests: number;
    elapsedMs: number;
    maxRequests: number;
    maxRuntimeMs: number;
  };
  /** Abort immediately with reason. */
  abort: (reason: string) => never;
};

export class AutomationGuardAbortError extends Error {
  readonly code = "AUTOMATION_GUARD_ABORT" as const;
  constructor(message: string) {
    super(message);
    this.name = "AutomationGuardAbortError";
  }
}

export function createAutomationGuard(
  options: AutomationGuardOptions = {},
): AutomationGuard {
  const maxRuntimeMs = options.maxRuntimeMs ?? 90_000;
  const maxRequests = options.maxRequests ?? 40;
  const label = options.label?.trim() || "automation";
  const started = Date.now();
  let requests = 0;

  const abort = (reason: string): never => {
    throw new AutomationGuardAbortError(
      `[${label}] aborted: ${reason} (requests=${requests}/${maxRequests}, elapsedMs=${Date.now() - started}/${maxRuntimeMs})`,
    );
  };

  const checkRuntime = (detail?: string) => {
    const elapsed = Date.now() - started;
    if (elapsed > maxRuntimeMs) {
      abort(
        `max runtime exceeded${detail ? ` at ${detail}` : ""} (${elapsed}ms > ${maxRuntimeMs}ms)`,
      );
    }
  };

  const trackRequest = (detail?: string) => {
    checkRuntime(detail);
    requests += 1;
    if (requests > maxRequests) {
      abort(
        `max requests exceeded${detail ? ` at ${detail}` : ""} (${requests} > ${maxRequests})`,
      );
    }
  };

  return {
    trackRequest,
    checkRuntime,
    checkpoint: (detail) => {
      checkRuntime(detail);
      if (requests > maxRequests) {
        abort(
          `max requests exceeded${detail ? ` at ${detail}` : ""} (${requests} > ${maxRequests})`,
        );
      }
    },
    snapshot: () => ({
      requests,
      elapsedMs: Date.now() - started,
      maxRequests,
      maxRuntimeMs,
    }),
    abort,
  };
}
