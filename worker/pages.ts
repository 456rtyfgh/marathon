/** Pages 고급 모드 진입점: 빌드 때 dist/_worker.js 로 묶인다 (scripts/pages.mjs). */
import { type SiteEnv } from './site';
import { cachedSiteFetch } from './edgeCache';

export default {
  // ctx 는 /api/visit 가 응답 뒤에 지역 집계를 마치려고(waitUntil), 엣지 캐시 저장(worker/edgeCache.ts)에 쓴다
  fetch: (req: Request, env: SiteEnv, ctx?: { waitUntil(p: Promise<unknown>): void }) => cachedSiteFetch(req, env, ctx),
};
