import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { createUserSupabaseClient } from "@/lib/miradge/supabase-user.server";

function bearer(request: Request) {
  const h = request.headers.get("authorization") || "";
  return /^Bearer\s+(.+)$/i.exec(h.trim())?.[1] || null;
}
async function user(request: Request) {
  const token = bearer(request);
  if (!token) return null;
  try {
    // Use the same project-pinned client as the rest of MIRADGE. The legacy
    // unsuffixed variables can point at the retired Lovable Supabase project.
    const client = createUserSupabaseClient(token);
    const { data, error } = await client.auth.getUser();
    return error ? null : data.user ?? null;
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
