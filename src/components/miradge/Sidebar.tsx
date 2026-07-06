import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { createThread, deleteThread, listThreads, type Thread } from "@/lib/miradge/db";
import { Plus, MessageSquare, Trash2, Flame, PanelLeftClose, PanelLeftOpen } from "lucide-react";

export function Sidebar({
  activeId,
  refreshKey,
}: {
  activeId: string;
  refreshKey: number;
}) {
  const navigate = useNavigate();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    listThreads().then(setThreads).catch(console.error);
  }, [refreshKey, activeId]);

  async function onNew() {
    const t = await createThread("New Chat");
    setThreads((prev) => [t, ...prev]);
    navigate({ to: "/$threadId", params: { threadId: t.id } });
  }

  async function onDelete(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    e.preventDefault();
    await deleteThread(id);
    const remaining = threads.filter((t) => t.id !== id);
    setThreads(remaining);
    if (id === activeId) {
      const next = remaining[0] ?? (await createThread("New Chat"));
      navigate({ to: "/$threadId", params: { threadId: next.id } });
    }
  }

  return (
    <aside
      className={`flex h-screen flex-col border-r border-border bg-[oklch(0.20_0.035_260)] transition-all duration-300 ${
        open ? "w-72" : "w-16"
      }`}
    >
      <div className="flex items-center justify-between px-4 py-4">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/15">
            <Flame className="h-4 w-4 text-primary" />
          </div>
          {open && (
            <div className="text-sm font-bold tracking-widest text-foreground">MIRADGE</div>
          )}
        </div>
        <button
          onClick={() => setOpen((v) => !v)}
          className="rounded-lg p-1.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
          aria-label="Toggle sidebar"
        >
          {open ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
        </button>
      </div>

      <div className="px-3">
        <button
          onClick={onNew}
          className="flex w-full items-center gap-2 rounded-full border border-border bg-secondary/60 px-4 py-2.5 text-sm font-medium text-foreground transition hover:border-primary/60 hover:bg-secondary"
        >
          <Plus className="h-4 w-4" />
          {open && <span>New conversation</span>}
        </button>
      </div>

      {open && (
        <div className="mt-6 flex-1 overflow-y-auto px-2 miradge-scroll">
          <div className="px-3 pb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            History
          </div>
          <div className="space-y-1">
            {threads.map((t) => {
              const active = t.id === activeId;
              return (
                <div
                  key={t.id}
                  className={`group flex items-center gap-2 rounded-xl px-3 py-2 text-sm transition ${
                    active
                      ? "bg-primary/15 text-foreground"
                      : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                  }`}
                >
                  <Link
                    to="/$threadId"
                    params={{ threadId: t.id }}
                    className="flex min-w-0 flex-1 items-center gap-2"
                  >
                    <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-60" />
                    <span className="truncate">{t.title || "New Chat"}</span>
                  </Link>
                  <button
                    onClick={(e) => onDelete(t.id, e)}
                    className="opacity-0 transition group-hover:opacity-100"
                    aria-label="Delete"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                  </button>
                </div>
              );
            })}
            {threads.length === 0 && (
              <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                No conversations yet
              </div>
            )}
          </div>
        </div>
      )}

      {open && (
        <div className="border-t border-border px-4 py-3 text-[10px] uppercase tracking-widest text-muted-foreground">
          Zero apology · Zero mercy
        </div>
      )}
    </aside>
  );
}
