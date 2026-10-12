// Client-side Supabase client. Only public/publishable keys belong in browser code.
import { createClient } from '@supabase/supabase-js';
import type { Database } from './types';
import { brokeredPreviewStorage } from './previewAuthStorage';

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

function createSupabaseClient() {
  // Prefer explicit new-project variables. The public project URL/key below are
  // safe fallbacks for deployments that have not yet added the *_2 variables.
  // Never use an unqualified legacy URL/key: it may point at the retired project.
  const configuredUrl =
    import.meta.env.VITE_SUPABASE_URL_2 ||
    process.env.SUPABASE_URL_2;
  const SUPABASE_URL =
    configuredUrl === EXPECTED_SUPABASE_URL ? configuredUrl : EXPECTED_SUPABASE_URL;
  const SUPABASE_PUBLISHABLE_KEY =
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY_2 ||
    process.env.SUPABASE_PUBLISHABLE_KEY_2 ||
    import.meta.env.VITE_SUPABASE_ANON_KEY_2 ||
    process.env.SUPABASE_ANON_KEY_2 ||
    'sb_publishable_S8_iRA-MHA2wv3F0esTSaQ_9emdSkwW';

  if (SUPABASE_URL.replace(/\/$/, '') !== EXPECTED_SUPABASE_URL) {
    throw new Error(
      `MIRADGE is configured for the wrong Supabase project. Expected ${EXPECTED_SUPABASE_URL}.`,
    );
  }

  return createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    global: { fetch: createSupabaseFetch(SUPABASE_PUBLISHABLE_KEY) },
    auth: { storage: brokeredPreviewStorage(), persistSession: true, autoRefreshToken: true },
  });
}

let _supabase: ReturnType<typeof createSupabaseClient> | undefined;

export const supabase = new Proxy({} as ReturnType<typeof createSupabaseClient>, {
  get(_, prop, receiver) {
    if (!_supabase) _supabase = createSupabaseClient();
    return Reflect.get(_supabase, prop, receiver);
  },
});
