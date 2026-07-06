import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Sidebar } from "@/components/miradge/Sidebar";
import { Chat } from "@/components/miradge/Chat";
import { useAuth } from "@/lib/miradge/auth";

export const Route = createFileRoute("/$threadId")({
  ssr: false,
  component: ThreadPage,
});

function ThreadPage() {
  const { threadId } = Route.useParams();
  const { user } = useAuth();
  const [refreshKey, setRefreshKey] = useState(0);
  const persistent = !!user && !threadId.startsWith("anon-");

  return (
    <div className="relative flex h-screen w-full bg-background text-foreground">
      <Sidebar activeId={threadId} refreshKey={refreshKey} />
      <main className="relative flex-1 overflow-hidden">
        <Chat
          key={threadId}
          threadId={threadId}
          persistent={persistent}
          onThreadUpdated={() => setRefreshKey((n) => n + 1)}
        />
      </main>
    </div>
  );
}
