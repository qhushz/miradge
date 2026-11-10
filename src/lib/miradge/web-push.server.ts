import webpush from "web-push";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { isAllowedPushEndpoint } from "@/lib/miradge/push-endpoint.server.mjs";

export type MiradgePushPayload = {
  id?: string;
  title: string;
  body: string;
  kind: string;
  href?: string | null;
};

type VapidConfig = {
  publicKey?: string;
  privateKey?: string;
  subject?: string;
};

type SavedSubscription = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  expiration_time: number | null;
};

function statusCodeOf(error: unknown): number | null {
  if (typeof error !== "object" || error === null || !("statusCode" in error)) return null;
  const value = (error as { statusCode?: unknown }).statusCode;
  return typeof value === "number" ? value : null;
}

/** Sends OS-level Web Push to every saved device; never blocks task completion on push failures. */
export async function sendPushToUser(
  userId: string,
  payload: MiradgePushPayload,
): Promise<{ sent: number; stale: number; failed: number }> {
  const { data: rawConfig, error: configError } = await (supabaseAdmin as any)
    .rpc("miradge_webpush_vapid_config");
  if (configError) throw new Error("Could not load MIRADGE Web Push configuration: " + configError.message);

  const config = rawConfig as VapidConfig | null;
  if (!config?.publicKey || !config.privateKey || !config.subject) {
    throw new Error("MIRADGE Web Push keys are not configured.");
  }

  webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);

  const { data, error } = await (supabaseAdmin as any)
    .from("user_push_subscriptions")
    .select("id,endpoint,p256dh,auth,expiration_time")
    .eq("user_id", userId);
  if (error) throw new Error("Could not load saved push subscriptions: " + error.message);

  const subscriptions = (data ?? []) as SavedSubscription[];
  let sent = 0;
  let stale = 0;
  let failed = 0;

  await Promise.all(subscriptions.map(async (subscription) => {
    // Stored subscriptions may predate endpoint validation. Re-check at send time
    // so legacy or tampered rows cannot trigger server-side requests to arbitrary hosts.
    if (!isAllowedPushEndpoint(subscription.endpoint)) {
      failed += 1;
      console.warn("[MIRADGE push] Skipped an endpoint outside the trusted push-service allowlist.", {
        subscriptionId: subscription.id,
      });
      return;
    }
    try {
      await webpush.sendNotification({
        endpoint: subscription.endpoint,
        expirationTime: subscription.expiration_time,
        keys: {
          p256dh: subscription.p256dh,
          auth: subscription.auth,
        },
      }, JSON.stringify({
        id: payload.id ?? "miradge-" + Date.now(),
        title: payload.title,
        body: payload.body,
        kind: payload.kind,
        href: payload.href ?? "/",
      }), { TTL: 60 * 60 });
      sent += 1;
    } catch (error) {
      const status = statusCodeOf(error);
      if (status === 404 || status === 410) {
        const { error: deleteError } = await (supabaseAdmin as any)
          .from("user_push_subscriptions")
          .delete()
          .eq("id", subscription.id)
          .eq("user_id", userId);
        if (deleteError) console.error("[MIRADGE push] Could not remove expired subscription.", deleteError.message);
        stale += 1;
      } else {
        failed += 1;
        console.error("[MIRADGE push delivery]", {
          userId,
          subscriptionId: subscription.id,
          status,
          message: error instanceof Error ? error.message : "Unknown push delivery error",
        });
      }
    }
  }));

  return { sent, stale, failed };
}
