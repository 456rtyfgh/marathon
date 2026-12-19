/**
 * 공개 페이지 응답을 Cloudflare 엣지 캐시(caches.default)에 얹어, 같은 주소를 다시 부르면 siteFetch(대회 데이터 파싱·
 * HTML 재작성)를 아예 안 돌게 한다 — Workers 무료 플랜 요청당 CPU 10ms 한도를 넘지 않게.
 *
 * - 대상: 쿠키·Authorization·Range 가 없는 GET 의 대회 페이지(/r/<id>, /en/r/<id>)와 러닝톡 페이지(/community…).
 *   /api/*, /cal/*, /d/*, /unsubscribe, /r/<id>.json 같은 개인·회원·관리자·데이터 응답은 절대 캐시하지 않는다.
 * - 저장: 원본이 200/404 이고 Cache-Control 이 public(+ max-age>0, private·no-store 없음)일 때만, 헤더·본문 그대로.
 *   브라우저로 나가는 응답 헤더는 바꾸지 않는다(만료는 원본 max-age 를 Cache API 가 따른다).
 * - 키에 빌드 ID(__BUILD_ID__, scripts/pages.mjs 가 빌드마다 새로 만듦)를 넣어 배포·데이터 갱신 때 옛 응답을 안 쓴다.
 * - caches 가 없거나(*.pages.dev 미리보기·node 테스트) 캐시가 예외를 내면 조용히 원본(siteFetch)으로.
 */
import { siteFetch, type SiteEnv } from './site';

declare const __BUILD_ID__: string | undefined;
export const BUILD_ID: string = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev';

type WaitCtx = { waitUntil(p: Promise<unknown>): void };
export interface CacheLike {
  match(req: Request): Promise<Response | undefined>;
  put(req: Request, res: Response): Promise<void>;
}
export interface EdgeCacheDeps {
  fetch?: (req: Request, env: SiteEnv, ctx?: WaitCtx) => Promise<Response>;
  cache?: CacheLike | null;
  buildId?: string;
}

const defaultCache = (): CacheLike | null => {
  try {
    return (globalThis as { caches?: { default?: CacheLike } }).caches?.default ?? null;
  } catch {
    return null;
  }
};

// siteFetch 의 대회 페이지·러닝톡 페이지 주소와 같은 모양 (끝 슬래시 301 은 제외 — 싸서 캐시할 필요 없음)
const RACE_PAGE = /^\/(en\/)?r\/[a-z0-9-]{2,40}$/;
const COMMUNITY_PAGE = /^\/(en\/)?community(?:\/[^/]+)?$/;

/** 엣지 캐시를 써도 되는 요청인가 (개인·회원·관리자 응답이 섞일 수 있는 건 전부 false) */
export function isCacheable(req: Request): boolean {
  if (req.method !== 'GET') return false;
  const h = req.headers;
  if (h.has('Cookie') || h.has('Authorization') || h.has('Range')) return false;
  let path: string;
  try {
    path = new URL(req.url).pathname;
  } catch {
    return false;
  }
  return RACE_PAGE.test(path) || COMMUNITY_PAGE.test(path);
}

/** 저장해도 되는 응답인가: 200/404 + public + max-age>0, private·no-store·Set-Cookie·Vary:* 없음 */
export function isStorable(res: Response): boolean {
  if (res.status !== 200 && res.status !== 404) return false;
  if (res.headers.has('Set-Cookie')) return false;
  if ((res.headers.get('Vary') ?? '').split(',').some((v) => v.trim() === '*')) return false;
  const cc = (res.headers.get('Cache-Control') ?? '').toLowerCase();
  const parts = cc.split(',').map((p) => p.trim());
  if (!parts.includes('public') || parts.includes('private') || parts.includes('no-store') || parts.includes('no-cache')) return false;
  const age = parts.map((p) => /^max-age=(\d+)$/.exec(p)).find(Boolean);
  return !!age && Number(age[1]) > 0;
}

/** 캐시 키: 빌드 ID + 호스트 + 경로 + 쿼리 (호스트별로 따로 — 예전 주소 리다이렉트·미리보기 주소가 섞이지 않게) */
export function cacheKey(req: Request, buildId: string = BUILD_ID): Request {
  const u = new URL(req.url);
  return new Request(`https://cache.internal/${encodeURIComponent(buildId)}/${u.host}${u.pathname}${u.search}`, { method: 'GET' });
}

export async function cachedSiteFetch(req: Request, env: SiteEnv, ctx?: WaitCtx, deps: EdgeCacheDeps = {}): Promise<Response> {
  const origin = deps.fetch ?? siteFetch;
  if (!isCacheable(req)) return origin(req, env, ctx);
  const cache = deps.cache === undefined ? defaultCache() : deps.cache;
  if (!cache) return origin(req, env, ctx);
  const key = cacheKey(req, deps.buildId ?? BUILD_ID);

  try {
    const hit = await cache.match(key);
    if (hit) return hit;
  } catch {
    /* 캐시 읽기 실패 → 원본으로 */
  }

  const res = await origin(req, env, ctx);
  if (!isStorable(res)) return res;
  try {
    const put = cache.put(key, res.clone()).catch(() => {});
    if (ctx) ctx.waitUntil(put);
    else await put;
  } catch {
    /* 저장 실패해도 응답은 그대로 */
  }
  return res;
}
