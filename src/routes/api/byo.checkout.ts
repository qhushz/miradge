import { randomUUID } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { authenticatedVaultUser } from "@/lib/miradge/vault.server";

const BYO_PLANS = {
  byo_daily: { amount: 300, description: "MIRADGE BYO Daily Pass — 24 hours" },
  byo_weekly: { amount: 2100, description: "MIRADGE BYO Weekly Pass — 7 days" },
  byo_monthly: { amount: 8400, description: "MIRADGE BYO Monthly Pass — one calendar month" },
} as const;

export const Route = createFileRoute("/api/byo/checkout")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (process.env.MIRADGE_BYO_SCHEMA_READY !== "true" || process.env.MIRADGE_BYO_ENABLED !== "true") {
          return Response.json({ error: "BYO checkout is not ready yet. No payment has been started." }, { status: 503, headers: { "Cache-Control": "no-store" } });
        }
        const user = await authenticatedVaultUser(request);
        if (!user) {
          return Response.json({ error: "Sign in before purchasing a BYO pass." }, { status: 401, headers: { "Cache-Control": "no-store" } });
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
          .eq("id", user.id)
          .maybeSingle();
        if (legalProfileError || !legalProfile?.terms_accepted_at || legalProfile.legal_documents_version !== "2026-11-09") {
          return Response.json({ error: "Your current legal acceptance could not be verified. Please accept the policies again before checkout." }, { status: 428, headers: { "Cache-Control": "no-store" } });
        }

        if (typeof body.plan !== "string" || !Object.prototype.hasOwnProperty.call(BYO_PLANS, body.plan)) {
          return Response.json({ error: "Choose a valid BYO pass." }, { status: 400, headers: { "Cache-Control": "no-store" } });
        }
        const plan = body.plan as keyof typeof BYO_PLANS;
        const config = BYO_PLANS[plan];
        const admin = supabaseAdmin as any;
        const { data: savedCredential, error: credentialError } = await admin
          .from("miradge_vault_credentials")
          .select("id")
          .eq("user_id", user.id)
          .limit(1)
          .maybeSingle();
        if (credentialError) {
          console.error("[MIRADGE BYO checkout] Saved-key check failed.", { code: credentialError.code ?? "unknown" });
          return Response.json({ error: "The Safety Vault could not be checked. Verify and save your provider key, then retry." }, { status: 503, headers: { "Cache-Control": "no-store" } });
        }
        if (!savedCredential) {
          return Response.json({ error: "Verify and save a provider API key in Safety Vault before purchasing a BYO pass." }, { status: 409, headers: { "Cache-Control": "no-store" } });
        }
        const keyId = process.env.RAZORPAY_KEY_ID;
        const keySecret = process.env.RAZORPAY_KEY_SECRET;
        const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
        if (!keyId || !keySecret || !webhookSecret) {
          return Response.json({ error: "Secure BYO checkout is not configured yet. No payment has been started." }, { status: 503, headers: { "Cache-Control": "no-store" } });
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12_000);
        try {
          const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
          const cancelUnissuedLink = async (linkId: string) => {
            try {
              const cancellation = await fetch(`https://api.razorpay.com/v1/payment_links/${encodeURIComponent(linkId)}/cancel`, {
                method: "POST",
                headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
                signal: controller.signal,
              });
              if (!cancellation.ok) {
                console.error("[MIRADGE BYO checkout] Could not cancel an unissued payment link.", { status: cancellation.status });
              }
            } catch {
              console.error("[MIRADGE BYO checkout] Could not reach Razorpay to cancel an unissued payment link.");
            }
          };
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
              customer: user.email ? { email: user.email } : undefined,
              notify: { sms: false, email: false },
              reminder_enable: false,
              expire_by: Math.floor(Date.now() / 1000) + 30 * 60,
              callback_url: "https://miradge.in/pricing?byo=success",
              callback_method: "get",
              notes: { miradge_user_id: user.id, miradge_plan: plan },
            }),
          });
          if (!response.ok) {
            console.error("[MIRADGE BYO checkout] Razorpay rejected link creation.", { status: response.status });
            return Response.json({ error: "Razorpay could not create checkout right now. No payment has been started." }, { status: 502, headers: { "Cache-Control": "no-store" } });
          }
          const link = await response.json() as { id?: string; short_url?: string; amount?: number; currency?: string };
          if (!link.id || !link.short_url || link.amount !== config.amount || link.currency !== "INR" ||
              (!link.short_url.startsWith("https://rzp.io/") && !link.short_url.startsWith("https://checkout.razorpay.com/"))) {
            if (link.id) await cancelUnissuedLink(link.id);
            console.error("[MIRADGE BYO checkout] Razorpay returned an unexpected payment-link response.");
            return Response.json({ error: "Checkout could not be verified. No payment has been started." }, { status: 502, headers: { "Cache-Control": "no-store" } });
          }

          const { error: insertError } = await admin.from("miradge_byo_payments").insert({
            user_id: user.id,
            plan,
            amount_paise: config.amount,
            currency: "INR",
            razorpay_payment_link_id: link.id,
            short_url: link.short_url,
            status: "pending",
          });
          if (insertError) {
            await cancelUnissuedLink(link.id);
            console.error("[MIRADGE BYO checkout] Payment-link record could not be saved.", { code: insertError.code ?? "unknown" });
            return Response.json({ error: "Secure checkout tracking is not ready. Please contact support before paying." }, { status: 503, headers: { "Cache-Control": "no-store" } });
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
