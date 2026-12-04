/** Pages 고급 모드 진입점: 빌드 때 dist/_worker.js 로 묶인다 (scripts/pages.mjs). */
import { siteFetch, type SiteEnv } from './site';

export default {
  // ctx 는 /api/visit 가 응답 뒤에 지역 집계를 마치려고(waitUntil) 쓴다
  fetch: (req: Request, env: SiteEnv, ctx?: { waitUntil(p: Promise<unknown>): void }) => siteFetch(req, env, ctx),
};
