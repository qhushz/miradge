import { createFileRoute } from "@tanstack/react-router";
import { consumeQuota, quotaResponse } from "@/lib/miradge/quota.server";
import { refundCredit } from "@/lib/miradge/credits.server";
import {
  LIMITS,
  badRequest,
  optionalString,
  readJson,
  requireString,
} from "@/lib/miradge/validate.server";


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

type Body = { language?: unknown; code?: unknown; input?: unknown };

export const Route = createFileRoute("/api/run-code")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const quota = await consumeQuota(request, { failClosed: true });
        if (!quota.allowed) return quotaResponse(quota);

        let language: string;
        let code: string;
        let input: string;
        try {
          const body = await readJson<Body>(request);
          language = optionalString(body.language, 32);
          code = requireString(body.code, LIMITS.code, "code");
          input = optionalString(body.input, LIMITS.stdin);
        } catch (err) {
          await refundCredit(request, "requests");
          return badRequest(err);
        }

        // Allow-list only: the language string never reaches the runner raw.
        const compiler = compilerFor(language);
        if (!compiler) {
          await refundCredit(request, "requests");
          return Response.json(
            { error: `MIRADGE can't run "${language || "that"}" yet.` },
            { status: 400 },
          );
        }


        const key = process.env["ONLINECOMPILER_API_KEY"];
        if (!key) {
          await refundCredit(request, "requests");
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
            await refundCredit(request, "requests");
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
          await refundCredit(request, "requests");
          return Response.json(
            { error: "Runner is busy right now — please retry." },
            { status: 503 },
          );
        }
      },
    },
  },
});
