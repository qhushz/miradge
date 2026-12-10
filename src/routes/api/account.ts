import { createFileRoute } from "@tanstack/react-router";

function bearer(request: Request): string | null {
  const value = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(value.trim());
  return match?.[1] ?? null;
}

async function currentUser(request: Request) {
  const token = bearer(request);
  if (!token) return null;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) return null;
  return { admin: supabaseAdmin, user: data.user };
}

export const Route = createFileRoute("/api/account")({
  server: {
    handlers: {
      PATCH: async ({ request }) => {
        const session = await currentUser(request);
        if (!session) return Response.json({ error: "Sign in required." }, { status: 401 });
        let body: Record<string, unknown>;
        try { body = await request.json() as Record<string, unknown>; }
        catch { return Response.json({ error: "Invalid request body." }, { status: 400 }); }
        const displayName = typeof body.display_name === "string" ? body.display_name.trim() : "";
        const username = typeof body.username === "string" ? body.username.trim().replace(/^@/, "") : "";
        const preferences = typeof body.content_preferences === "string" ? body.content_preferences.trim() : "";
        const avatar = typeof body.avatar_url === "string" ? body.avatar_url.trim() : "";
        if (displayName.length > 60) return Response.json({ error: "Display name must be 60 characters or fewer." }, { status: 400 });
        if (username && !/^[a-zA-Z0-9_]{3,24}$/.test(username)) return Response.json({ error: "Username must be 3–24 characters using letters, numbers, or underscores." }, { status: 400 });
        if (preferences.length > 1200) return Response.json({ error: "Personalization preferences must be 1,200 characters or fewer." }, { status: 400 });
        if (avatar) {
          try { if (new URL(avatar).protocol !== "https:") throw new Error(); }
          catch { return Response.json({ error: "Profile photo URL must be valid HTTPS." }, { status: 400 }); }
        }
        const { data, error } = await session.admin.auth.admin.updateUserById(session.user.id, {
          user_metadata: { display_name: displayName || null, full_name: displayName || null, username: username || null, avatar_url: avatar || null, content_preferences: preferences || null },
        });
        if (error || !data.user) {
          console.error("Profile metadata update failed", { userId: session.user.id, error });
          return Response.json({ error: "Could not save profile. Please try again." }, { status: 502 });
        }
        return Response.json({ ok: true, user: { id: data.user.id, user_metadata: data.user.user_metadata } }, { headers: { "Cache-Control": "private, no-store" } });
      },

      GET: async ({ request }) => {
        const session = await currentUser(request);
        if (!session) return Response.json({ error: "Sign in required." }, { status: 401 });
        const { admin, user } = session;
        const [profile, threads, messages, subscription, usage, credits] = await Promise.all([
          admin.from("profiles").select("id, email, terms_accepted_at, created_at, updated_at").eq("id", user.id).maybeSingle(),
          admin.from("threads").select("id, title, created_at, updated_at").eq("user_id", user.id).order("created_at"),
          admin.from("messages").select("id, thread_id, role, content, created_at").eq("user_id", user.id).order("created_at"),
          admin.from("subscriptions").select("user_id, status, plan, current_period_end, updated_at").eq("user_id", user.id).maybeSingle(),
          admin.from("usage_counters").select("subject, minute_start, minute_count, window_count, locked_until, updated_at").eq("subject", `user:${user.id}`).maybeSingle(),
          (admin as any).rpc("miradge_peek_credits", { _subject: `user:${user.id}`, _user_id: user.id }),
        ]);
        if ([profile, threads, messages, subscription, usage].some((result) => result.error)) {
          console.error("Account export query failed", { userId: user.id, errors: [profile.error, threads.error, messages.error, subscription.error, usage.error] });
          return Response.json({ error: "This feature is temporarily unavailable. Please try again shortly." }, { status: 503 });
        }
        const payload = {
          exported_at: new Date().toISOString(),
          account: { id: user.id, email: user.email ?? null, created_at: user.created_at },
          profile: profile.data,
          conversations: threads.data ?? [],
          messages: messages.data ?? [],
          subscription: subscription.data,
          usage: usage.data,
          credits: credits.error ? null : credits.data,
        };
        return new Response(JSON.stringify(payload, null, 2), {
          headers: {
            "Content-Type": "application/json",
            "Content-Disposition": `attachment; filename="miradge-data-${user.id}.json"`,
            "Cache-Control": "private, no-store",
          },
        });
      },
      DELETE: async ({ request }) => {
        const session = await currentUser(request);
        if (!session) return Response.json({ error: "Sign in required." }, { status: 401 });
        let confirmed = false;
        try {
          const body = (await request.json()) as { confirmation?: unknown };
          confirmed = body.confirmation === "DELETE";
        } catch {
          confirmed = false;
        }
        if (!confirmed) return Response.json({ error: "Confirmation required." }, { status: 400 });

        const { admin, user } = session;
        const db = admin as any;
        try {
          const results = await Promise.all([
            admin.from("messages").delete().eq("user_id", user.id),
            admin.from("threads").delete().eq("user_id", user.id),
            admin.from("profiles").delete().eq("id", user.id),
            admin.from("subscriptions").delete().eq("user_id", user.id),
            admin.from("usage_counters").delete().eq("subject", `user:${user.id}`),
            db.from("miradge_credit_usage").delete().eq("subject", `user:${user.id}`),
            admin.from("google_connections").delete().eq("user_id", user.id),
            admin.from("scheduled_agents").delete().eq("user_id", user.id),
            admin.from("memories").delete().eq("user_id", user.id),
            admin.from("artifacts").delete().eq("user_id", user.id),
            admin.from("project_files").delete().eq("user_id", user.id),
            admin.from("activity_log").delete().eq("user_id", user.id),
            admin.from("agent_tasks").delete().eq("user_id", user.id),
            db.from("agent_devices").delete().eq("user_id", user.id),
            db.from("projects").delete().eq("user_id", user.id),
          ]);
          const failed = results.find((result) => result.error);
          if (failed?.error) throw failed.error;

          const { error } = await admin.auth.admin.deleteUser(user.id);
          if (error) throw error;
          return Response.json({ ok: true });
        } catch (error) {
          console.error("Account deletion failed", { userId: user.id, error });
          return Response.json({ error: "This feature is temporarily unavailable. Please try again shortly." }, { status: 503 });
        }
      },
    },
  },
});