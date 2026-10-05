import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, Cable, CheckCircle2, Loader2, RefreshCw, Trash2, Wrench } from "lucide-react";
import { apiFetch } from "@/lib/miradge/api";
import { BrandMark } from "@/components/miradge/BrandMark";

type Tool = { name: string; title?: string; description?: string };
type Connector = {
  id: string;
  name: string;
  endpointUrl: string;
  authType: "none" | "bearer";
  status: string;
  tools: Tool[];
  serverInfo?: { name?: string; version?: string };
  lastError?: string | null;
  lastCheckedAt?: string | null;
};

export const Route = createFileRoute("/connectors")({
  ssr: false,
  component: Connectors,
});

function Connectors() {
  const [items, setItems] = useState<Connector[]>([]);
  const [name, setName] = useState("");
  const [endpointUrl, setEndpointUrl] = useState("");
  const [token, setToken] = useState("");
  const [authType, setAuthType] = useState<"none" | "bearer">("none");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function load() {
    const res = await apiFetch("/api/mcp");
    if (!res.ok) {
      setMessage("Sign in to manage MCP connectors.");
      return;
    }
    const body = await res.json() as { connectors?: Connector[] };
    setItems(body.connectors ?? []);
  }

  useEffect(() => { void load(); }, []);

  async function connect() {
    if (!name.trim() || !endpointUrl.trim() || busy) return;
    setBusy(true);
    setMessage("Connecting to MCP server…");
    try {
      const res = await apiFetch("/api/mcp", {
        method: "POST",
        body: JSON.stringify({
          action: "connect",
          name: name.trim(),
          endpointUrl: endpointUrl.trim(),
          authType,
          token: authType === "bearer" ? token : "",
        }),
      });
      const body = await res.json().catch(() => ({})) as { error?: string; connector?: Connector };
      if (!res.ok || !body.connector) throw new Error(body.error ?? "Could not connect.");
      setItems((current) => [body.connector!, ...current]);
      setName("");
      setEndpointUrl("");
      setToken("");
      setMessage(\`\${body.connector.tools?.length ?? 0} tools discovered and ready.\`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not connect.");
    } finally {
      setBusy(false);
    }
  }

  async function refresh(id: string) {
    setMessage("Refreshing connector tools…");
    const res = await apiFetch("/api/mcp", { method: "POST", body: JSON.stringify({ action: "refresh", id }) });
    const body = await res.json().catch(() => ({})) as { error?: string; tools?: Tool[]; serverInfo?: Connector["serverInfo"] };
    if (!res.ok) {
      setMessage(body.error ?? "Refresh failed.");
      return;
    }
    setItems((current) =>
      current.map((item) =>
        item.id === id
          ? { ...item, status: "connected", tools: body.tools ?? [], serverInfo: body.serverInfo }
          : item,
      ),
    );
    setMessage("Connector refreshed.");
  }

  async function remove(id: string) {
    if (!window.confirm("Remove this MCP connector from MIRADGE?")) return;
    const res = await apiFetch("/api/mcp?id=" + encodeURIComponent(id), { method: "DELETE" });
    if (!res.ok) {
      setMessage("Could not remove connector.");
      return;
    }
    setItems((current) => current.filter((item) => item.id !== id));
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-4">
          <Link to="/" className="flex items-center gap-3">
            <BrandMark size={34} tile />
            <span className="text-sm font-bold tracking-[0.25em]">MIRADGE</span>
          </Link>
          <Link to="/" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" />
            Chat
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 py-10">
        <div className="max-w-3xl">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-primary">
            <Cable className="h-4 w-4" />
            MIRADGE Connectors
          </div>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight">Bring your tools into MIRADGE.</h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            Connect a remote MCP server, discover its tools, and keep the credentials encrypted on the MIRADGE server.
            Remote MCP servers use Streamable HTTP first, with legacy SSE fallback.
          </p>
        </div>

        <section className="mt-8 rounded-2xl border border-border bg-card p-5">
          <div className="grid gap-3 md:grid-cols-2">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Connector name · e.g. Higgsfield" className="rounded-xl border border-border bg-background px-3 py-3 text-sm outline-none" />
            <input value={endpointUrl} onChange={(e) => setEndpointUrl(e.target.value)} placeholder="https://your-server.example/mcp" className="rounded-xl border border-border bg-background px-3 py-3 text-sm outline-none" />
            <select value={authType} onChange={(e) => setAuthType(e.target.value as "none" | "bearer")} className="rounded-xl border border-border bg-background px-3 py-3 text-sm outline-none">
              <option value="none">No authentication</option>
              <option value="bearer">Bearer / API token</option>
            </select>
            {authType === "bearer" && (
              <input value={token} onChange={(e) => setToken(e.target.value)} type="password" autoComplete="off" placeholder="Bearer token (stored encrypted)" className="rounded-xl border border-border bg-background px-3 py-3 text-sm outline-none" />
            )}
          </div>
          <div className="mt-4 flex items-center gap-3">
            <button type="button" onClick={() => void connect()} disabled={busy || !name.trim() || !endpointUrl.trim()} className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-40">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Cable className="h-4 w-4" />}
              Connect MCP
            </button>
            <span className="text-xs text-muted-foreground">{message}</span>
          </div>
        </section>

        <section className="mt-6 space-y-3">
          {items.map((connector) => (
            <article key={connector.id} className="rounded-2xl border border-border bg-card/60 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    {connector.status === "connected" ? <CheckCircle2 className="h-4 w-4 text-primary" /> : <Cable className="h-4 w-4 text-destructive" />}
                    {connector.name}
                  </div>
                  <div className="mt-1 break-all text-xs text-muted-foreground">{connector.endpointUrl}</div>
                  {connector.serverInfo?.name && (
                    <div className="mt-1 text-[11px] text-muted-foreground">
                      Server: {connector.serverInfo.name}{connector.serverInfo.version ? " · " + connector.serverInfo.version : ""}
                    </div>
                  )}
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => void refresh(connector.id)} className="rounded-lg border border-border p-2 text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Refresh connector">
                    <RefreshCw className="h-4 w-4" />
                  </button>
                  <button type="button" onClick={() => void remove(connector.id)} className="rounded-lg border border-border p-2 text-muted-foreground hover:bg-secondary hover:text-destructive" aria-label="Remove connector">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {connector.lastError && <div className="mt-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">{connector.lastError}</div>}

              <div className="mt-4 flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                <Wrench className="h-3.5 w-3.5" />
                {connector.tools?.length ?? 0} discovered tools
              </div>
              {connector.tools?.length > 0 && (
                <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {connector.tools.slice(0, 30).map((tool) => (
                    <div key={tool.name} className="rounded-xl border border-border/70 bg-background/50 p-3">
                      <div className="text-xs font-semibold text-foreground">{tool.title || tool.name}</div>
                      {tool.description && <div className="mt-1 line-clamp-3 text-[11px] leading-5 text-muted-foreground">{tool.description}</div>}
                    </div>
                  ))}
                </div>
              )}
            </article>
          ))}

          {items.length === 0 && (
            <div className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              No MCP connectors yet.
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
