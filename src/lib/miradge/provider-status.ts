export type ProviderUnavailableReason =
  | "not-configured"
  | "vision-not-configured"
  | "provider-failed";

export function classifyProviderAvailability(
  configuredProviders: number,
  configuredVisionProviders: number,
  needsVision: boolean,
  attemptsFailed = false,
): ProviderUnavailableReason | null {
  if (configuredProviders <= 0) return "not-configured";
  if (needsVision && configuredVisionProviders <= 0) return "vision-not-configured";
  return attemptsFailed ? "provider-failed" : null;
}

/**
 * Public-facing text only. Never describe internal vendors, model IDs, keys,
 * hosting, environment variables, or server logs to a chat user.
 * Detailed diagnostics belong exclusively in server logs.
 */
export function providerUnavailableMessage(reason?: ProviderUnavailableReason): string {
  if (reason === "vision-not-configured") {
    return "I couldn't analyze that image right now. Please try again in a moment.";
  }
  return "I couldn't generate a response just now. Your message is still here—please try again in a moment.";
}

export function providerUnavailableCode(reason?: ProviderUnavailableReason): string {
  return reason === "vision-not-configured"
    ? "IMAGE_REQUEST_TEMPORARILY_UNAVAILABLE"
    : "AI_REQUEST_TEMPORARILY_UNAVAILABLE";
}

/** Server-side error that retains structured classification for retries. */
export function providerUnavailableError(reason?: ProviderUnavailableReason): Error & {
  code: string;
  providerUnavailableReason: ProviderUnavailableReason;
} {
  return Object.assign(new Error(providerUnavailableMessage(reason)), {
    code: "MIRADGE_PROVIDER_UNAVAILABLE",
    providerUnavailableReason: reason ?? "provider-failed",
  });
}
