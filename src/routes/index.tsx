import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { createThread, listThreads } from "@/lib/miradge/db";

export const Route = createFileRoute("/")({
  ssr: false,
  component: Landing,
});

function Landing() {
  const navigate = useNavigate();

  useEffect(() => {
    (async () => {
      try {
        const threads = await listThreads();
        const target = threads[0] ?? (await createThread("New Chat"));
        navigate({ to: "/$threadId", params: { threadId: target.id }, replace: true });
      } catch (err) {
        console.error(err);
      }
    })();
  }, [navigate]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <div className="text-center">
        <div className="text-4xl font-bold tracking-tight text-foreground">MIRADGE</div>
        <div className="mt-2 text-sm text-muted-foreground">Igniting the fire…</div>
      </div>
    </div>
  );
}
