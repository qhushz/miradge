/** Which of the user's devices a task is for. Tasks default to the PC. */
export type TaskTarget = "pc" | "phone";

export const PHONE_DEVICE_NAME = "MIRADGE Phone";

export function parseTarget(value: unknown): TaskTarget | null {
  if (value === undefined || value === null || value === "") return "pc";
  return value === "pc" || value === "phone" ? value : null;
}

export function isPhoneDevice(name: unknown): boolean {
  return name === PHONE_DEVICE_NAME;
}

/** The target a device may poll for. Phones only see phone tasks; every other device never sees them. */
export function pollTargetFor(deviceName: unknown, requested: string | null): TaskTarget {
  if (isPhoneDevice(deviceName)) return "phone";
  return requested === "phone" ? "phone" : "pc";
}

/** What a paired device may create: a phone sends work to the PC, the PC sends work to the phone. */
export function deviceMayCreate(deviceName: unknown, kind: string | undefined, target: TaskTarget): boolean {
  if (isPhoneDevice(deviceName)) return kind === "desktop" && target === "pc";
  if (deviceName === "MIRADGE Cloud Code Worker") return kind === "code" && target === "pc";
  if (kind === "browser") return target === "pc";
  return kind === "desktop" && target === "phone";
}
