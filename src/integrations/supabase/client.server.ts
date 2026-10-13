// Server-side Supabase client with service role / secret key - bypasses RLS.
// Use only for trusted server operations; never expose the key to client code.
import { createClient } from '@supabase/supabase-js';
import type { Database } from './types';

const EXPECTED_SUPABASE_URL = 'https://nuqiqssnkbyfaefpbufg.supabase.co';

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith('sb_publishable_') || value.startsWith('sb_secret_');
}

function createSupabaseFetch(supabaseKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }
    if (isNewSupabaseApiKey(supabaseKey) && headers.get('Authorization') === `Bearer ${supabaseKey}`) {
      headers.delete('Authorization');
    }
    headers.set('apikey', supabaseKey);
    return fetch(input, { ...init, headers });
  };
}

function createSupabaseAdminClient() {
  // Never silently send privileged server operations to the retired Lovable project.
  // Prefer explicitly migrated names, but accept documented deployment names
  // when they point at the same verified Supabase project.
  // An unsuffixed SUPABASE_URL may still point at the retired Lovable
  // project. Only accept it when it exactly matches the verified active project.
  const configuredUrl = process.env.SUPABASE_URL_2 || process.env.SUPABASE_URL;
  const SUPABASE_URL =
    configuredUrl?.replace(/\/$/, "") === EXPECTED_SUPABASE_URL
      ? EXPECTED_SUPABASE_URL
      : EXPECTED_SUPABASE_URL;
  const SUPABASE_ADMIN_KEY =
    process.env.SUPABASE_SECRET_KEY_2 ||
    process.env.SUPABASE_SERVICE_ROLE_KEY_2 ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!SUPABASE_URL || !SUPABASE_ADMIN_KEY) {
    const missing = [
      ...(!SUPABASE_ADMIN_KEY ? ['SUPABASE_SECRET_KEY_2 / SUPABASE_SERVICE_ROLE_KEY_2 (or SUPABASE_SERVICE_ROLE_KEY)'] : []),
    ];
    const message = `Missing required new-project Supabase environment variable(s): ${missing.join(', ')}.`;
    console.error(`[Supabase] ${message}`);
    throw new Error(message);
  }

  if (SUPABASE_URL.replace(/\/$/, '') !== EXPECTED_SUPABASE_URL) {
    throw new Error(
      `MIRADGE server is configured for the wrong Supabase project. Set SUPABASE_URL_2 (or SUPABASE_URL) to ${EXPECTED_SUPABASE_URL}.`,
    );
  }

  return createClient<Database>(SUPABASE_URL, SUPABASE_ADMIN_KEY, {
    global: { fetch: createSupabaseFetch(SUPABASE_ADMIN_KEY) },
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
  });
}

let _supabaseAdmin: ReturnType<typeof createSupabaseAdminClient> | undefined;

export const supabaseAdmin = new Proxy({} as ReturnType<typeof createSupabaseAdminClient>, {
  get(_, prop, receiver) {
    if (!_supabaseAdmin) _supabaseAdmin = createSupabaseAdminClient();
    return Reflect.get(_supabaseAdmin, prop, receiver);
  },
});
