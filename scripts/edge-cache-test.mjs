/**
 * 엣지 응답 캐시(worker/edgeCache.ts) 단위 테스트: node scripts/edge-cache-test.mjs
 * worker/edgeCache.ts 를 esbuild 로 임시 묶어 import 하고, siteFetch·caches.default 는 가짜(Map)를 넣는다.
 * 확인: 개인·회원·관리자·데이터 요청은 캐시를 안 거치고 저장도 안 됨 / 공개 대회 페이지는 두 번째부터 적중 /
 * 빌드 ID 가 다르면 미적중 / 저장 조건(200·404 + public max-age) / 캐시가 없거나 고장 나도 원본 응답이 나감.
 */
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), 'edge-cache-test-'));
let mod;
try {
  const out = join(tmp, 'edgeCache.mjs');
  await build({
    entryPoints: [join(root, 'worker/edgeCache.ts')],
    outfile: out,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    logLevel: 'error',
    define: { __BUILD_ID__: JSON.stringify('build-a'), __LIST_PATH__: '""', __FULL_PATH__: '""', __SUPABASE_URL__: '""', __SUPABASE_ANON_KEY__: '""' },
  });
  mod = await import(pathToFileURL(out).href);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
const { cachedSiteFetch, isCacheable, isStorable, cacheKey, BUILD_ID } = mod;

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? ' → ' + detail : ''}`);
};

/** 가짜 caches.default: 키 URL 로 Map 에 본문·상태·헤더를 저장 */
function fakeCache() {
  const store = new Map();
  return {
    store,
    puts: 0,
    async match(req) {
      const e = store.get(req.url);
      return e ? new Response(e.body, { status: e.status, headers: e.headers }) : undefined;
    },
    async put(req, res) {
      this.puts++;
      store.set(req.url, { body: await res.text(), status: res.status, headers: [...res.headers] });
    },
  };
}
/** 가짜 siteFetch: 호출 횟수를 세고, 경로별로 정한 응답을 낸다 */
function fakeOrigin(make) {
  const f = async (req) => {
    f.calls++;
    return make(req);
  };
  f.calls = 0;
  return f;
}
const PAGE = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=600', 'X-Frame-Options': 'DENY' };
const page = (body = '<html>race</html>', status = 200, headers = PAGE) => new Response(body, { status, headers });
const ctxOf = () => {
  const waits = [];
  return { waits, waitUntil: (p) => waits.push(p), done: () => Promise.all(waits) };
};
const req = (path, init = {}) => new Request(`https://marathon82.com${path}`, init);
const env = {};

check('빌드 ID 는 define 값', BUILD_ID === 'build-a', BUILD_ID);

// ── isCacheable ──
for (const p of ['/r/seoul-marathon-2027', '/en/r/seoul-marathon-2027', '/community', '/en/community', '/community/00000000-0000-4000-8000-000000000001'])
  check(`캐시 대상: GET ${p}`, isCacheable(req(p)));
for (const p of [
  '/api/community',
  '/api/visit',
  '/api/push/key',
  '/api/admin/ga',
  '/api/admin/thanks-mail',
  '/cal/seoul-marathon-2027.ics',
  '/cal/u/abc.ics',
  '/unsubscribe',
  '/d/e73e617ea87e3f27.json',
  '/r/seoul-marathon-2027.json',
  '/data.json',
  '/r/seoul-marathon-2027/',
  '/community/',
  '/',
  '/sitemap.xml',
])
  check(`캐시 안 함: GET ${p}`, !isCacheable(req(p)));
check('캐시 안 함: 쿠키 있음', !isCacheable(req('/r/x1', { headers: { Cookie: '_ga=1' } })));
check('캐시 안 함: Authorization 있음', !isCacheable(req('/r/x1', { headers: { Authorization: 'Bearer t' } })));
check('캐시 안 함: Range 있음', !isCacheable(req('/r/x1', { headers: { Range: 'bytes=0-10' } })));
check('캐시 안 함: POST', !isCacheable(req('/r/x1', { method: 'POST', body: 'a' })));
check('캐시 안 함: HEAD', !isCacheable(req('/r/x1', { method: 'HEAD' })));

// ── isStorable ──
check('저장: 200 public max-age=600', isStorable(page()));
check('저장: 없는 대회 404 public max-age=600', isStorable(page('nf', 404)));
check('저장 안 함: 404 private, no-store', !isStorable(page('Not found', 404, { 'Cache-Control': 'private, no-store' })));
check('저장 안 함: 500', !isStorable(page('err', 500)));
check('저장 안 함: 301', !isStorable(new Response(null, { status: 301, headers: { Location: 'https://marathon82.com/r/x1', 'Cache-Control': 'public, max-age=600' } })));
check('저장 안 함: Set-Cookie', !isStorable(page('x', 200, { ...PAGE, 'Set-Cookie': 'a=1' })));
check('저장 안 함: Vary: *', !isStorable(page('x', 200, { ...PAGE, Vary: '*' })));
check('저장 안 함: Cache-Control 없음', !isStorable(new Response('x')));
check('저장 안 함: public, max-age=0, must-revalidate', !isStorable(page('x', 200, { 'Cache-Control': 'public, max-age=0, must-revalidate' })));
check('저장 안 함: private, max-age=300', !isStorable(page('x', 200, { 'Cache-Control': 'private, max-age=300' })));

// ── 캐시 키 ──
check('키에 빌드 ID·호스트·경로·쿼리', cacheKey(req('/r/x1?a=1'), 'b1').url === 'https://cache.internal/b1/marathon82.com/r/x1?a=1', cacheKey(req('/r/x1?a=1'), 'b1').url);
check('호스트가 다르면 키가 다름', cacheKey(new Request('https://marathoncalendar.pages.dev/r/x1')).url !== cacheKey(req('/r/x1')).url);

// ── 적중 흐름 ──
{
  const cache = fakeCache();
  const origin = fakeOrigin(() => page('<html>race x1</html>'));
  const c1 = ctxOf();
  const r1 = await cachedSiteFetch(req('/r/x1'), env, c1, { fetch: origin, cache });
  const t1 = await r1.text();
  await c1.done();
  const r2 = await cachedSiteFetch(req('/r/x1'), env, ctxOf(), { fetch: origin, cache });
  const t2 = await r2.text();
  check('/r/<id> 두 번째 요청은 적중 (원본 1회)', origin.calls === 1 && cache.puts === 1, `calls=${origin.calls} puts=${cache.puts}`);
  check('적중 응답 본문·상태·헤더가 원본과 같음', t1 === t2 && r2.status === 200 && r2.headers.get('Cache-Control') === 'public, max-age=600' && r2.headers.get('X-Frame-Options') === 'DENY' && r2.headers.get('Content-Type') === PAGE['Content-Type'], `${t2} ${[...r2.headers]}`);
  check('첫 응답 헤더는 원본 그대로 (s-maxage 등 추가 없음)', r1.headers.get('Cache-Control') === 'public, max-age=600');
  await cachedSiteFetch(req('/r/x1'), env, ctxOf(), { fetch: origin, cache, buildId: 'build-b' });
  check('빌드 ID 가 다르면 미적중 (원본 다시 호출)', origin.calls === 2, `calls=${origin.calls}`);
  const ctxless = await cachedSiteFetch(req('/en/r/x2'), env, undefined, { fetch: origin, cache });
  await ctxless.text();
  check('ctx 없으면 await 로 저장', cache.store.has(cacheKey(req('/en/r/x2')).url));
}
{
  const cache = fakeCache();
  const origin = fakeOrigin(() => page('<html>nf</html>', 404));
  await (await cachedSiteFetch(req('/r/zz'), env, undefined, { fetch: origin, cache })).text();
  const r = await cachedSiteFetch(req('/r/zz'), env, undefined, { fetch: origin, cache });
  check('없는 대회 404(public) 는 저장·적중, 상태 404 유지', origin.calls === 1 && r.status === 404, `calls=${origin.calls} status=${r.status}`);
}

// ── 캐시하면 안 되는 요청: 원본으로 통과, 저장 0 ──
{
  const cache = fakeCache();
  const origin = fakeOrigin(() => page('<html>x</html>', 200, { 'Cache-Control': 'public, max-age=600' }));
  const cases = [
    ['쿠키', () => req('/r/x1', { headers: { Cookie: 'sb=1' } })],
    ['Authorization', () => req('/r/x1', { headers: { Authorization: 'Bearer t' } })],
    ['Range', () => req('/r/x1', { headers: { Range: 'bytes=0-1' } })],
    ['POST', () => req('/r/x1', { method: 'POST', body: 'a' })],
    ['/api/community', () => req('/api/community')],
    ['/api/admin/ga', () => req('/api/admin/ga')],
    ['/api/visit', () => req('/api/visit')],
    ['/cal/<id>.ics', () => req('/cal/x1.ics')],
    ['/cal/u/<token>.ics', () => req('/cal/u/t.ics')],
    ['/unsubscribe', () => req('/unsubscribe?t=1')],
    ['/d/<list>.json', () => req('/d/e73e617ea87e3f27.json')],
    ['/r/<id>.json', () => req('/r/x1.json')],
  ];
  for (const [name, mk] of cases) {
    const before = origin.calls;
    for (let i = 0; i < 2; i++) await (await cachedSiteFetch(mk(), env, undefined, { fetch: origin, cache })).text();
    check(`${name}: 캐시 안 거침 (원본 매번 호출)`, origin.calls - before === 2, `calls=${origin.calls - before}`);
  }
  check('캐시하면 안 되는 요청은 하나도 저장 안 됨', cache.puts === 0 && cache.store.size === 0, `puts=${cache.puts}`);
}

// ── 저장하면 안 되는 응답 ──
for (const [name, mk] of [
  ['404 private, no-store', () => page('Not found', 404, { 'Cache-Control': 'private, no-store' })],
  ['500', () => page('err', 500)],
  ['301', () => new Response(null, { status: 301, headers: { Location: 'https://marathon82.com/r/x1' } })],
  ['Set-Cookie', () => page('x', 200, { ...PAGE, 'Set-Cookie': 'a=1' })],
]) {
  const cache = fakeCache();
  const origin = fakeOrigin(mk);
  const r = await cachedSiteFetch(req('/r/x1'), env, undefined, { fetch: origin, cache });
  await r.text();
  await (await cachedSiteFetch(req('/r/x1'), env, undefined, { fetch: origin, cache })).text();
  check(`${name} 응답은 저장 안 함`, cache.puts === 0 && origin.calls === 2, `puts=${cache.puts} calls=${origin.calls}`);
}

// ── 캐시가 없거나 고장 ──
{
  const origin = fakeOrigin(() => page('<html>ok</html>'));
  const r = await cachedSiteFetch(req('/r/x1'), env, undefined, { fetch: origin, cache: null });
  check('caches 없음 → 원본 응답', r.status === 200 && (await r.text()) === '<html>ok</html>');
  const broken = { match: async () => { throw new Error('match'); }, put: async () => { throw new Error('put'); } };
  const c = ctxOf();
  const r2 = await cachedSiteFetch(req('/r/x1'), env, c, { fetch: origin, cache: broken });
  await c.done();
  check('match·put 예외 → 원본 응답', r2.status === 200 && (await r2.text()) === '<html>ok</html>');
  const throwsSync = { match: async () => undefined, put: () => { throw new Error('sync'); } };
  const r3 = await cachedSiteFetch(req('/r/x1'), env, undefined, { fetch: origin, cache: throwsSync });
  check('put 이 바로 예외 → 원본 응답', r3.status === 200 && (await r3.text()) === '<html>ok</html>');
  const r4 = await cachedSiteFetch(req('/r/x1'), env, undefined, { fetch: origin });
  check('전역 caches 없는 node → 원본 응답', r4.status === 200 && (await r4.text()) === '<html>ok</html>');
}

console.log(`\n${pass} 통과, ${fail} 실패`);
process.exit(fail ? 1 : 0);
