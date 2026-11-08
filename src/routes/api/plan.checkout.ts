import { randomUUID } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const PLANS = {
  daily: { amount: 1900, description: "MIRADGE Daily Pass — 24 hours" },
  weekly: { amount: 11900, description: "MIRADGE Weekly Pass — 7 days" },
  pro: { amount: 49900, description: "MIRADGE Pro — one month" },
  max: { amount: 79900, description: "MIRADGE Max — one month" },
} as const;

export const Route = createFileRoute("/api/plan/checkout")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authorization = request.headers.get("authorization") ?? "";
        const token = /^Bearer\s+(.+)$/i.exec(authorization.trim())?.[1];
        if (!token) {
          return Response.json({ error: "Sign in before purchasing a MIRADGE plan." }, { status: 401, headers: { "Cache-Control": "no-store" } });
        }

        const { data: authData, error: authError } = await supabaseAdmin.auth.getUser(token);
        if (authError || !authData.user) {
          return Response.json({ error: "Your session is invalid. Sign in again before checkout." }, { status: 401, headers: { "Cache-Control": "no-store" } });
        }

        let body: { plan?: unknown; legalAccepted?: unknown; legalVersion?: unknown };
        try {
          const raw = await request.text();
          if (raw.length > 2_000) return Response.json({ error: "Request is too large." }, { status: 413, headers: { "Cache-Control": "no-store" } });
          body = JSON.parse(raw);
        } catch {
          return Response.json({ error: "A valid checkout request is required." }, { status: 400, headers: { "Cache-Control": "no-store" } });
        }

        if (body.legalAccepted !== true || body.legalVersion !== "2026-11-09") {
          return Response.json({ error: "Accept the current Terms, Privacy Policy and Refund Policy before checkout." }, { status: 428, headers: { "Cache-Control": "no-store" } });
        }

        const { data: legalProfile, error: legalProfileError } = await supabaseAdmin
          .from("profiles")
          .select("terms_accepted_at, legal_documents_version")
          .eq("id", authData.user.id)
          .maybeSingle();
        if (legalProfileError || !legalProfile?.terms_accepted_at || legalProfile.legal_documents_version !== "2026-11-09") {
          return Response.json({ error: "Your current legal acceptance could not be verified. Please accept the policies again before checkout." }, { status: 428, headers: { "Cache-Control": "no-store" } });
        }

        if (typeof body.plan !== "string" || !Object.prototype.hasOwnProperty.call(PLANS, body.plan)) {
          return Response.json({ error: "Choose a valid MIRADGE plan." }, { status: 400, headers: { "Cache-Control": "no-store" } });
        }
        const plan = body.plan as keyof typeof PLANS;
        const config = PLANS[plan];
        const keyId = process.env.RAZORPAY_KEY_ID;
        const keySecret = process.env.RAZORPAY_KEY_SECRET;
        if (!keyId || !keySecret || !process.env.RAZORPAY_WEBHOOK_SECRET) {
          return Response.json({ error: "Secure checkout is not configured. No payment has been started." }, { status: 503, headers: { "Cache-Control": "no-store" } });
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12_000);
        try {
          const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
          const response = await fetch("https://api.razorpay.com/v1/payment_links", {
            method: "POST",
            headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              amount: config.amount,
              currency: "INR",
              accept_partial: false,
              description: config.description,
              reference_id: randomUUID().replace(/-/g, ""),
              customer: authData.user.email ? { email: authData.user.email } : undefined,
              notify: { sms: false, email: false },
              reminder_enable: false,
              expire_by: Math.floor(Date.now() / 1000) + 30 * 60,
              callback_url: "https://miradge.in/pricing?payment=success",
              callback_method: "get",
              notes: { miradge_user_id: authData.user.id, miradge_plan: plan },
            }),
          });
          if (!response.ok) {
            console.error("[MIRADGE plan checkout] Razorpay rejected link creation.", { status: response.status });
            return Response.json({ error: "Razorpay could not create checkout. No payment has been started." }, { status: 502, headers: { "Cache-Control": "no-store" } });
          }

          const link = await response.json() as { id?: string; short_url?: string; amount?: number; currency?: string };
          if (!link.id || !link.short_url || link.amount !== config.amount || link.currency !== "INR" ||
              (!link.short_url.startsWith("https://rzp.io/") && !link.short_url.startsWith("https://checkout.razorpay.com/"))) {
            console.error("[MIRADGE plan checkout] Razorpay returned an unexpected payment-link response.");
            return Response.json({ error: "Checkout could not be verified. No payment has been started." }, { status: 502, headers: { "Cache-Control": "no-store" } });
          }

          const { error: insertError } = await (supabaseAdmin as any).from("miradge_plan_payments").insert({
            user_id: authData.user.id,
            plan,
            amount_paise: config.amount,
            currency: "INR",
            razorpay_payment_link_id: link.id,
            short_url: link.short_url,
            status: "pending",
          });
          if (insertError) {
            try {
              await fetch(`https://api.razorpay.com/v1/payment_links/${encodeURIComponent(link.id)}/cancel`, {
                method: "POST",
                headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
                signal: controller.signal,
              });
            } catch {}
            console.error("[MIRADGE plan checkout] Payment-link record could not be saved.", { code: insertError.code ?? "unknown" });
            return Response.json({ error: "Secure payment tracking is unavailable. No checkout link was issued." }, { status: 503, headers: { "Cache-Control": "no-store" } });
          }

          return Response.json({ checkoutUrl: link.short_url }, { headers: { "Cache-Control": "no-store" } });
        } catch {
          return Response.json({ error: "Could not reach Razorpay. No checkout link was returned." }, { status: 502, headers: { "Cache-Control": "no-store" } });
        } finally {
          clearTimeout(timer);
        }
      },
    },
  },
});
