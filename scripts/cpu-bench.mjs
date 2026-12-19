/**
 * 워커 경로별 CPU 시간 측정 (로컬 node). Cloudflare 실측이 아니라 '같은 코드가 요청 하나에 쓰는 CPU' 비교용이다.
 *
 *   node scripts/cpu-bench.mjs --label before --worker /tmp/cpu-main/dist/_worker.js --dist /tmp/cpu-main/dist
 *   node scripts/cpu-bench.mjs --label after                      (기본: 이 저장소 dist/_worker.js)
 *   → .duo-data/cpu-<label>.md 를 쓴다 (--out 으로 바꿀 수 있음). --warm N (기본 30) --cold N (기본 3)
 *
 * 방법: dist 의 정적 파일을 읽는 가짜 env.ASSETS 로 dist/_worker.js 의 fetch 를 직접 부른다.
 *  - 콜드: 번들을 새로 불러온 직후(메모리 캐시 비어 있음) 첫 요청 — 워커 새 인스턴스·캐시 만료 직후 요청과 같다. N 번 평균.
 *  - 웜: 같은 인스턴스에서 대회 20개를 돌려 가며 N 번 — 평균·최대.
 *  - CPU = process.cpuUsage() 차이(user+system). HTMLRewriter 는 workerd 안에서 네이티브로 도는 부분이라 여기선 통과만 시키는
 *    가짜(HTML 문자열 만들기·JSON 파싱·정렬 같은 JS 쪽만 잰다). 그래서 절대값은 실제와 다르고 전/후 비교용이다.
 *  - _routes.json 에 안 걸리는 경로(/, /runners, /sitemap.xml …)는 워커를 안 타므로 '워커 밖'으로 표시하고 파일 크기만 적는다.
 */
import { readFileSync, readdirSync, existsSync, writeFileSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const root = new URL('../', import.meta.url).pathname;
const label = arg('label', 'after');
const dist = resolve(arg('dist', join(root, 'dist')));
const workerPath = resolve(arg('worker', join(dist, '_worker.js')));
const out = arg('out', join(root, `.duo-data/cpu-${label}.md`));
const WARM = Number(arg('warm', 30));
const COLD = Number(arg('cold', 3));

// ---- 가짜 workerd 전역 ----
globalThis.HTMLRewriter = class {
  on() {
    return this;
  }
  transform(res) {
    return res;
  }
};

const BASE = 'https://marathon82.com';
function assetFile(pathname) {
  let p = decodeURIComponent(pathname);
  if (p.endsWith('/')) p += 'index.html';
  let f = join(dist, p);
  if (!existsSync(f) && existsSync(f + '.html')) f += '.html';
  else if (!existsSync(f) && existsSync(join(f, 'index.html'))) f = join(f, 'index.html');
  return existsSync(f) && statSync(f).isFile() ? f : null;
}
// 디스크 읽기는 CPU 가 아니라 가짜 ASSETS 의 몫이라 파일을 한 번 읽어 두고 쓴다 (전/후 같은 조건)
const fileCache = new Map();
const env = {
  ASSETS: {
    async fetch(req) {
      const u = new URL(typeof req === 'string' ? req : req.url);
      const f = assetFile(u.pathname);
      if (!f) return new Response('Not found', { status: 404 });
      // HTML(779KB 첫 화면)은 workerd 에서 스트림으로 흘려 보내는 값이라 여기선 앞 8KB 만 준다 (복사 비용이 워커 CPU 로 잡히지 않게. 전/후 같은 조건)
      if (!fileCache.has(f)) fileCache.set(f, f.endsWith('.html') ? readFileSync(f).subarray(0, 8192) : readFileSync(f));
      return new Response(fileCache.get(f), { headers: { 'Content-Type': f.endsWith('.json') ? 'application/json' : f.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' } });
    },
  },
  VAPID_PUBLIC_KEY: 'B' + 'x'.repeat(86),
};

// ---- 대회 샘플 20개 (전체에서 고르게 + 취소·예상·해외·영문명 없음 포함) ----
const readdirDist = (d) => (existsSync(join(dist, d)) ? readdirSync(join(dist, d)) : []);
const listPath = readdirDist('d').find((f) => /^[0-9a-f]{16}\.json$/.test(f));
const list = JSON.parse(readFileSync(join(dist, 'd', listPath), 'utf8')).races;
const pick = new Map();
const add = (r) => r && pick.size < 20 && !pick.has(r.id) && pick.set(r.id, r);
add(list.find((r) => /^\[(취소|중단)\]/.test(r.notes_ko ?? '')));
add(list.find((r) => r.date_confidence === 'expected'));
add(list.find((r) => !r.name_en));
add(list.find((r) => r.country_code === 'US'));
add(list.find((r) => r.country_code === 'KR'));
for (let i = 0; pick.size < 20; i += Math.floor(list.length / 23)) add(list[i % list.length]);
const ids = [...pick.keys()];

const routes = JSON.parse(readFileSync(join(dist, '_routes.json'), 'utf8'));
const inWorker = (p) => {
  const hit = (pat) => (pat.endsWith('/*') || pat.endsWith('*') ? p.startsWith(pat.replace(/\*$/, '')) || p === pat.replace(/\/\*$/, '') : p === pat);
  return routes.include.some(hit) && !(routes.exclude ?? []).some(hit);
};

const SAME = { Referer: `${BASE}/`, 'Sec-Fetch-Site': 'same-origin' };
const listUrl = `/d/${listPath}`;
const mk = (path, headers = {}) => new Request(BASE + path, { headers });
const cases = [
  { name: '/r/<id> (한국어 대회 상세)', paths: ids.map((i) => `/r/${i}`) },
  { name: '/en/r/<id> (영어 대회 상세)', paths: ids.map((i) => `/en/r/${i}`) },
  { name: '/r/<id>.json (앱이 받는 상세)', paths: ids.map((i) => `/r/${i}.json`), headers: SAME },
  { name: '/cal/<id>.ics (비로그인 → 거절)', paths: ids.map((i) => `/cal/${i}.ics`) },
  { name: '/r/<없는 id> (404 페이지)', paths: ['/r/no-such-race-xyz'] },
  { name: '/r/<id>/ (끝 슬래시 301)', paths: [`/r/${ids[0]}/`] },
  { name: `/d/<목록>.json (같은 사이트)`, paths: [listUrl], headers: SAME },
  { name: '/d/f-…json (전체 파일, 늘 404)', paths: [(readdirDist('d').find((f) => f.startsWith('f-')) && `/d/${readdirDist('d').find((f) => f.startsWith('f-'))}`) || '/d/f-x.json'], headers: SAME },
  { name: '/api/push/key', paths: ['/api/push/key'] },
  { name: '/api/<없음> (404 JSON)', paths: ['/api/nope'] },
  { name: '/data.json (404)', paths: ['/data.json'] },
  { name: '/community (러닝톡 목록, 네트워크 실패 경로)', paths: ['/community'], headers: {} },
  { name: '/', paths: ['/'], file: true },
  { name: '/en/', paths: ['/en/'], file: true },
  { name: '/runners', paths: ['/runners'], file: true },
  { name: '/thanks', paths: ['/thanks'], file: true },
  { name: '/terms', paths: ['/terms'], file: true },
  { name: '/sitemap.xml', paths: ['/sitemap.xml'], file: true },
  { name: '/robots.txt', paths: ['/robots.txt'], file: true },
];

const cpu = () => {
  const u = process.cpuUsage();
  return (u.user + u.system) / 1000;
};
async function once(w, path, headers) {
  const c0 = cpu();
  const res = await w.default.fetch(mk(path, headers), env, { waitUntil() {} });
  await res.arrayBuffer();
  return { ms: cpu() - c0, status: res.status };
}
const load = (n) => import(`${pathToFileURL(workerPath).href}?i=${n}`);
const stat = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return { mean: a.reduce((x, y) => x + y, 0) / a.length, med: s[Math.floor(s.length / 2)], max: s.at(-1), p95: s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] };
};
const f = (n) => (n < 10 ? n.toFixed(2) : n.toFixed(1));

// 시작 전에 한 번 데워서 JIT·모듈 로딩 비용이 첫 측정에 섞이지 않게
await once(await load('warmup'), '/api/nope', {});

const rows = [];
let seq = 0;
for (const c of cases) {
  const p0 = c.paths[0].split('?')[0];
  if (!inWorker(p0)) {
    const f0 = assetFile(p0) ?? assetFile(p0 + '/');
    const raw = f0 ? readFileSync(f0) : Buffer.alloc(0);
    rows.push({ name: c.name, where: '워커 밖(정적)', note: f0 ? `${(raw.length / 1024).toFixed(0)}KB, gzip ${(gzipSync(raw).length / 1024).toFixed(0)}KB` : '파일 없음' });
    continue;
  }
  const headers = c.headers ?? {};
  // 콜드: 새 인스턴스의 첫 요청
  const cold = [];
  let status = 0;
  for (let k = 0; k < COLD; k++) {
    const w = await load(`${label}-${seq++}`);
    const r = await once(w, c.paths[k % c.paths.length], headers);
    cold.push(r.ms);
    status = r.status;
  }
  // 웜: 한 인스턴스에서 돌려 가며
  const w = await load(`${label}-${seq++}`);
  await once(w, c.paths[0], headers);
  const warm = [];
  for (let k = 0; k < WARM; k++) warm.push((await once(w, c.paths[k % c.paths.length], headers)).ms);
  rows.push({ name: c.name, where: '워커', status, cold: stat(cold), warm: stat(warm), n: c.paths.length });
}

const lines = [];
lines.push(`# 워커 CPU 측정 — ${label}`);
lines.push('');
lines.push(`- 측정 시각 ${new Date().toISOString()} · node ${process.version} · ${process.platform}/${process.arch}`);
lines.push(`- 워커 ${workerPath} · dist ${dist} · 대회 ${list.length}개 · 콜드 ${COLD}회 평균 / 웜 ${WARM}회(대회 ${ids.length}개 돌려가며)`);
lines.push('- CPU ms = process.cpuUsage 차이(user+system). **Cloudflare 실측이 아님**: HTMLRewriter 는 가짜(통과)라 워커 안 JS 쪽(JSON 파싱·문자열 만들기·정렬)만 잰다. 전/후 비교용.');
lines.push('- 콜드 = 번들을 새로 불러온 직후 첫 요청(메모리 캐시 비어 있음, 새 인스턴스·옛 캐시 만료와 같은 상황). 한도는 요청당 CPU 10ms(무료).');
lines.push('');
lines.push('| 경로 | 워커? | 상태 | 콜드 평균 ms | 웜 평균 ms | 웜 중앙값 ms | 웜 최대 ms |');
lines.push('|---|---|---|---|---|---|---|');
for (const r of rows) {
  if (r.where !== '워커') lines.push(`| ${r.name} | ${r.where} | — | — | — | — | ${r.note} |`);
  else lines.push(`| ${r.name} | 워커 | ${r.status} | ${f(r.cold.mean)}${r.cold.mean > 10 ? ' ⚠' : ''} | ${f(r.warm.mean)} | ${f(r.warm.med)} | ${f(r.warm.max)} |`);
}
lines.push('');
writeFileSync(out, lines.join('\n'));
console.log(lines.join('\n'));
console.log(`\n→ ${out}`);
