import { createFileRoute } from "@tanstack/react-router";
import { createHash, createHmac, randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/calendar.readonly",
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

function secret(): Buffer {
  const value = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!value) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not configured");
  return createHash("sha256").update(value + ":miradge-google-integration").digest();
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
  const decipher = createDecipheriv("aes-256-gcm", secret(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted, "base64url")),
    decipher.final(),
  ]).toString("utf8");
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
            return Response.redirect(new URL("/?google=error", request.url), 303);
          }

          const clientId = process.env.GOOGLE_CLIENT_ID;
          const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
          if (!clientId || !clientSecret) {
            return Response.redirect(new URL("/?google=not-configured", request.url), 303);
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
            return Response.redirect(new URL("/?google=error", request.url), 303);
          }

          const tokens = await tokenResponse.json() as {
            access_token?: string;
            refresh_token?: string;
            scope?: string;
          };
          if (!tokens.access_token || !tokens.refresh_token) {
            return Response.redirect(new URL("/?google=no-refresh-token", request.url), 303);
          }

          const profileResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
            headers: { Authorization: `Bearer ${tokens.access_token}` },
          });
          const profile = profileResponse.ok
            ? await profileResponse.json() as { email?: string }
            : {};

          const db = supabaseAdmin as any;
          const { error: saveError } = await db.from("google_connections").upsert({
            user_id: verified.userId,
            google_email: profile.email ?? null,
            scopes: (tokens.scope ?? GOOGLE_SCOPES.join(" ")).split(" ").filter(Boolean),
            refresh_token_encrypted: seal(tokens.refresh_token),
            updated_at: new Date().toISOString(),
            revoked_at: null,
          }, { onConflict: "user_id" });

          if (saveError) {
            return Response.redirect(new URL("/?google=error", request.url), 303);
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

        const clientId = process.env.GOOGLE_CLIENT_ID;
        const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
        if (!clientId || !clientSecret) {
          return Response.json({ error: "Google integration is not configured on the server." }, { status: 503 });
        }

        const state = stateToken(userId);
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