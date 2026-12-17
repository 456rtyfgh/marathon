/*
 * 마라톤 캘린더 서비스 워커 — 휴대폰 알림(웹 푸시) + 다시 올 때 빨리 띄우기(캐시).
 * - 첫 화면(/ , /en/): 저장해 둔 화면을 바로 내보내고(0.05초급), 뒤에서 새 화면을 받아 바꿔 둔다.
 *   새 화면이 달라졌으면 열린 창에 'm82-updated' 를 알려, 막 연 창이면 새 화면으로 다시 그린다(src/lib/swCache.ts).
 * - 해시가 붙은 빌드 파일(/assets/*)과 목록 파일(/d/<해시>.json)은 주소마다 내용이 안 바뀌므로 저장해 두고 그대로 쓴다.
 * - 그 밖의 요청(대회 페이지·API·로그인·관리자·데이터 수정)은 건드리지 않는다 = 지금과 똑같이 네트워크로.
 * - 알림 보내는 쪽: worker/alerts/push.ts. 내용(JSON): { title, body, url, tag? }. url 은 우리 사이트 안 주소만 연다.
 */
const SHELL = 'm82-shell-v1';
const STATIC = 'm82-static-v1';
const KEEP = [SHELL, STATIC];
const SHELL_PATHS = ['/', '/en/'];
const STATIC_MAX = 400;

const isStatic = (url) => url.pathname.startsWith('/assets/') || /^\/d\/[0-9a-z-]+\.json$/.test(url.pathname);

/**
 * 빌드 지문: 화면이 부르는 빌드 파일(/assets/…)·목록 파일(/d/…) 주소들. 배포가 바뀔 때만 달라진다.
 * HTML 글자 전체를 비교하면 안 된다 — Cloudflare 가 요청마다 다른 값(봇 검사 스크립트의 ray id)을 넣어
 * 매번 '바뀜'이 되고, 화면이 계속 다시 그려지며 깜빡였다(2026-12-14).
 */
const fingerprint = (html) => (html.match(/\/(?:assets|d)\/[\w.-]+/g) || []).sort().join('|');

/** 첫 화면을 네트워크에서 받아 저장. 저장된 것과 빌드가 다르면 changed */
async function refreshShell(path) {
  const res = await fetch(path, { cache: 'no-cache', credentials: 'same-origin' });
  if (!res.ok || !(res.headers.get('Content-Type') || '').includes('text/html')) return { res, changed: false };
  const cache = await caches.open(SHELL);
  const old = await cache.match(path);
  const [a, b] = [await res.clone().text(), old ? await old.text() : null];
  await cache.put(path, res.clone());
  return { res, changed: b !== null && fingerprint(a) !== fingerprint(b) };
}

async function trimStatic() {
  const cache = await caches.open(STATIC);
  const keys = await cache.keys();
  // 오래 넣은 것부터 지운다 (keys 는 넣은 순서)
  for (const k of keys.slice(0, Math.max(0, keys.length - STATIC_MAX))) await cache.delete(k);
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k.startsWith('m82-') && !KEEP.includes(k)) await caches.delete(k);
      await self.clients.claim();
    })(),
  ),
);

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;

  // 첫 화면: 저장본 먼저, 뒤에서 새로 받기
  // 로그인 공급자·메일 링크에서 돌아오는 주소(?code= …)는 저장본을 쓰지 않고 네트워크로 — 로그인 교환을 그대로
  const authReturn = ['code', 'error', 'error_description', 'sb_flow_id'].some((k) => url.searchParams.has(k));
  if (req.mode === 'navigate' && SHELL_PATHS.includes(url.pathname) && !authReturn) {
    const path = url.pathname;
    event.respondWith(
      (async () => {
        const cached = await caches.match(path, { cacheName: SHELL });
        if (!cached) {
          try {
            return (await refreshShell(path)).res;
          } catch {
            return fetch(req);
          }
        }
        event.waitUntil(
          (async () => {
            try {
              const { changed } = await refreshShell(path);
              if (!changed) return;
              const wins = await self.clients.matchAll({ type: 'window' });
              for (const w of wins) w.postMessage({ type: 'm82-updated', path });
            } catch {
              /* 네트워크 실패 — 저장본 그대로 */
            }
          })(),
        );
        return cached;
      })(),
    );
    return;
  }

  // 해시 붙은 파일: 저장본이 있으면 그대로, 없으면 받아서 저장
  if (isStatic(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(STATIC);
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok && res.type === 'basic') {
          event.waitUntil(cache.put(req, res.clone()).then(trimStatic).catch(() => {}));
        }
        return res;
      })(),
    );
  }
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = typeof data.title === 'string' && data.title ? data.title : '마라톤 캘린더';
  const options = {
    body: typeof data.body === 'string' ? data.body : '',
    icon: '/brand/logo-192.png',
    badge: '/brand/badge-96.png',
    lang: data.lang === 'en' ? 'en' : 'ko',
    data: { url: typeof data.url === 'string' ? data.url : '/' },
  };
  // 같은 대회·같은 알림은 하나로 (tag 가 같으면 새 알림이 이전 것을 바꾼다)
  if (typeof data.tag === 'string' && data.tag) options.tag = data.tag;
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  let url;
  try {
    url = new URL(event.notification.data && event.notification.data.url ? event.notification.data.url : '/', self.location.origin);
    if (url.origin !== self.location.origin) url = new URL('/', self.location.origin);
  } catch {
    url = new URL('/', self.location.origin);
  }
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // 이미 그 주소가 열려 있으면 그 창으로, 아니면 새 창
      for (const w of wins) {
        if (w.url === url.href && 'focus' in w) return w.focus();
      }
      return self.clients.openWindow(url.href);
    })(),
  );
});
