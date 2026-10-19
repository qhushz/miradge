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
