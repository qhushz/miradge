export type AgentTaskResult = Record<string, unknown>;

export function deviceOwnsTask(result: unknown, deviceId: string | null | undefined): boolean {
  if (!deviceId || !result || typeof result !== "object" || Array.isArray(result)) return false;
  return (result as AgentTaskResult).executorDeviceId === deviceId;
}

export function withDeviceOwner(result: unknown, deviceId: string): AgentTaskResult {
  const base = result && typeof result === "object" && !Array.isArray(result)
    ? result as AgentTaskResult
    : {};
  return { ...base, executorDeviceId: deviceId };
}

export function withoutDeviceOwner(result: unknown): AgentTaskResult {
  const base = result && typeof result === "object" && !Array.isArray(result)
    ? result as AgentTaskResult
    : {};
  const { executorDeviceId: _executorDeviceId, ...remaining } = base;
  return remaining;
}
