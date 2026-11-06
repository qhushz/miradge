import { createHmac, timingSafeEqual } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

type RazorpayWebhook = {
  event?: unknown;
  payload?: {
    payment_link?: { entity?: { id?: unknown; status?: unknown; amount?: unknown; amount_paid?: unknown; currency?: unknown; payments?: Array<{ payment_id?: unknown; amount?: unknown; status?: unknown; plink_id?: unknown }> | null } };
    payment?: { entity?: { id?: unknown; payment_link_id?: unknown; status?: unknown; amount?: unknown; currency?: unknown } };
  };
};

function validSignature(rawBody: string, signature: string, secret: string): boolean {
  if (!signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export const Route = createFileRoute("/api/webhooks/razorpay")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
        if (!secret) {
          console.error("[MIRADGE BYO webhook] Webhook secret is not configured.");
          return Response.json({ error: "Webhook is not configured." }, { status: 503 });
        }

        let rawBody: string;
        try {
          rawBody = await request.text();
          if (rawBody.length > 256_000) return Response.json({ error: "Payload too large." }, { status: 413 });
        } catch {
          return Response.json({ error: "Invalid webhook body." }, { status: 400 });
        }

        const signature = request.headers.get("x-razorpay-signature") ?? "";
        if (!validSignature(rawBody, signature, secret)) {
          return Response.json({ error: "Invalid webhook signature." }, { status: 401 });
        }

        let event: RazorpayWebhook;
        try {
          event = JSON.parse(rawBody) as RazorpayWebhook;
        } catch {
          return Response.json({ error: "Invalid webhook payload." }, { status: 400 });
        }

        if (event.event !== "payment_link.paid") return Response.json({ received: true });

        const link = event.payload?.payment_link?.entity;
        const payment = event.payload?.payment?.entity;
        const linkId = typeof link?.id === "string" ? link.id : null;
        const linkedPayment = Array.isArray(link?.payments)
          ? link.payments.find((item) => item.status === "captured" && typeof item.payment_id === "string")
          : null;
        const paymentId = typeof payment?.id === "string"
          ? payment.id
          : typeof linkedPayment?.payment_id === "string" ? linkedPayment.payment_id : null;
        const amount = typeof link?.amount_paid === "number"
          ? link.amount_paid
          : typeof payment?.amount === "number" ? payment.amount
          : typeof linkedPayment?.amount === "number" ? linkedPayment.amount : null;
        const currency = typeof link?.currency === "string" ? link.currency : typeof payment?.currency === "string" ? payment.currency : null;
        const paymentLinkId = typeof payment?.payment_link_id === "string" ? payment.payment_link_id : null;
        const linkedPaymentLinkId = typeof linkedPayment?.plink_id === "string" ? linkedPayment.plink_id : null;
        const paymentStatus = typeof payment?.status === "string"
          ? payment.status
          : typeof linkedPayment?.status === "string" ? linkedPayment.status : null;
        if (!linkId || !paymentId ||
            (paymentLinkId && paymentLinkId !== linkId) ||
            (linkedPaymentLinkId && linkedPaymentLinkId !== linkId) ||
            link?.status !== "paid" ||
            (paymentStatus && paymentStatus !== "captured") ||
            amount === null || !Number.isSafeInteger(amount) || amount <= 0 ||
            currency !== "INR") {
          return Response.json({ error: "Payment details are incomplete or inconsistent." }, { status: 400 });
        }

        const admin = supabaseAdmin as any;
        // Standard plans and BYO passes share Razorpay's payment_link.paid event.
        // Resolve the server-created link record before selecting the activation RPC.
        const { data: standardPayment, error: lookupError } = await admin
          .from("miradge_plan_payments")
          .select("id")
          .eq("razorpay_payment_link_id", linkId)
          .maybeSingle();
        if (lookupError) {
          console.error("[MIRADGE payment webhook] Plan-payment lookup failed.", { code: lookupError.code ?? "unknown" });
          return Response.json({ error: "Verified payment could not be applied yet." }, { status: 503 });
        }

        const rpcName = standardPayment ? "miradge_activate_plan_payment" : "miradge_activate_byo_pass";
        const { data, error } = await admin.rpc(rpcName, {
          _payment_link_id: linkId,
          _payment_id: paymentId,
          _amount_paid: amount,
          _currency: currency,
        });
        if (error || !data?.ok) {
          console.error("[MIRADGE payment webhook] Verified payment could not activate access.", { code: error?.code ?? "no-result", paymentType: standardPayment ? "standard" : "byo" });
          return Response.json({ error: "Verified payment could not be applied yet." }, { status: 503 });
        }

        return Response.json({ received: true, activated: true, paymentType: standardPayment ? "standard" : "byo" });
      },
    },
  },
});
