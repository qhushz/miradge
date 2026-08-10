import { createFileRoute } from "@tanstack/react-router";
import { consumeQuota, quotaResponse } from "@/lib/miradge/quota.server";

const COMPILERS: Record<string, string> = {
  python: "python-3.14",
  py: "python-3.14",
  python3: "python-3.14",
  c: "gcc-15",
  cpp: "g++-15",
  "c++": "g++-15",
  java: "openjdk-25",
  csharp: "dotnet-csharp-9",
  cs: "dotnet-csharp-9",
  fsharp: "dotnet-fsharp-9",
  php: "php-8.5",
  ruby: "ruby-4.0",
  rb: "ruby-4.0",
  haskell: "haskell-9.12",
  go: "go-1.26",
  golang: "go-1.26",
  rust: "rust-1.93",
  rs: "rust-1.93",
  typescript: "typescript-deno",
  ts: "typescript-deno",
  javascript: "typescript-deno",
  js: "typescript-deno",
  node: "typescript-deno",
  deno: "typescript-deno",
};

export function compilerFor(lang: string): string | null {
  return COMPILERS[lang.trim().toLowerCase()] ?? null;
}

type Body = { language?: string; code?: string; input?: string };

export const Route = createFileRoute("/api/run-code")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const quota = await consumeQuota(request);
        if (!quota.allowed) return quotaResponse(quota);

        const { language = "", code = "", input = "" } = (await request.json()) as Body;
        if (!code.trim()) return Response.json({ error: "No code to run." }, { status: 400 });
        if (code.length > 40000) {
          return Response.json({ error: "That snippet is too long to run." }, { status: 400 });
        }

        const compiler = compilerFor(language);
        if (!compiler) {
          return Response.json(
            { error: `MIRADGE can't run "${language || "that"}" yet.` },
            { status: 400 },
          );
        }

        const key = process.env["ONLINECOMPILER_API_KEY"];
        if (!key) {
          return Response.json({ error: "Code runner isn't configured yet." }, { status: 503 });
        }

        try {
          const res = await fetch("https://api.onlinecompiler.io/api/run-code-sync/", {
            method: "POST",
            headers: { Authorization: key, "Content-Type": "application/json" },
            body: JSON.stringify({ compiler, code, input: input.slice(0, 4000) }),
          });
          const text = await res.text();
          if (!res.ok) {
            return Response.json(
              { error: "Runner is busy right now — please retry." },
              { status: 503 },
            );
          }
          let json: Record<string, unknown>;
          try {
            json = JSON.parse(text) as Record<string, unknown>;
          } catch {
            return Response.json({ output: text, error: "", status: "success" });
          }
          return Response.json({
            output: String(json.output ?? ""),
            error: String(json.error ?? ""),
            status: String(json.status ?? "success"),
            time: json.time ?? null,
            exit_code: json.exit_code ?? null,
          });
        } catch {
          return Response.json(
            { error: "Runner is busy right now — please retry." },
            { status: 503 },
          );
        }
      },
    },
  },
});
