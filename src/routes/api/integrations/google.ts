import { createFileRoute } from "@tanstack/react-router";
import { createHash, createHmac, randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/calendar.events",
];

function bearer(request: Request): string | null {
  const value = request.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(value.trim())?.[1] ?? null;
}

async function userIdFromRequest(request: Request): Promise<string | null> {
  const token = bearer(request);
  if (!token) return null;
  const { data } = await supabaseAdmin.auth.getUser(token);
  return data.user?.id ?? null;
}

function secretValues(): string[] {
  return [...new Set([
    process.env.SUPABASE_SECRET_KEY_2,
    process.env.SUPABASE_SERVICE_ROLE_KEY_2,
    process.env.SUPABASE_SECRET_KEY,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
  ].filter((value): value is string => Boolean(value)))];
}

function keyFor(value: string): Buffer {
  return createHash("sha256").update(value + ":miradge-google-integration").digest();
}

function secret(): Buffer {
  const value = secretValues()[0];
  if (!value) throw new Error("A stable Supabase server secret key is not configured");
  return keyFor(value);
}

function seal(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secret(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(".");
}

function openSealed(value: string): string {
  const [iv, tag, encrypted] = value.split(".");
  if (!iv || !tag || !encrypted) throw new Error("Invalid encrypted token");
  const ivBytes = Buffer.from(iv, "base64url");
  const tagBytes = Buffer.from(tag, "base64url");
  const encryptedBytes = Buffer.from(encrypted, "base64url");
  const candidates = secretValues();
  if (!candidates.length) throw new Error("A stable Supabase server secret key is not configured");

  // Keep existing OAuth refresh tokens decryptable after moving to the active
  // Supabase (_2) project key; newly sealed tokens use the active key.
  for (const candidate of candidates) {
    try {
      const decipher = createDecipheriv("aes-256-gcm", keyFor(candidate), ivBytes);
      decipher.setAuthTag(tagBytes);
      return Buffer.concat([
        decipher.update(encryptedBytes),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      // Try the next configured legacy key before asking the user to reconnect.
    }
  }
  throw new Error("Google refresh token could not be decrypted with configured Supabase keys. Reconnect Google to refresh its stored authorization.");
}

function stateToken(userId: string): string {
  const payload = Buffer.from(JSON.stringify({
    userId,
    nonce: randomBytes(18).toString("base64url"),
    exp: Date.now() + 10 * 60 * 1000,
  })).toString("base64url");
  const signature = createHmac("sha256", secret()).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

function verifyState(value: string): { userId: string } | null {
  const [payload, signature] = value.split(".");
  if (!payload || !signature) return null;
  const expected = createHmac("sha256", secret()).update(payload).digest("base64url");
  if (signature.length !== expected.length || !createHash("sha256").update(signature).digest().equals(createHash("sha256").update(expected).digest())) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      userId?: string;
      exp?: number;
    };
    if (!parsed.userId || !parsed.exp || parsed.exp < Date.now()) return null;
    return { userId: parsed.userId };
  } catch {
    return null;
  }
}

function cookieValue(request: Request): string | null {
  const cookies = request.headers.get("cookie") ?? "";
  const match = /(?:^|;\s*)miradge_google_state=([^;]+)/.exec(cookies);
  return match ? decodeURIComponent(match[1]) : null;
}

function googleApiError(resource: string, status: number, body: any): string {
  const reasons: string[] = Array.isArray(body?.error?.errors)
    ? body.error.errors.map((item: { reason?: unknown }) => String(item.reason ?? "")).filter(Boolean)
    : [];
  const reason = [body?.error?.status, body?.error?.message, ...reasons].join(" ").toLowerCase();
  const label = resource === "drive" ? "Google Drive" : resource === "calendar" ? "Google Calendar" : "Gmail";

  if (status === 401) return "Google rejected the saved authorization for " + label + ". Reconnect Google and approve the requested access.";
  if (status === 403 && /accessnotconfigured|service_disabled|servicedisabled|access_not_configured|has not been used in project|is disabled/.test(reason)) {
    const apiName = resource === "drive" ? "Google Drive API" : resource === "calendar" ? "Google Calendar API" : "Gmail API";
    return label + " is blocked because " + apiName + " is not enabled for the Google Cloud project used by MIRADGE's OAuth client. Enable it in that same project, then reconnect Google and retry.";
  }
  if (status === 403 && /insufficientpermissions|insufficient_permissions|insufficient authentication scopes/.test(reason)) {
    return "Google is connected, but " + label + " permission was not granted. Reconnect Google and approve the requested permission.";
  }
  if (status === 403) return "Google denied " + label + " access (HTTP 403). Check API enablement and the connected account's permissions.";
  if (status === 429) return "Google temporarily rate-limited " + label + ". Wait a minute and retry.";
  return label + " request failed (Google HTTP " + status + "). No Google data was changed.";
}

export const Route = createFileRoute("/api/integrations/google")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const callbackRequest = new URL(request.url).searchParams.has("code") || new URL(request.url).searchParams.has("error");
        if (callbackRequest) {
          const url = new URL(request.url);
          const code = url.searchParams.get("code");
          const state = url.searchParams.get("state");
          const error = url.searchParams.get("error");
          const stateCookie = cookieValue(request);
          const verified = state && stateCookie && state === stateCookie ? verifyState(state) : null;

          if (error || !code || !verified) {
            const status = error === "access_denied" ? "denied" : !verified ? "state_error" : "callback_error";
            return Response.redirect(new URL("/?google=" + status, request.url), 303);
          }

          const clientId = process.env.GOOGLE_CLIENT_ID;
          const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
          if (!clientId || !clientSecret) {
            return Response.redirect(new URL("/?google=not_configured", request.url), 303);
          }

          const redirectUri = new URL(request.url);
          redirectUri.search = "?action=callback";
          const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              code,
              client_id: clientId,
              client_secret: clientSecret,
              redirect_uri: redirectUri.toString(),
              grant_type: "authorization_code",
            }),
          });

          if (!tokenResponse.ok) {
            const tokenError = await tokenResponse.json().catch(() => ({})) as { error?: string };
            const reason = tokenError.error === "invalid_client"
              ? "invalid_client"
              : tokenError.error === "redirect_uri_mismatch"
                ? "redirect_uri_mismatch"
                : tokenError.error === "invalid_grant"
                  ? "invalid_grant"
                  : "token_exchange_failed";
            console.error("[MIRADGE Google OAuth exchange]", { status: tokenResponse.status, reason });
            return Response.redirect(new URL("/?google=" + reason, request.url), 303);
          }

          const tokens = await tokenResponse.json() as {
            access_token?: string;
            refresh_token?: string;
            scope?: string;
          };
          if (!tokens.access_token) {
            return Response.redirect(new URL("/?google=no_access_token", request.url), 303);
          }

          const db = supabaseAdmin as any;
          let encryptedRefreshToken = tokens.refresh_token ? seal(tokens.refresh_token) : null;
          if (!encryptedRefreshToken) {
            const { data: existing } = await db
              .from("google_connections")
              .select("refresh_token_encrypted")
              .eq("user_id", verified.userId)
              .maybeSingle();
            encryptedRefreshToken = existing?.refresh_token_encrypted ?? null;
          }
          if (!encryptedRefreshToken) {
            return Response.redirect(new URL("/?google=no_refresh_token", request.url), 303);
          }

          const profileResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
            headers: { Authorization: `Bearer ${tokens.access_token}` },
          });
          const profile = profileResponse.ok
            ? await profileResponse.json() as { email?: string }
            : {};

          const { error: saveError } = await db.from("google_connections").upsert({
            user_id: verified.userId,
            google_email: profile.email ?? null,
            scopes: (tokens.scope ?? GOOGLE_SCOPES.join(" ")).split(" ").filter(Boolean),
            refresh_token_encrypted: encryptedRefreshToken,
            updated_at: new Date().toISOString(),
            revoked_at: null,
          }, { onConflict: "user_id" });

          if (saveError) {
            console.error("[MIRADGE Google connection save]", { code: saveError.code ?? null });
            return Response.redirect(new URL("/?google=save_error", request.url), 303);
          }

          return new Response(null, {
            status: 303,
            headers: {
              Location: new URL("/?google=connected", request.url).toString(),
              "Set-Cookie": "miradge_google_state=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
            },
          });
        }

        const userId = await userIdFromRequest(request);
        if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });
        const db = supabaseAdmin as any;

        const resource = new URL(request.url).searchParams.get("resource");
        if (resource) {
          const { data: connection } = await db
            .from("google_connections")
            .select("refresh_token_encrypted,scopes,google_email,revoked_at")
            .eq("user_id", userId)
            .maybeSingle();
          if (!connection?.refresh_token_encrypted || connection.revoked_at) {
            return Response.json({ error: "Google is not connected." }, { status: 404 });
          }

          const supportedResources = ["gmail", "drive", "calendar"] as const;
          if (!supportedResources.includes(resource as (typeof supportedResources)[number])) {
            return Response.json({ error: "Unknown Google resource." }, { status: 400 });
          }

          const scopes = Array.isArray(connection.scopes) ? connection.scopes : [];
          const requiredScopes: Record<(typeof supportedResources)[number], string[]> = {
            gmail: ["https://www.googleapis.com/auth/gmail.readonly", "https://mail.google.com/"],
            drive: ["https://www.googleapis.com/auth/drive.readonly", "https://www.googleapis.com/auth/drive"],
            calendar: ["https://www.googleapis.com/auth/calendar.readonly", "https://www.googleapis.com/auth/calendar.events.readonly", "https://www.googleapis.com/auth/calendar.events"],
          };
          if (!requiredScopes[resource as (typeof supportedResources)[number]].some((scope) => scopes.includes(scope))) {
            const label = resource === "gmail" ? "Gmail read" : resource === "drive" ? "Google Drive read" : "Google Calendar read";
            return Response.json({
              error: "Google is connected, but this saved connection does not include " + label + " permission. Reconnect Google and approve the requested permission, then retry.",
              code: "google_scope_required",
            }, { status: 409 });
          }

          const clientId = process.env.GOOGLE_CLIENT_ID;
          const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
          if (!clientId || !clientSecret) {
            return Response.json({ error: "Google integration is not configured on the server." }, { status: 503 });
          }

          const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              client_id: clientId,
              client_secret: clientSecret,
              refresh_token: openSealed(connection.refresh_token_encrypted),
              grant_type: "refresh_token",
            }),
          });
          if (!tokenResponse.ok) return Response.json({ error: "Google authorization expired. Reconnect Google." }, { status: 401 });
          const tokens = await tokenResponse.json() as { access_token?: string };
          if (!tokens.access_token) return Response.json({ error: "Google did not return an access token." }, { status: 502 });

          const access = tokens.access_token;
          if (resource === "gmail") {
            const q = new URL(request.url).searchParams.get("q")?.slice(0, 200) ?? "";
            const listUrl = new URL("https://gmail.googleapis.com/gmail/v1/users/me/messages");
            listUrl.searchParams.set("maxResults", "8");
            if (q) listUrl.searchParams.set("q", q);
            const listResponse = await fetch(listUrl, { headers: { Authorization: "Bearer " + access } });
            const list = await listResponse.json() as { messages?: Array<{ id: string }> };
            if (!listResponse.ok) return Response.json({ error: googleApiError(resource, listResponse.status, list) }, { status: listResponse.status === 401 ? 401 : listResponse.status === 403 ? 403 : listResponse.status === 429 ? 429 : 502 });
            const messages = [];
            for (const item of (list.messages ?? []).slice(0, 8)) {
              const messageResponse = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/" + encodeURIComponent(item.id) + "?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date", { headers: { Authorization: "Bearer " + access } });
              if (!messageResponse.ok) continue;
              const message = await messageResponse.json() as { id?: string; snippet?: string; internalDate?: string; payload?: { headers?: Array<{ name?: string; value?: string }> } };
              const headers = message.payload?.headers ?? [];
              const header = (name: string) => headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";
              messages.push({ id: message.id, subject: header("Subject"), from: header("From"), date: header("Date"), snippet: message.snippet ?? "" });
            }
            return Response.json({ resource, messages });
          }

          if (resource === "drive") {
            const q = new URL(request.url).searchParams.get("q")?.slice(0, 100) ?? "";
            const driveUrl = new URL("https://www.googleapis.com/drive/v3/files");
            driveUrl.searchParams.set("pageSize", "20");
            driveUrl.searchParams.set("orderBy", "modifiedTime desc");
            driveUrl.searchParams.set("fields", "files(id,name,mimeType,modifiedTime,webViewLink,size)");
            driveUrl.searchParams.set("q", q ? "trashed=false and name contains '" + q.replace(/'/g, "\\'") + "'" : "trashed=false");
            const response = await fetch(driveUrl, { headers: { Authorization: "Bearer " + access } });
            const body = await response.json();
            if (!response.ok) return Response.json({ error: googleApiError(resource, response.status, body) }, { status: response.status === 401 ? 401 : response.status === 403 ? 403 : response.status === 429 ? 429 : 502 });
            return Response.json({ resource, files: body.files ?? [] });
          }

          if (resource === "calendar") {
            const calendarUrl = new URL("https://www.googleapis.com/calendar/v3/calendars/primary/events");
            calendarUrl.searchParams.set("timeMin", new Date().toISOString());
            calendarUrl.searchParams.set("maxResults", "15");
            calendarUrl.searchParams.set("singleEvents", "true");
            calendarUrl.searchParams.set("orderBy", "startTime");
            const response = await fetch(calendarUrl, { headers: { Authorization: "Bearer " + access } });
            const body = await response.json();
            if (!response.ok) return Response.json({ error: googleApiError(resource, response.status, body) }, { status: response.status === 401 ? 401 : response.status === 403 ? 403 : response.status === 429 ? 429 : 502 });
            return Response.json({ resource, events: (body.items ?? []).map((event: { id?: string; summary?: string; description?: string; start?: Record<string, string>; end?: Record<string, string>; htmlLink?: string }) => ({ id: event.id, summary: event.summary ?? "(no title)", description: event.description ?? "", start: event.start?.dateTime ?? event.start?.date ?? "", end: event.end?.dateTime ?? event.end?.date ?? "", htmlLink: event.htmlLink ?? "" })) });
          }

          return Response.json({ error: "Unknown Google resource." }, { status: 400 });
        }
        const { data } = await db
          .from("google_connections")
          .select("google_email,scopes,updated_at,revoked_at")
          .eq("user_id", userId)
          .maybeSingle();
        return Response.json({
          connected: Boolean(data && !data.revoked_at),
          email: data?.google_email ?? null,
          scopes: data?.scopes ?? [],
          updatedAt: data?.updated_at ?? null,
        });
      },

      POST: async ({ request }) => {
        const userId = await userIdFromRequest(request);
        if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });

        if (new URL(request.url).searchParams.get("resource") === "calendar") {
          const clientId = process.env.GOOGLE_CLIENT_ID;
          const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
          if (!clientId || !clientSecret) {
            return Response.json({ error: "Google integration is not configured on the server." }, { status: 503 });
          }

          let input: { action?: unknown; title?: unknown; date?: unknown };
          try { input = await request.json() as { action?: unknown; title?: unknown; date?: unknown }; }
          catch { return Response.json({ error: "Invalid Google Calendar request." }, { status: 400 }); }
          if (input.action !== "create_event") {
            return Response.json({ error: "Unsupported Google Calendar action." }, { status: 400 });
          }
          const title = typeof input.title === "string" ? input.title.trim().slice(0, 200) : "";
          const date = typeof input.date === "string" ? input.date.trim() : "";
          if (!title || /[\r\n]/.test(title) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            return Response.json({ error: "Provide a valid event title and date in YYYY-MM-DD format." }, { status: 400 });
          }
          const startDate = new Date(date + "T00:00:00.000Z");
          if (!Number.isFinite(startDate.getTime()) || startDate.toISOString().slice(0, 10) !== date) {
            return Response.json({ error: "The event date is not a valid calendar date." }, { status: 400 });
          }
          const endDate = new Date(startDate.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

          const db = supabaseAdmin as any;
          const { data: connection, error: connectionError } = await db
            .from("google_connections")
            .select("refresh_token_encrypted,scopes,google_email,revoked_at")
            .eq("user_id", userId)
            .maybeSingle();
          if (connectionError) return Response.json({ error: "Could not read the saved Google connection." }, { status: 503 });
          if (!connection?.refresh_token_encrypted || connection.revoked_at) {
            return Response.json({ error: "Google is not connected. Connect Google from the MIRADGE sidebar first." }, { status: 409 });
          }
          const scopes = Array.isArray(connection.scopes) ? connection.scopes : [];
          if (!scopes.includes("https://www.googleapis.com/auth/calendar.events")) {
            return Response.json({
              error: "Google is connected with Calendar read access only. Reconnect Google from MIRADGE and approve the new Calendar event creation permission; no event was added.",
              code: "google_calendar_write_scope_required",
            }, { status: 409 });
          }

          let refreshToken: string;
          try { refreshToken = openSealed(connection.refresh_token_encrypted); }
          catch {
            return Response.json({ error: "The saved Google token cannot be decrypted. Disconnect and reconnect Google." }, { status: 503 });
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
            return Response.json({ error: "Google authorization failed. Reconnect Google and approve Calendar event creation." }, { status: 401 });
          }
          const token = await tokenResponse.json() as { access_token?: string };
          if (!token.access_token) return Response.json({ error: "Google did not return an access token." }, { status: 502 });

          const response = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events", {
            method: "POST",
            headers: {
              Authorization: "Bearer " + token.access_token,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              summary: title,
              start: { date },
              end: { date: endDate },
            }),
          });
          const event = await response.json().catch(() => ({})) as {
            id?: string; summary?: string; htmlLink?: string;
            start?: { date?: string }; end?: { date?: string };
            error?: unknown;
          };
          if (!response.ok) {
            return Response.json({ error: googleApiError("calendar", response.status, event) },
              { status: response.status === 401 ? 401 : response.status === 403 ? 403 : response.status === 429 ? 429 : 502 });
          }
          return Response.json({
            resource: "calendar",
            created: true,
            event: {
              id: event.id ?? null,
              summary: event.summary ?? title,
              start: event.start?.date ?? date,
              end: event.end?.date ?? endDate,
              htmlLink: event.htmlLink ?? null,
            },
          }, { status: 201 });
        }

        const clientId = process.env.GOOGLE_CLIENT_ID;
        const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
        if (!clientId || !clientSecret) {
          return Response.json({ error: "Google integration is not configured on the server." }, { status: 503 });
        }

        let state: string;
        try {
          state = stateToken(userId);
        } catch (error) {
          console.error("[MIRADGE Google OAuth configuration]", error instanceof Error ? error.message : "unknown");
          return Response.json({
            error: "Google connection security is not configured. Set a stable Supabase server secret key in Vercel, then retry.",
          }, { status: 503 });
        }
        const redirectUri = new URL(request.url);
        redirectUri.search = "?action=callback";
        const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
        authUrl.searchParams.set("client_id", clientId);
        authUrl.searchParams.set("redirect_uri", redirectUri.toString());
        authUrl.searchParams.set("response_type", "code");
        authUrl.searchParams.set("scope", GOOGLE_SCOPES.join(" "));
        authUrl.searchParams.set("access_type", "offline");
        authUrl.searchParams.set("prompt", "consent");
        authUrl.searchParams.set("include_granted_scopes", "true");
        authUrl.searchParams.set("state", state);

        return new Response(JSON.stringify({ url: authUrl.toString() }), {
          status: 200,
          headers: {
            "content-type": "application/json",
            "Set-Cookie": `miradge_google_state=${encodeURIComponent(state)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
          },
        });
      },

      DELETE: async ({ request }) => {
        const userId = await userIdFromRequest(request);
        if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });

        const db = supabaseAdmin as any;
        const { data } = await db
          .from("google_connections")
          .select("refresh_token_encrypted")
          .eq("user_id", userId)
          .maybeSingle();

        if (data?.refresh_token_encrypted) {
          try {
            await fetch("https://oauth2.googleapis.com/revoke", {
              method: "POST",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              body: new URLSearchParams({ token: openSealed(data.refresh_token_encrypted) }),
            });
          } catch {
            // Local disconnect still proceeds.
          }
        }

        await db
          .from("google_connections")
          .update({ revoked_at: new Date().toISOString(), updated_at: new Date().toISOString() })
          .eq("user_id", userId);

        return Response.json({ connected: false });
      },
    },
  },
});