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
  server: {
    handlers: {
      GET: async ({ request }) => {
        const u = await user(request);
        if (!u) return Response.json({ error: "Unauthorized" }, { status: 401 });

        const { data, error } = await supabaseAdmin
          .from("subscriptions")
          .select("status,plan,current_period_end,updated_at")
          .eq("user_id", u.id)
          .maybeSingle();

        if (error) return Response.json({ error: "Billing status unavailable." }, { status: 503 });

        // A paid pass is valid only while its explicit end timestamp is in
        // the future. Missing end dates must never grant perpetual access.
        const endMs = data?.current_period_end ? Date.parse(data.current_period_end) : Number.NaN;
        const unexpired = Number.isFinite(endMs) && endMs > Date.now();
        const statusActive = data?.status === "active" || data?.status === "trialing";
        const active = statusActive && unexpired;
        const rawPlan = active ? String(data?.plan || "free").toLowerCase() : "free";
        const plan =
          rawPlan === "max" ? "max" :
          rawPlan === "pro" ? "pro" :
          rawPlan === "weekly" ? "weekly" :
          rawPlan === "daily" ? "daily" : "free";

        const subscription = data
          ? {
              ...data,
              status: statusActive && !unexpired ? "expired" : data.status,
            }
          : null;

        return Response.json(
          { plan, subscription },
          { headers: { "Cache-Control": "no-store" } },
        );
      },
    },
  },
});
