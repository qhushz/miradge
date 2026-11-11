import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Sidebar } from "@/components/miradge/Sidebar";
import { Chat } from "@/components/miradge/Chat";
import { ChatBackground } from "@/components/miradge/ChatBackground";
import { useAuth } from "@/lib/miradge/auth";
import { useIsMobile } from "@/hooks/use-mobile";

export const Route = createFileRoute("/$threadId")({
  ssr: false,
  head: () => ({ meta: [
    { title: "Conversation — MIRADGE" },
    { name: "description", content: "Your MIRADGE conversation." },
    { property: "og:title", content: "Conversation — MIRADGE" },
    { property: "og:description", content: "Your MIRADGE conversation." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: ThreadPage,
});

function ThreadPage() {
  const { threadId } = Route.useParams();
  const { user, loading, aiMode } = useAuth();
  const isMobile = useIsMobile();
  const [refreshKey, setRefreshKey] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // Normal and BYO are provider-routing choices for the same conversation.
  // Keep authenticated threads persistent across mode switches.
  const persistent = !!user && !loading && !threadId.startsWith("anon-") && !threadId.startsWith("temp-");

  useEffect(() => {
    setSidebarOpen(!isMobile);
  }, [isMobile]);

  // Close on route change (mobile)
  useEffect(() => {
    if (isMobile) setSidebarOpen(false);
  }, [threadId, isMobile]);

  return (
    <div className="relative flex h-screen w-full overflow-hidden bg-background text-foreground">
      <Sidebar
        activeId={threadId}
        refreshKey={refreshKey}
        open={sidebarOpen}
        onOpenChange={setSidebarOpen}
        isMobile={isMobile}
      />
      <main className="relative isolate flex-1 overflow-hidden">
        <ChatBackground />
        <div className="relative z-10 h-full">
          <Chat
            key={threadId}
            threadId={threadId}
            persistent={persistent}
            onThreadUpdated={() => setRefreshKey((n) => n + 1)}
            onOpenSidebar={sidebarOpen ? undefined : () => setSidebarOpen(true)}
          />
        </div>
      </main>
    </div>
  );
}
