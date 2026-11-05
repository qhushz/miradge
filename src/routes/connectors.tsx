import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Cable,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Trash2,
  Play,
  ShieldCheck,
} from "lucide-react";
import { apiFetch } from "@/lib/miradge/api";
import { BrandMark } from "@/components/miradge/BrandMark";

type Tool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
};

type Connector = {
  id: string;
  name: string;
  endpoint_url: string;
  auth_type: string;
  auth_header_name?: string | null;
  status: string;
  server_info?: { name?: string; version?: string };
  tools?: Tool[];
  chat_read_only_enabled?: boolean;
  last_error?: string | null;
};

type RunState = {
  [key: string]: {
    args: string;
    running: boolean;
    result?: unknown;
    error?: string;
  };
};

export const Route = createFileRoute("/connectors")({
  ssr: false,
  component: Connectors,
});

function Connectors() {
  const [items, setItems] = useState<Connector[]>([]);
  const [name, setName] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [auth, setAuth] = useState<"none" | "bearer" | "header">("none");
  const [headerName, setHeaderName] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [runs, setRuns] = useState<RunState>({});
  const [chatAccessBusy, setChatAccessBusy] = useState<string | null>(null);

  async function load() {
    const response = await apiFetch("/api/mcp");
    if (!response.ok) {
      setStatus("Sign in to manage MCP connectors.");
      return;
    }
    const body = (await response.json()) as { connectors?: Connector[] };
    setItems(body.connectors ?? []);
  }

  useEffect(() => {
    void load();
  }, []);

  async function connect() {
    if (!name.trim() || !endpoint.trim() || busy) return;
    setBusy(true);
    setStatus("Connecting, validating transport, and discovering tools…");

    try {
      const response = await apiFetch("/api/mcp", {
        method: "POST",
        body: JSON.stringify({
          action: "connect",
          name: name.trim(),
          endpointUrl: endpoint.trim(),
          authType: auth,
          headerName: auth === "header" ? headerName : "",
          token: auth === "none" ? "" : secret,
        }),
      });
      const body = await response.json().catch(() => ({})) as {
        connector?: Connector;
        error?: string;
      };

      if (!response.ok || !body.connector) {
        throw new Error(body.error ?? "Could not connect.");
      }

      setItems((value) => [body.connector!, ...value]);
      setName("");
      setEndpoint("");
      setHeaderName("");
      setSecret("");
      setStatus(
        (body.connector.tools?.length ?? 0) +
          " tools discovered. Credentials stay encrypted on the server.",
      );
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not connect.");
    } finally {
      setBusy(false);
    }
  }

  async function refresh(id: string) {
    setStatus("Refreshing connector tools…");
    const response = await apiFetch("/api/mcp", {
      method: "POST",
      body: JSON.stringify({ action: "refresh", id }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      tools?: Tool[];
      serverInfo?: Connector["server_info"];
      chat_read_only_enabled?: boolean;
      error?: string;
    };

    if (!response.ok) {
      setStatus(body.error ?? "Refresh failed.");
      return;
    }

    setItems((value) =>
      value.map((item) =>
        item.id === id
          ? {
              ...item,
              status: "connected",
              tools: body.tools ?? [],
              server_info: body.serverInfo,
              chat_read_only_enabled: body.chat_read_only_enabled === true,
              last_error: null,
            }
          : item,
      ),
    );
    setStatus("Connector refreshed.");
  }

  async function setChatAccess(connector: Connector, enabled: boolean) {
    if (chatAccessBusy) return;
    setChatAccessBusy(connector.id);
    setStatus(enabled ? "Enabling Chat access for this connector…" : "Disabling Chat access…");
    try {
      const response = await apiFetch("/api/mcp", {
        method: "POST",
        body: JSON.stringify({ action: "set_chat_access", id: connector.id, enabled }),
      });
      const body = await response.json().catch(() => ({})) as {
        chat_read_only_enabled?: boolean;
        error?: string;
      };
      if (!response.ok) throw new Error(body.error ?? "Could not update Chat access.");
      setItems((value) => value.map((item) =>
        item.id === connector.id
          ? { ...item, chat_read_only_enabled: body.chat_read_only_enabled === true }
          : item
      ));
      setStatus(enabled
        ? "Chat access enabled. Chat may call tools that this server currently declares read-only."
        : "Chat access disabled. Tools remain available for manual runs in Connectors.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not update Chat access.");
    } finally {
      setChatAccessBusy(null);
    }
  }

  async function remove(id: string) {
    const response = await apiFetch("/api/mcp?id=" + encodeURIComponent(id), {
      method: "DELETE",
    });
    if (response.ok) {
      setItems((value) => value.filter((item) => item.id !== id));
      setStatus("Connector removed.");
    } else {
      setStatus("Could not remove connector.");
    }
  }

  function toolState(connectorId: string, toolName: string) {
    return runs[connectorId + ":" + toolName] ?? {
      args: "{}",
      running: false,
    };
  }

  async function runTool(connector: Connector, tool: Tool) {
    const key = connector.id + ":" + tool.name;
    const current = toolState(connector.id, tool.name);

    let args: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(current.args || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Arguments must be a JSON object.");
      }
      args = parsed;
    } catch (error) {
      setRuns((value) => ({
        ...value,
        [key]: {
          ...current,
          running: false,
          error: error instanceof Error ? error.message : "Invalid JSON.",
        },
      }));
      return;
    }

    setRuns((value) => ({
      ...value,
      [key]: { ...current, running: true, error: undefined },
    }));

    try {
      const response = await apiFetch("/api/mcp", {
        method: "POST",
        body: JSON.stringify({
          action: "call_tool",
          id: connector.id,
          toolName: tool.name,
          arguments: args,
        }),
      });

      const body = (await response.json().catch(() => ({}))) as {
        result?: unknown;
        error?: string;
      };

      if (!response.ok) throw new Error(body.error ?? "MCP tool execution failed.");

      setRuns((value) => ({
        ...value,
        [key]: {
          ...current,
          running: false,
          result: body.result,
          error: undefined,
        },
      }));
    } catch (error) {
      setRuns((value) => ({
        ...value,
        [key]: {
          ...current,
          running: false,
          error: error instanceof Error ? error.message : "MCP tool execution failed.",
        },
      }));
    }
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4">
          <Link to="/" className="flex items-center gap-3">
            <BrandMark size={34} tile />
            <span className="text-sm font-bold tracking-[0.25em]">MIRADGE</span>
          </Link>
          <Link to="/" className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <ArrowLeft className="h-4 w-4" />
            Chat
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-10">
        <div className="max-w-3xl">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-primary">
            <Cable className="h-4 w-4" />
            MIRADGE Connectors
          </div>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight">
            Bring your tools into MIRADGE.
          </h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            Connect a remote MCP server, discover its tools, and test them from a
            user-controlled workspace. Remote tool output is always treated as untrusted data.
          </p>
        </div>

        <section className="mt-8 rounded-2xl border border-border bg-card p-5">
          <div className="grid gap-3 md:grid-cols-2">
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Connector name · Higgsfield"
              className="rounded-xl border border-border bg-background px-3 py-3 text-sm outline-none"
            />
            <input
              value={endpoint}
              onChange={(event) => setEndpoint(event.target.value)}
              placeholder="https://server.example/mcp"
              className="rounded-xl border border-border bg-background px-3 py-3 text-sm outline-none"
            />
            <select
              value={auth}
              onChange={(event) =>
                setAuth(event.target.value as "none" | "bearer" | "header")
              }
              className="rounded-xl border border-border bg-background px-3 py-3 text-sm outline-none"
            >
              <option value="none">No authentication</option>
              <option value="bearer">Bearer token</option>
              <option value="header">Custom API-key header</option>
            </select>
            {auth === "header" && (
              <input
                value={headerName}
                onChange={(event) => setHeaderName(event.target.value)}
                placeholder="Header name · x-api-key"
                className="rounded-xl border border-border bg-background px-3 py-3 text-sm outline-none"
              />
            )}
            {auth !== "none" && (
              <input
                type="password"
                value={secret}
                onChange={(event) => setSecret(event.target.value)}
                placeholder={auth === "header" ? "API key / token" : "Bearer token"}
                autoComplete="off"
                className="rounded-xl border border-border bg-background px-3 py-3 text-sm outline-none"
              />
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void connect()}
              disabled={busy || !name.trim() || !endpoint.trim()}
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-40"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Cable className="h-4 w-4" />}
              Connect MCP
            </button>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <ShieldCheck className="h-4 w-4" />
              HTTPS-only · encrypted secrets · per-user ownership
            </div>
          </div>
          {status && <div className="mt-3 text-xs text-muted-foreground">{status}</div>}
        </section>

        <section className="mt-6 space-y-4">
          {items.map((connector) => (
            <article
              key={connector.id}
              className="rounded-2xl border border-border bg-card/60 p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    {connector.status === "connected" ? (
                      <CheckCircle2 className="h-4 w-4 text-primary" />
                    ) : (
                      <Cable className="h-4 w-4 text-destructive" />
                    )}
                    {connector.name}
                  </div>
                  <div className="mt-1 break-all text-xs text-muted-foreground">
                    {connector.endpoint_url}
                  </div>
                  {connector.server_info?.name && (
                    <div className="mt-1 text-[11px] text-muted-foreground">
                      {connector.server_info.name}
                      {connector.server_info.version ? " · " + connector.server_info.version : ""}
                    </div>
                  )}
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void refresh(connector.id)}
                    className="rounded-lg border border-border p-2 text-muted-foreground hover:bg-secondary"
                    aria-label="Refresh connector"
                  >
                    <RefreshCw className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void remove(connector.id)}
                    className="rounded-lg border border-border p-2 text-muted-foreground hover:bg-secondary"
                    aria-label="Remove connector"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {connector.last_error && (
                <div className="mt-3 rounded-xl border border-destructive/30 px-3 py-2 text-xs text-destructive">
                  {connector.last_error}
                </div>
              )}

              <div className="mt-4 rounded-xl border border-border bg-background/50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">Allow MIRADGE Chat to use this connector</div>
                    <div className="mt-1 text-[11px] leading-5 text-muted-foreground">
                      Enables automatic calls only for tools the server currently labels read-only. That label is an untrusted hint, not a guarantee. Enable only for a server you trust.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void setChatAccess(connector, connector.chat_read_only_enabled !== true)}
                    disabled={chatAccessBusy !== null || connector.status !== "connected" || !(connector.tools ?? []).some((tool) => tool.annotations?.readOnlyHint === true && (tool.inputSchema as { type?: string } | undefined)?.type === "object")}
                    className="shrink-0 rounded-lg border border-border px-3 py-2 text-xs font-semibold hover:bg-secondary disabled:opacity-40"
                  >
                    {chatAccessBusy === connector.id ? "Updating…" : connector.chat_read_only_enabled ? "Disable Chat access" : "Enable read-only Chat"}
                  </button>
                </div>
                <div className="mt-2 text-[10px] text-muted-foreground">
                  {connector.chat_read_only_enabled
                    ? "Chat access is enabled. Refresh the connector if its tools or schemas change."
                    : "Chat access is off. Manual tool runs below still require your click."}
                </div>
              </div>

              <div className="mt-5 text-xs font-semibold text-muted-foreground">
                {connector.tools?.length ?? 0} discovered tools
              </div>

              <div className="mt-3 grid gap-3 lg:grid-cols-2">
                {(connector.tools ?? []).slice(0, 50).map((tool) => {
                  const state = toolState(connector.id, tool.name);
                  return (
                    <div key={tool.name} className="rounded-xl border border-border/70 bg-background/50 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold">{tool.title || tool.name}</div>
                          <div className="mt-1 break-all text-[10px] text-muted-foreground">
                            {tool.name}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void runTool(connector, tool)}
                          disabled={state.running}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-semibold hover:bg-secondary disabled:opacity-40"
                        >
                          {state.running ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Play className="h-3 w-3" />
                          )}
                          Run
                        </button>
                      </div>

                      {tool.description && (
                        <div className="mt-2 text-[11px] leading-5 text-muted-foreground">
                          {tool.description}
                        </div>
                      )}

                      <textarea
                        value={state.args}
                        onChange={(event) =>
                          setRuns((value) => ({
                            ...value,
                            [connector.id + ":" + tool.name]: {
                              ...state,
                              args: event.target.value,
                              error: undefined,
                            },
                          }))
                        }
                        spellCheck={false}
                        className="mt-3 min-h-20 w-full resize-y rounded-lg border border-border bg-background p-2 font-mono text-[11px] leading-5 outline-none"
                        aria-label={"Arguments for " + tool.name}
                      />

                      {state.error && (
                        <div className="mt-2 rounded-lg border border-destructive/30 px-2 py-2 text-[11px] text-destructive">
                          {state.error}
                        </div>
                      )}

                      {state.result !== undefined && (
                        <pre className="mt-2 max-h-64 overflow-auto rounded-lg border border-border bg-background p-2 text-[10px] leading-4 text-muted-foreground">
                          {JSON.stringify(state.result, null, 2)}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            </article>
          ))}

          {!items.length && (
            <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
              No MCP connectors connected yet.
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
