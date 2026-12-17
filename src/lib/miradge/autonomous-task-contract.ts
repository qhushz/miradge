export const SUPPORTED_AUTONOMOUS_TASK_TYPES = ["ai_task", "deep_research"] as const;
export type SupportedAutonomousTaskType = (typeof SUPPORTED_AUTONOMOUS_TASK_TYPES)[number];

export function isSupportedAutonomousTaskType(value: unknown): value is SupportedAutonomousTaskType {
  return typeof value === "string"
    && (SUPPORTED_AUTONOMOUS_TASK_TYPES as readonly string[]).includes(value);
}

/** Retry count means retries after the first attempt; attempt 1 gets 15s backoff. */
export function autonomousRetryDelaySeconds(attemptCount: number): number {
  if (!Number.isSafeInteger(attemptCount) || attemptCount < 1) {
    throw new Error("Autonomous task attempt count must be a positive integer.");
  }
  return Math.min(600, 15 * (2 ** Math.min(attemptCount - 1, 5)));
}

export function shouldRetryAutonomousTask(input: {
  attemptCount: number;
  maxRetries: number;
  permanentFailure: boolean;
}): boolean {
  if (!Number.isSafeInteger(input.attemptCount) || input.attemptCount < 1) return false;
  if (!Number.isSafeInteger(input.maxRetries) || input.maxRetries < 0 || input.maxRetries > 10) return false;
  return !input.permanentFailure && input.attemptCount <= input.maxRetries;
}

/** When a user's credits run out, unfinished tasks resume daily at 5:30 PM IST (12:00 UTC). */
export const CREDIT_RESUME_UTC_HOUR = 12;
export const CREDIT_RESUME_UTC_MINUTE = 0;
export const CREDIT_RESUME_LABEL = "5:30 PM IST";
/** A task that still has no credits after this many resume attempts is failed instead of waiting forever. */
export const MAX_CREDIT_DEFERRALS = 7;

/** Next 5:30 PM IST strictly after `from`. */
export function nextCreditResumeAt(from: Date = new Date()): Date {
  const t = from.getTime();
  if (!Number.isFinite(t)) throw new Error("A valid date is required.");
  const next = new Date(Date.UTC(
    from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(),
    CREDIT_RESUME_UTC_HOUR, CREDIT_RESUME_UTC_MINUTE, 0, 0,
  ));
  if (next.getTime() <= t) next.setUTCDate(next.getUTCDate() + 1);
  return next;
}
