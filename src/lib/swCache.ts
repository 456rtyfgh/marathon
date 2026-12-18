/**
 * 다시 올 때 빨리 띄우기 — public/sw.js 의 캐시와 짝.
 * - 서비스 워커를 모든 방문자에게 등록한다 (앱 안 웹뷰·개발 서버 제외). 알림용과 같은 /sw.js 한 개.
 * - 서비스 워커가 저장본 첫 화면을 먼저 보여 준 뒤 새 화면이 달라졌다고 알려 오면('m82-updated'):
 *   막 연 창(6초 안)이고 아직 아무것도 안 눌렀으면 새 화면으로 다시 그린다. 이미 쓰고 있으면 건드리지 않는다(다음 방문에 새 화면).
 * - 저장본 화면이 옛 빌드라 나중에 부르는 파일(지연 로딩 조각)이 없으면(vite:preloadError):
 *   첫 화면 저장본을 지우고 한 번만 새로 고친다.
 */
import { isNative } from './platform';
import { supabase, authInFlight } from './supabase';

/** 로그인 공급자·메일 링크에서 막 돌아온 주소 (?code=, ?error=, #access_token= …) */
const inAuthReturn = () => {
  const q = new URLSearchParams(location.search);
  return ['code', 'error', 'error_description', 'sb_flow_id'].some((k) => q.has(k)) || /access_token=|error=/.test(location.hash);
};
/** 로그인 서버(/auth/v1/…)에 보낸 요청이 아직 안 끝났으면 true */
const authBusy = () => authInFlight() > 0;

const SHELL = 'm82-shell-v1';
const FRESH_MS = 6000;
const RELOAD_KEY = 'm82-sw-reload';
/** 새 화면으로 다시 그린 시각 — 한 번 다시 그렸으면 1분 안에는 또 다시 그리지 않는다 (무한 새로 고침 방지) */
const UPDATED_KEY = 'm82-sw-updated-at';

export function initSwCache() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (!import.meta.env.PROD || isNative()) return;

  let touched = false;
  const mark = () => (touched = true);
  for (const ev of ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const) {
    window.addEventListener(ev, mark, { once: true, passive: true, capture: true });
  }

  navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {
    const d = e.data as { type?: string; path?: string } | null;
    if (d?.type !== 'm82-updated') return;
    if (d.path && d.path !== location.pathname) return;
    if (touched || performance.now() > FRESH_MS) return;
    // 로그인 돌아오는 길(?code= 등)이면 다시 그리지 않는다 — 교환 중에 새로 고치면 로그인이 끊긴다
    if (inAuthReturn()) return;
    void reloadWhenAuthIdle();
  });

  /**
   * 로그인 확인·토큰 갱신(/token)이 끝난 뒤에만 새로 고친다.
   * 갱신 요청 중에 새로 고치면 서버는 토큰을 바꿨는데 브라우저는 새 토큰을 못 받아 로그인이 풀릴 수 있었다
   * (2026-12-16~17 로그: 'context canceled' 로 끊긴 갱신 7건).
   */
  async function reloadWhenAuthIdle() {
    try {
      // getSession 은 시작 때의 세션 확인·만료 토큰 갱신·?code 교환이 끝날 때까지 기다린다
      await Promise.race([supabase?.auth.getSession(), new Promise((r) => setTimeout(r, 4000))]);
    } catch {
      /* 확인 실패여도 아래 조건만 보고 판단 */
    }
    if (touched || inAuthReturn() || authBusy()) return;
    try {
      const last = Number(sessionStorage.getItem(UPDATED_KEY) || 0);
      if (Date.now() - last < 60_000) return;
      sessionStorage.setItem(UPDATED_KEY, String(Date.now()));
    } catch {
      return; // 기록을 못 남기면 다시 그리지 않는다 (반복될 수 있으니)
    }
    location.reload();
  }

  window.addEventListener('vite:preloadError', (e) => {
    try {
      if (sessionStorage.getItem(RELOAD_KEY)) return;
      sessionStorage.setItem(RELOAD_KEY, '1');
    } catch {
      return;
    }
    e.preventDefault();
    caches
      .delete(SHELL)
      .catch(() => false)
      .finally(() => location.reload());
  });

  const register = () => {
    navigator.serviceWorker
      .getRegistration('/')
      .then((r) => r ?? navigator.serviceWorker.register('/sw.js', { scope: '/' }))
      .then((r) => r?.update().catch(() => {}))
      .catch(() => {});
  };
  // 첫 화면 그리기를 방해하지 않게 다 뜬 뒤에
  if (document.readyState === 'complete') setTimeout(register, 1500);
  else window.addEventListener('load', () => setTimeout(register, 1500), { once: true });
}
