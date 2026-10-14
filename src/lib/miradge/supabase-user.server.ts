import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

// Keep every user-scoped server request pinned to MIRADGE's active Supabase
// project. Legacy unsuffixed environment variables may still point to the
// retired Lovable project, while the publishable key is safe to expose in code.
const SUPABASE_URL = "https://nuqiqssnkbyfaefpbufg.supabase.co";
const PUBLIC_KEY_FALLBACK = "sb_publishable_S8_iRA-MHA2wv3F0esTSaQ_9emdSkwW";

function publishableKey(): string {
  return (
    process.env.SUPABASE_PUBLISHABLE_KEY_2 ||
    process.env.SUPABASE_ANON_KEY_2 ||
    PUBLIC_KEY_FALLBACK
  );
}

export function createUserSupabaseClient(accessToken: string) {
  const token = accessToken.trim();
  if (!token) throw new Error("A user access token is required.");

  return createClient<Database>(SUPABASE_URL, publishableKey(), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
