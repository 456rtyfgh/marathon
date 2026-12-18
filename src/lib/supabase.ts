import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const hasSupabase = Boolean(url && key);

/** 로그인 서버(/auth/v1/…)로 나가 아직 안 끝난 요청 수 — 이 동안엔 페이지를 새로 고치지 않는다(src/lib/swCache.ts) */
let authPending = 0;
export const authInFlight = () => authPending;
const trackedFetch: typeof fetch = (input, init) => {
  const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!u.includes('/auth/v1/')) return fetch(input, init);
  authPending++;
  return fetch(input, init).finally(() => {
    authPending--;
  });
};

export const supabase: SupabaseClient | null = hasSupabase
  ? createClient(url!, key!, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
      global: { fetch: trackedFetch },
    })
  : null;
