import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { isAllowedPushEndpoint } from "@/lib/miradge/push-endpoint.server.mjs";

type NotificationActionBody = {
  action?: unknown;
  id?: unknown;
  endpoint?: unknown;
  subscription?: unknown;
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

        let pushPublicKey: string | null = null;
        if (url.searchParams.get("includePushKey") === "1") {
          const { data: vapidConfig, error: vapidError } = await (supabaseAdmin as any)
            .rpc("miradge_webpush_vapid_config");
          if (!vapidError && typeof vapidConfig?.publicKey === "string") {
            pushPublicKey = vapidConfig.publicKey;
          }
        }

        return Response.json({
          notifications: notificationsResult.data ?? [],
          unreadCount: unreadResult.count ?? 0,
          ...(url.searchParams.get("includePushKey") === "1"
            ? { pushPublicKey, pushSupported: Boolean(pushPublicKey) }
            : {}),
        });
      },

      POST: async ({ request }) => {
        const userId = await authenticatedUserId(request);
        if (!userId) {
          return Response.json({ error: "Sign in to enable push notifications." }, { status: 401 });
        }

        let body: NotificationActionBody;
        try {
          body = await request.json() as NotificationActionBody;
        } catch {
          return Response.json({ error: "A valid JSON body is required." }, { status: 400 });
        }

        const action = limitedText(body.action, 40);
        const endpoint = limitedText(body.endpoint, 4096);

        if (action === "subscribe_push") {
          const subscription = body.subscription as {
            endpoint?: unknown;
            expirationTime?: unknown;
            keys?: { p256dh?: unknown; auth?: unknown };
          } | null;
          if (!subscription || typeof subscription !== "object") {
            return Response.json({ error: "A valid browser push subscription is required." }, { status: 400 });
          }

          const subscriptionEndpoint = limitedText(subscription.endpoint, 4096);
          const p256dh = limitedText(subscription.keys?.p256dh, 256);
          const auth = limitedText(subscription.keys?.auth, 256);
          let parsedEndpoint: URL;
          try {
            parsedEndpoint = new URL(subscriptionEndpoint);
          } catch {
            return Response.json({ error: "The push endpoint is invalid." }, { status: 400 });
          }
          if (!isAllowedPushEndpoint(subscriptionEndpoint) || parsedEndpoint.protocol !== "https:" || !p256dh || !auth) {
            return Response.json({ error: "The browser returned an incomplete push subscription." }, { status: 400 });
          }

          const { error } = await (supabaseAdmin as any).from("user_push_subscriptions").upsert({
            user_id: userId,
            endpoint: subscriptionEndpoint,
            p256dh,
            auth,
            expiration_time: typeof subscription.expirationTime === "number" ? Math.trunc(subscription.expirationTime) : null,
            user_agent: (request.headers.get("user-agent") ?? "").slice(0, 500) || null,
            updated_at: new Date().toISOString(),
          }, { onConflict: "endpoint" });

          if (error) {
            console.error("[MIRADGE push] Could not save subscription.", error.message);
            return Response.json({ error: "Could not save this device's push subscription." }, { status: 500 });
          }
          return Response.json({ ok: true, subscribed: true });
        }

        if (action === "unsubscribe_push") {
          if (!endpoint) return Response.json({ error: "Push endpoint is required." }, { status: 400 });
          const { error } = await (supabaseAdmin as any).from("user_push_subscriptions")
            .delete()
            .eq("user_id", userId)
            .eq("endpoint", endpoint);
          if (error) return Response.json({ error: "Could not remove this device's push subscription." }, { status: 500 });
          return Response.json({ ok: true, subscribed: false });
        }

        return Response.json({ error: "Unknown notification action." }, { status: 400 });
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
