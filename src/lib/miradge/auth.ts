import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

export type MiradgeAiMode = "normal" | "byo";

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  // null means the mode has not been verified. Callers fail closed and avoid
  // cloud conversation persistence until the account mode is known.
  const [aiMode, setAiMode] = useState<MiradgeAiMode | null>(null);

  useEffect(() => {
    let mounted = true;

    async function syncUser(nextUser: User | null) {
      if (!mounted) return;
      setUser(nextUser);
      setAiMode(null);
      if (!nextUser) return;

      try {
        const { data, error } = await supabase
          .from("profiles")
          .select("ai_mode")
          .eq("id", nextUser.id)
          .maybeSingle();
        if (!mounted) return;
        if (error || !data) {
          console.error("[MIRADGE auth] Could not verify AI mode.", { code: error?.code ?? "profile-missing" });
          return;
        }
        setAiMode(data.ai_mode === "byo" ? "byo" : "normal");
      } catch (error) {
        console.error("[MIRADGE auth] Could not verify AI mode.", error);
      }
    }

    supabase.auth.getUser()
      .then(({ data }) => syncUser(data.user ?? null))
      .catch((error) => {
        console.error("[MIRADGE auth] Could not restore session", error);
        if (mounted) {
          setUser(null);
          setAiMode(null);
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      // A routine access-token refresh must not briefly clear the verified mode:
      // doing so would reset an in-progress ephemeral BYO conversation.
      if (event === "SIGNED_OUT") {
        setUser(null);
        setAiMode(null);
      } else if (event === "SIGNED_IN" || event === "USER_UPDATED") {
        // Supabase auth callbacks run under an internal lock. Defer profile
        // retrieval until after the callback returns to avoid re-entrant calls.
        window.setTimeout(() => { void syncUser(session?.user ?? null); }, 0);
      }
    });
    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  return { user, loading, aiMode };
}
