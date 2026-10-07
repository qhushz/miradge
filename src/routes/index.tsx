import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { createThread, listThreads } from "@/lib/miradge/db";
import { BrandMark } from "@/components/miradge/BrandMark";

export const Route = createFileRoute("/")({
  ssr: false,
  head: () => ({ links: [{ rel: "icon", href: "/miradge.svg", type: "image/svg+xml" }], meta: [
    { title: "MIRADGE — Chat" },
    { name: "description", content: "Talk to MIRADGE, create images and explore ideas in one place." },
    { property: "og:title", content: "MIRADGE — Chat" },
    { property: "og:description", content: "Talk to MIRADGE, create images and explore ideas in one place." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: Landing,
});

function Landing() {
  const navigate = useNavigate();

  useEffect(() => {
    (async () => {
      const { data } = await supabase.auth.getUser();
      if (data.user) {
        try {
          const pendingDob = localStorage.getItem("miradge-pending-dob");
          if (pendingDob) {
            const dob = new Date(pendingDob + "T00:00:00");
            const today = new Date();
            let age = today.getFullYear() - dob.getFullYear();
            const month = today.getMonth() - dob.getMonth();
            if (month < 0 || (month === 0 && today.getDate() < dob.getDate())) age -= 1;
            if (age < 18) {
              await supabase.auth.signOut();
              localStorage.removeItem("miradge-pending-dob");
              navigate({ to: "/auth", replace: true });
              return;
            }
            await supabase.from("profiles").upsert(
              {
                id: data.user.id,
                email: data.user.email ?? null,
                date_of_birth: pendingDob,
                updated_at: new Date().toISOString(),
              },
              { onConflict: "id" },
            );
            localStorage.removeItem("miradge-pending-dob");
          }

          const threads = await listThreads();
          const target = threads[0] ?? (await createThread("New Chat"));
          navigate({ to: "/$threadId", params: { threadId: target.id }, replace: true });
          return;
        } catch (err) {
          console.error(err);
        }
      }
      // Anonymous: ephemeral thread id
      const anonId = "anon-" + crypto.randomUUID();
      navigate({ to: "/$threadId", params: { threadId: anonId }, replace: true });
    })();
  }, [navigate]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <div className="text-center">
        <BrandMark size={96} motion="intro" tile className="mx-auto" />
        <div className="mt-4 text-lg font-semibold text-foreground">MIRADGE</div>
        <div className="mt-2 text-sm text-muted-foreground">Opening your conversation…</div>
      </div>
    </div>
  );
}
