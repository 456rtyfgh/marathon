/**
 * Cloudflare Pages 고급 모드: worker/pages.ts 를 dist/_worker.js 로 묶고,
 * 함수가 /r/*, /en/r/*, /cal/*, /d/*, /data.json, /api/*, /community(/*) 에서만 돌게 dist/_routes.json 을 쓴다 (나머지는 정적 파일이라 무료 한도를 안 쓴다).
 * 그 전에 대회 데이터를 목록 파일·전체 파일로 나눠 dist/d/ 에 쓰고 dist/data.json 을 지운다 (scripts/data-split.mjs).
 * /api/admin/ga 의 관리자 확인에 쓰는 Supabase 주소·anon 키(공개 값)도 넣는다:
 * 환경변수 VITE_SUPABASE_URL/VITE_SUPABASE_ANON_KEY → .duo-data/snap.env → .env 순 (scripts/evidence.mjs 와 같음).
 */
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { writeSplit } from './data-split.mjs';

const dist = new URL('../dist/', import.meta.url).pathname;
const split = writeSplit(dist);
const { listPath, souvPath, fullPath } = split;

/**
 * 엣지 캐시 키(worker/edgeCache.ts)에 넣는 빌드 ID. 빌드할 때마다 반드시 바뀐다:
 * 대회 페이지 HTML 은 dist/index.html(JS·CSS 해시 파일명)을 바탕으로 만들어서, 데이터가 같아도 프런트만 바뀐 배포에서
 * 옛 HTML 이 남으면 없는 /assets/* 를 가리킨다. 빌드 시각 + 데이터 파일 경로(내용 해시) + 첫 화면 HTML 로 만든다.
 */
const readOr = (p) => {
  try {
    return readFileSync(new URL(p, `file://${dist}`), 'utf8');
  } catch {
    return '';
  }
};
const buildId = createHash('sha1')
  .update([String(Date.now()), JSON.stringify(split), readOr('index.html'), readOr('en/index.html')].join('\n'))
  .digest('hex')
  .slice(0, 12);

/** KEY=VALUE 줄만 읽는다 (따옴표는 벗긴다) */
function readEnvFile(path) {
  try {
    const out = {};
    for (const line of readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').split('\n')) {
      const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
    return out;
  } catch {
    return null;
  }
}
let sbUrl = process.env.VITE_SUPABASE_URL ?? '';
let sbKey = process.env.VITE_SUPABASE_ANON_KEY ?? '';
for (const f of ['.duo-data/snap.env', '.env']) {
  if (sbUrl && sbKey) break;
  const env = readEnvFile(f);
  if (env?.VITE_SUPABASE_URL && env?.VITE_SUPABASE_ANON_KEY) {
    sbUrl = env.VITE_SUPABASE_URL;
    sbKey = env.VITE_SUPABASE_ANON_KEY;
  }
}

await build({
  entryPoints: [new URL('../worker/pages.ts', import.meta.url).pathname],
  outfile: new URL('../dist/_worker.js', import.meta.url).pathname,
  bundle: true,
  format: 'esm',
  target: 'es2022',
  platform: 'neutral',
  minify: true,
  define: {
    __BUILD_ID__: JSON.stringify(buildId),
    __LIST_PATH__: JSON.stringify(listPath),
    __SOUV_PATH__: JSON.stringify(souvPath),
    __FULL_PATH__: JSON.stringify(fullPath),
    __SUPABASE_URL__: JSON.stringify(sbUrl),
    __SUPABASE_ANON_KEY__: JSON.stringify(sbKey),
  },
});
writeFileSync(
  new URL('../dist/_routes.json', import.meta.url),
  JSON.stringify({
    version: 1,
    // 러닝톡 목록·글 페이지(worker/community.ts)도 함수로 — 검색엔진용 제목·구조화 데이터
    // 알림 메일 수신 거부(worker/alerts/unsubscribe.ts)도 함수로
    include: ['/r/*', '/en/r/*', '/cal/*', '/d/*', '/data.json', '/api/*', '/community', '/community/*', '/en/community', '/en/community/*', '/unsubscribe'],
    exclude: [],
  }),
);
console.log(`pages: _worker.js, _routes.json, 빌드 ${buildId}, 목록 ${listPath}, 전체 ${fullPath}, Supabase ${sbUrl ? '있음' : '없음(/api/admin/ga 는 500)'}`);
