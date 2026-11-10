export type ProviderEffort = "low" | "medium" | "smart";

/**
 * Startup ordering is only used before this runtime has latency measurements.
 * OpenRouter is the preferred fast path; the remaining vendors stay available
 * as automatic fallbacks and learned latency wins on warm instances.
 */
export function providerStartupPriority(name: string, effort: ProviderEffort = "medium"): number {
  if (name.startsWith("openrouter")) return 0;
  if (name === "fallback") return 1;
  if (effort === "smart") {
    if (name.startsWith("deepseek")) return 2;
    if (name.startsWith("openai")) return 3;
    if (name.startsWith("gemini")) return 4;
    if (name.startsWith("groq")) return 5;
    if (name.startsWith("cerebras")) return 6;
  }
  if (name.startsWith("groq")) return 2;
  if (name.startsWith("cerebras")) return 3;
  if (name.startsWith("openai")) return 4;
  if (name.startsWith("deepseek")) return 5;
  if (name.startsWith("gemini")) return 6;
  if (name.startsWith("mistral")) return 7;
  if (name.startsWith("cohere")) return 8;
  return 9;
}
