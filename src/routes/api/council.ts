import { createFileRoute } from "@tanstack/react-router";
import {
  VAULT_PROVIDERS, authenticatedVaultUser, consumeByoRateLimit, hasTrustedVaultOrigin, resolveByoAccessForUserId,
  type ByoCredential,
} from "@/lib/miradge/vault.server";

// "Council": one question goes to up to 10 agents at once. Each agent is a saved provider key of the signed-in user
// (their own key, their own cost) playing a different role. A last pass merges the answers. Keys never leave the server.
const ROLES = [
  { id: "researcher", label: "Researcher", rule: "Give the most accurate, well-grounded answer. Say what you are unsure about." },
  { id: "skeptic", label: "Skeptic", rule: "Look for mistakes, risks and weak assumptions. Say what could go wrong." },
  { id: "builder", label: "Builder", rule: "Give a practical step-by-step way to get it done." },
  { id: "simplifier", label: "Simplifier", rule: "Explain it in the simplest plain words a beginner would understand." },
  { id: "strategist", label: "Strategist", rule: "Think about the big picture, options and trade-offs, then recommend one." },
  { id: "coder", label: "Coder", rule: "If code helps, write short correct code. Otherwise be technical and exact." },
  { id: "critic", label: "Editor", rule: "Give a tight, well-written answer with nothing extra." },
  { id: "creative", label: "Creative", rule: "Offer fresh ideas others might miss." },
  { id: "safety", label: "Safety checker", rule: "Point out legal, privacy or safety issues to watch for." },
  { id: "realist", label: "Realist", rule: "Say what is realistic in time, money and effort." },
] as const;

const NO_STORE = { "Cache-Control": "no-store" };

async function ask(cred: ByoCredential, system: string, prompt: string, maxTokens: number): Promise<{ text: string; ms: number } | { error: string; ms: number }> {
  const cfg = VAULT_PROVIDERS[cred.provider];
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 40_000);
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json", Authorization: `Bearer ${cred.apiKey}` };
    if (cred.provider === "openrouter") { headers["HTTP-Referer"] = "https://miradge.in"; headers["X-Title"] = "MIRADGE"; }
    const res = await fetch(cfg.url, {
      method: "POST", headers, signal: ctrl.signal,
      body: JSON.stringify({
        model: cfg.model, stream: false, max_tokens: maxTokens,
        messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
        ...(cred.provider === "gemini" ? { reasoning_effort: "low" } : {}),
      }),
    });
    if (!res.ok) return { error: res.status === 401 || res.status === 403 ? "Key was rejected" : res.status === 429 ? "Rate limited" : res.status === 402 ? "No credit left" : "Provider error", ms: Date.now() - started };
    const json = await res.json() as { choices?: Array<{ message?: { content?: unknown } }> };
    const c = json.choices?.[0]?.message?.content;
    const text = typeof c === "string" ? c.trim() : "";
    return text ? { text, ms: Date.now() - started } : { error: "Empty reply", ms: Date.now() - started };
  } catch (e) {
    return { error: e instanceof Error && e.name === "AbortError" ? "Timed out" : "Network error", ms: Date.now() - started };
  } finally { clearTimeout(timer); }
}

export const Route = createFileRoute("/api/council")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!hasTrustedVaultOrigin(request)) return Response.json({ error: "Cross-origin requests are not allowed." }, { status: 403, headers: NO_STORE });
        const user = await authenticatedVaultUser(request);
        if (!user) return Response.json({ error: "Sign in to use the Council." }, { status: 401, headers: NO_STORE });
        let body: { prompt?: unknown; agents?: unknown };
        try { body = await request.json(); } catch { return Response.json({ error: "Invalid request." }, { status: 400, headers: NO_STORE }); }
        const prompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, 4000) : "";
        if (prompt.length < 2) return Response.json({ error: "Type a question first." }, { status: 400, headers: NO_STORE });
        const want = Math.max(2, Math.min(10, Math.floor(Number(body.agents) || 5)));

        const allowed = await consumeByoRateLimit(user.id);
        if (allowed === null) return Response.json({ error: "Protection is temporarily unavailable. Nothing was sent." }, { status: 503, headers: NO_STORE });
        if (!allowed) return Response.json({ error: "Too many requests. Wait a minute." }, { status: 429, headers: { ...NO_STORE, "Retry-After": "60" } });

        const access = await resolveByoAccessForUserId(user.id);
        if (access.kind === "blocked") return Response.json({ error: access.message }, { status: access.status, headers: NO_STORE });
        if (access.kind !== "active") return Response.json({ error: "The Council uses your own API keys. Switch to BYO mode and add at least one key in the Safety Vault." }, { status: 400, headers: NO_STORE });
        const creds = access.credentials;
        const jobs = Array.from({ length: want }, (_, i) => ({ role: ROLES[i], cred: creds[i % creds.length] }));
        const results = await Promise.all(jobs.map(async (j) => {
          const r = await ask(j.cred, `You are the ${j.role.label} on a panel of AI advisers. ${j.role.rule} Keep it under 200 words. Reply in the user's language.`, prompt, 500);
          return { role: j.role.label, provider: VAULT_PROVIDERS[j.cred.provider].label, ...("text" in r ? { text: r.text } : { error: r.error }), ms: r.ms };
        }));
        const good = results.filter((r): r is typeof r & { text: string } => "text" in r && !!r.text);
        let summary: string | null = null;
        if (good.length >= 2) {
          const merged = good.map((r, i) => `Adviser ${i + 1} (${r.role}):\n${r.text}`).join("\n\n");
          const s = await ask(creds[0], "You merge answers from several AI advisers into one final answer. Keep what they agree on, point out real disagreements, drop mistakes, and end with a clear recommendation. Be concise and use the user's language.", `Question:\n${prompt}\n\n${merged}`, 700);
          if ("text" in s) summary = s.text;
        } else if (good.length === 1) summary = good[0].text;
        return Response.json({ agents: results, summary, used: creds.length }, { headers: NO_STORE });
      },
    },
  },
});
