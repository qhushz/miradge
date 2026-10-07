import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";

function bearer(request: Request) {
  const h = request.headers.get("authorization") || "";
  return /^Bearer\s+(.+)$/i.exec(h.trim())?.[1] || null;
}
async function user(request: Request) {
  const token = bearer(request);
  if (!token) return null;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  const client = createClient<Database>(url, key, {
    global: { headers: { Authorization: "Bearer " + token } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    const { data } = await client.auth.getUser();
    return data.user || null;
  } catch {
    return null;
  }
}
export const Route = createFileRoute("/api/billing")({
  server: { handlers: {
    GET: async ({ request }) => {
      const u = await user(request);
      if (!u) return Response.json({ error: "Unauthorized" }, { status: 401 });
      const { data, error } = await supabaseAdmin
        .from("subscriptions")
        .select("status,plan,current_period_end,updated_at")
        .eq("user_id", u.id)
        .maybeSingle();
      if (error) return Response.json({ error: "Billing status unavailable." }, { status: 503 });
      const active = data?.status === "active" || data?.status === "trialing";
      const rawPlan = active ? String(data?.plan || "free").toLowerCase() : "free";
      const plan = rawPlan === "max" ? "max" : rawPlan === "pro" ? "pro" : rawPlan === "weekly" ? "weekly" : rawPlan === "daily" ? "daily" : "free";
      return Response.json(
        { plan, subscription: data || null },
        { headers: { "Cache-Control": "no-store" } },
      );
    },
  }},
});
