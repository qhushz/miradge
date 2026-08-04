# API Key Health Check

You currently have **41 secrets** stored (40 yours + 1 Lovable-managed gateway key).

## What's stored right now

| Category | Keys |
| --- | --- |
| Text brains | Cerebras x3, Gemini x3, DeepSeek x3, OpenAI x3, OpenRouter x3, Groq x2, Mistral, Cohere, HuggingFace, Lovable gateway |
| Image | ModelsLab x2, Pixazo x3, Stability, Cloudflare (key + account id) |
| Video | Kling x3, Hailuo x2, PixVerse, Vidu, WaveSpeed |
| Voice | ElevenLabs, MiniMax (key + group id), Smallest.ai |

Storing a key does not prove it works — only a live call does. Nothing has been tested yet, so I can't tell you which are dead until we actually ping each provider.

## Plan: a real key-health scanner

1. Add a protected diagnostics endpoint that, for every key above, fires one tiny, cheapest-possible live request to that provider (1-token chat completion, a models list, or a balance/account endpoint where the provider offers one).
2. Classify each key from the real HTTP response:
   - **live** — 200 OK
   - **dead** — 401/403 (invalid or revoked)
   - **rate-limited / out of credit** — 429 or 402
   - **unreachable** — timeout or network error
3. Run all checks in parallel with a short timeout so the full scan finishes in a few seconds.
4. Report back in chat: a per-key table of status, plus a summary of how many are live vs dead, and which providers are down to zero working keys.
5. Optionally keep the endpoint as a hidden `/health` page so you can re-scan anytime a key expires.

## Technical notes

- New file `src/routes/api/public/key-health.ts` (TanStack server route), guarded by a secret query token so it isn't publicly scannable.
- Read every key inside the handler via `process.env[...]`; never return key values, only names + status.
- Image/video providers get their cheapest metadata or account endpoint rather than an actual generation, so the scan costs nothing.
- Providers with no free status endpoint (ModelsLab, Pixazo, Vidu) get a minimal request whose auth error vs. validation error distinguishes a dead key from a live one.
