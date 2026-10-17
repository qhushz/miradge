import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

type NotificationActionBody = {
  action?: unknown;
  id?: unknown;
};

async function authenticatedUserId(request: Request): Promise<string | null> {
  const authorization = request.headers.get("authorization") ?? "";
  const token = /^Bearer\s+(.+)$/i.exec(authorization.trim())?.[1];
  if (!token) return null;

  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    return error ? null : data.user?.id ?? null;
  } catch {
    return null;
  }
}

function limitedText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export const Route = createFileRoute("/api/notifications")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const userId = await authenticatedUserId(request);
        if (!userId) {
          return Response.json({ error: "Sign in to view notifications." }, { status: 401 });
        }

        const url = new URL(request.url);
        const rawLimit = Number(url.searchParams.get("limit") ?? "30");
        const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.floor(rawLimit))) : 30;

        const [notificationsResult, unreadResult] = await Promise.all([
          supabaseAdmin
            .from("user_notifications")
            .select("id,schedule_id,title,body,kind,href,read_at,created_at")
            .eq("user_id", userId)
            .order("created_at", { ascending: false })
            .limit(limit),
          supabaseAdmin
            .from("user_notifications")
            .select("id", { count: "exact", head: true })
            .eq("user_id", userId)
            .is("read_at", null),
        ]);

        if (notificationsResult.error || unreadResult.error) {
          console.error("[MIRADGE notifications] Could not load user's notifications.", {
            notifications: notificationsResult.error?.message,
            unread: unreadResult.error?.message,
          });
          return Response.json({ error: "Could not load notifications." }, { status: 500 });
        }

        return Response.json({
          notifications: notificationsResult.data ?? [],
          unreadCount: unreadResult.count ?? 0,
        });
      },

      PATCH: async ({ request }) => {
        const userId = await authenticatedUserId(request);
        if (!userId) {
          return Response.json({ error: "Sign in to update notifications." }, { status: 401 });
        }

        let body: NotificationActionBody;
        try {
          body = await request.json() as NotificationActionBody;
        } catch {
          return Response.json({ error: "A valid JSON body is required." }, { status: 400 });
        }

        const action = limitedText(body.action, 40);
        if (action === "mark_all_read") {
          const { data, error } = await supabaseAdmin
            .from("user_notifications")
            .update({ read_at: new Date().toISOString() })
            .eq("user_id", userId)
            .is("read_at", null)
            .select("id");

          if (error) return Response.json({ error: "Could not mark notifications as read." }, { status: 500 });
          return Response.json({ ok: true, markedRead: data?.length ?? 0 });
        }

        if (action === "mark_read") {
          const id = limitedText(body.id, 80);
          if (!id) return Response.json({ error: "Notification ID is required." }, { status: 400 });

          const { data, error } = await supabaseAdmin
            .from("user_notifications")
            .update({ read_at: new Date().toISOString() })
            .eq("id", id)
            .eq("user_id", userId)
            .is("read_at", null)
            .select("id")
            .maybeSingle();

          if (error) return Response.json({ error: "Could not mark notification as read." }, { status: 500 });
          return Response.json({ ok: true, changed: Boolean(data) });
        }

        return Response.json({ error: "Unknown notification action." }, { status: 400 });
      },

      DELETE: async ({ request }) => {
        const userId = await authenticatedUserId(request);
        if (!userId) {
          return Response.json({ error: "Sign in to dismiss notifications." }, { status: 401 });
        }

        const id = limitedText(new URL(request.url).searchParams.get("id"), 80);
        if (!id) return Response.json({ error: "Notification ID is required." }, { status: 400 });

        const { data, error } = await supabaseAdmin
          .from("user_notifications")
          .delete()
          .eq("id", id)
          .eq("user_id", userId)
          .select("id")
          .maybeSingle();

        if (error) return Response.json({ error: "Could not dismiss notification." }, { status: 500 });
        return Response.json({ ok: true, dismissed: Boolean(data) });
      },
    },
  },
});
