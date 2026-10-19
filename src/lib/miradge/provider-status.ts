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

export function providerUnavailableMessage(reason?: ProviderUnavailableReason): string {
  if (reason === "not-configured") {
    return "MIRADGE has no AI provider keys configured in this deployment. Add a supported server-side provider key in Vercel using the exact variable name from docs/ENVIRONMENT.md, then redeploy.";
  }
  if (reason === "vision-not-configured") {
    return "MIRADGE has no configured vision-capable AI provider for this image. Configure a supported vision provider in Vercel and redeploy.";
  }
  return "MIRADGE tried the configured AI providers, but all attempts failed. Check provider key validity, current model IDs, quotas, and the Vercel server logs for [MIRADGE provider failure].";
}

export function providerUnavailableCode(reason?: ProviderUnavailableReason): string {
  if (reason === "not-configured") return "AI_PROVIDER_NOT_CONFIGURED";
  if (reason === "vision-not-configured") return "VISION_PROVIDER_NOT_CONFIGURED";
  return "AI_PROVIDERS_FAILED";
}
