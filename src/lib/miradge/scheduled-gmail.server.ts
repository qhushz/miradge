import { createHash, createDecipheriv } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { sendPushToUser } from "@/lib/miradge/web-push.server";
import { buildScheduledGmailNotice, type ScheduledGmailOutcome } from "@/lib/miradge/scheduled-gmail-notification";

function secretCandidates(): string[] {
  return [...new Set([
    process.env.SUPABASE_SECRET_KEY_2,
    process.env.SUPABASE_SERVICE_ROLE_KEY_2,
    process.env.SUPABASE_SECRET_KEY,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
  ].filter((value): value is string => Boolean(value)))];
}

function tokenKey(value: string): Buffer {
  return createHash("sha256").update(value + ":miradge-google-integration").digest();
}

function decryptRefreshToken(value: string): string {
  const [iv, tag, encrypted] = value.split(".");
  if (!iv || !tag || !encrypted) throw new Error("Stored Google refresh token is malformed.");
  for (const candidate of secretCandidates()) {
    try {
      const decipher = createDecipheriv("aes-256-gcm", tokenKey(candidate), Buffer.from(iv, "base64url"));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([
        decipher.update(Buffer.from(encrypted, "base64url")),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      // Try configured legacy keys before reporting the connection as unreadable.
    }
  }
  throw new Error("Google token could not be decrypted. Reconnect Google.");
}

async function notifyScheduledGmail(
  job: ScheduledEmail,
  outcome: ScheduledGmailOutcome,
  reason?: string | null,
): Promise<void> {
  try {
    const notice = buildScheduledGmailNotice(job, outcome, reason);
    const { data: saved, error } = await (supabaseAdmin as any)
      .from("user_notifications")
      .upsert({
        user_id: job.user_id,
        schedule_id: null,
        title: notice.title,
        body: notice.body,
        kind: notice.kind,
        href: notice.href,
        dedupe_key: notice.dedupeKey,
      }, { onConflict: "user_id,dedupe_key", ignoreDuplicates: true })
      .select("id")
      .maybeSingle();

    if (error) {
      console.error("[MIRADGE scheduled Gmail notification]", error.message);
      return;
    }
    // Retry-safe: only send push when this execution inserted the notification.
    if (saved?.id) {
      try {
        await sendPushToUser(job.user_id, {
          id: saved.id,
          title: notice.title,
          body: notice.body,
          kind: notice.kind,
          href: notice.href,
        });
      } catch (pushError) {
        console.error("[MIRADGE scheduled Gmail push]", pushError instanceof Error ? pushError.message : pushError);
      }
    }
  } catch (notificationError) {
    // Notification delivery must not change whether the email itself was sent.
    console.error("[MIRADGE scheduled Gmail notification]", notificationError instanceof Error ? notificationError.message : notificationError);
  }
}

function base64Lines(value: string): string {
  return (Buffer.from(value, "utf8").toString("base64").match(/.{1,76}/g) ?? []).join("\r\n");
}

function rawMessage(to: string, subject: string, body: string): string {
  const encodedSubject = "=?UTF-8?B?" + Buffer.from(subject, "utf8").toString("base64") + "?=";
  const message = [
    "To: " + to,
    "Subject: " + encodedSubject,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(body),
  ].join("\r\n");
  return Buffer.from(message, "utf8").toString("base64url");
}

type ScheduledEmail = {
  id: string;
  user_id: string;
  google_email: string;
  recipient_email: string;
  subject: string;
  body: string | null;
  attempts: number | null;
};

export async function processScheduledGmailSends(now = new Date()): Promise<{ due: number; sent: number; failed: number }> {
  const db = supabaseAdmin as any;
  const { data, error } = await db
    .from("scheduled_gmail_sends")
    .select("id,user_id,google_email,recipient_email,subject,body,attempts")
    .eq("status", "scheduled")
    .lte("send_at", now.toISOString())
    .order("send_at", { ascending: true })
    .limit(25);
  if (error) throw new Error("Could not load the scheduled Gmail queue: " + String(error.code ?? "database error"));

  const due = (data ?? []) as ScheduledEmail[];
  let sent = 0;
  let failed = 0;
  for (const job of due) {
    const { data: claim, error: claimError } = await db
      .from("scheduled_gmail_sends")
      .update({ status: "sending", attempts: (job.attempts ?? 0) + 1, updated_at: now.toISOString(), last_error: null })
      .eq("id", job.id)
      .eq("status", "scheduled")
      .select("id")
      .maybeSingle();
    if (claimError) {
      failed += 1;
      continue;
    }
    if (!claim) continue;

    const fail = async (reason: string) => {
      const result = await db.from("scheduled_gmail_sends")
        .update({ status: "failed", last_error: reason.slice(0, 500), updated_at: new Date().toISOString() })
        .eq("id", job.id)
        .eq("status", "sending");
      if (result.error) console.error("[MIRADGE scheduled Gmail status]", result.error.code ?? "database error");
      await notifyScheduledGmail(job, "failed", reason);
      failed += 1;
    };

    try {
      const { data: connection, error: connectionError } = await db
        .from("google_connections")
        .select("refresh_token_encrypted,scopes,google_email,revoked_at")
        .eq("user_id", job.user_id)
        .maybeSingle();
      if (connectionError || !connection?.refresh_token_encrypted || connection.revoked_at) {
        await fail("Google is disconnected or its saved connection could not be loaded. Reconnect Google and schedule again.");
        continue;
      }
      if (!connection.google_email || connection.google_email.toLowerCase() !== job.google_email.toLowerCase()) {
        await fail("The connected Google account changed after scheduling. No email was sent.");
        continue;
      }
      const scopes = Array.isArray(connection.scopes) ? connection.scopes : [];
      if (!scopes.includes("https://www.googleapis.com/auth/gmail.compose") && !scopes.includes("https://mail.google.com/")) {
        await fail("Gmail send permission is missing. Reconnect Google and approve Gmail compose access.");
        continue;
      }
      const clientId = process.env.GOOGLE_CLIENT_ID;
      const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
      if (!clientId || !clientSecret) {
        await fail("Google OAuth server credentials are not configured.");
        continue;
      }

      let refreshToken: string;
      try {
        refreshToken = decryptRefreshToken(connection.refresh_token_encrypted);
      } catch (error) {
        await fail(error instanceof Error ? error.message : "Google token could not be decrypted.");
        continue;
      }
      const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          grant_type: "refresh_token",
        }),
      });
      if (!tokenResponse.ok) {
        await fail("Google authorization refresh failed (HTTP " + tokenResponse.status + "). Reconnect Google and schedule again.");
        continue;
      }
      const token = await tokenResponse.json() as { access_token?: string };
      if (!token.access_token) {
        await fail("Google did not return an access token.");
        continue;
      }

      let response: Response;
      try {
        response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
          method: "POST",
          headers: { Authorization: "Bearer " + token.access_token, "content-type": "application/json" },
          body: JSON.stringify({ raw: rawMessage(job.recipient_email, job.subject, job.body ?? "") }),
        });
      } catch {
        // The send might have reached Gmail before a network error. Never retry automatically.
        await fail("Gmail send outcome could not be confirmed due to a network error. Check Gmail Sent before trying again.");
        continue;
      }
      const message = await response.json().catch(() => ({})) as { id?: string; error?: { message?: string } };
      if (!response.ok || !message.id) {
        await fail("Gmail could not confirm the scheduled send (HTTP " + response.status + "). " + (message.error?.message ?? "Check Gmail Sent before retrying."));
        continue;
      }
      const update = await db.from("scheduled_gmail_sends")
        .update({ status: "sent", gmail_message_id: message.id, sent_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() })
        .eq("id", job.id)
        .eq("status", "sending");
      if (update.error) console.error("[MIRADGE scheduled Gmail receipt]", { id: job.id, code: update.error.code ?? null });
      await notifyScheduledGmail(job, "sent");
      sent += 1;
    } catch (error) {
      await fail(error instanceof Error ? error.message : "Unknown scheduled Gmail error.");
    }
  }
  return { due: due.length, sent, failed };
}
