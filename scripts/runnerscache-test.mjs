/**
 * '러너' 캐시·미리 부르기 확인: node scripts/runnerscache-test.mjs
 * src/lib/runnersCache.ts(가짜 시계·가짜 loader)와 src/lib/runners.ts 의 캐시 연결(가짜 supabase rpc / ?rmock 흉내 갈래)을 esbuild 로 임시 묶어 단언한다.
 */
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), 'runnerscache-test-'));
const out = join(tmp, 'rc.mjs');
await build({
  stdin: {
    contents: "export * from './src/lib/runnersCache.ts'; export * as R from './src/lib/runners.ts';",
    resolveDir: root,
    loader: 'ts',
  },
  outfile: out,
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  logLevel: 'error',
  define: { 'import.meta.env': '{"DEV":true}', __DATA_LIST_URL__: '"/d/x.json"' },
  plugins: [
    {
      name: 'fake-supabase',
      setup(b) {
        b.onResolve({ filter: /^@supabase\// }, (a) => ({ path: a.path, namespace: 'stub' }));
        b.onResolve({ filter: /^\.\/supabase$/ }, (a) => ({ path: a.path, namespace: 'fakesb' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const createClient = () => null;', loader: 'js' }));
        b.onLoad({ filter: /.*/, namespace: 'fakesb' }, () => ({
          contents: 'export const hasSupabase = true; export const supabase = { rpc: (...a) => globalThis.__rpc(...a), from: (...a) => globalThis.__from(...a) };',
          loader: 'js',
        }));
      },
    },
  ],
});
// 흉내 갈래가 쓰는 브라우저 값
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.location = { search: '', pathname: '/runners', href: 'http://x/runners' };
const m = await import(pathToFileURL(out).href);
rmSync(tmp, { recursive: true, force: true });
const { RunnersCache, FRESH_MS, R } = m;

let n = 0;
const test = async (name, fn) => {
  try {
    await fn();
    n++;
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const deferred = () => {
  let resolve, reject;
  const p = new Promise((a, b) => ((resolve = a), (reject = b)));
  return { p, resolve, reject };
};

/* ── RunnersCache ── */

await test('신선하면 loader 를 다시 부르지 않고, 5분이 되는 순간 만료', async () => {
  let t = 1000;
  const c = new RunnersCache({ now: () => t });
  let calls = 0;
  const load = async () => ++calls;
  assert.equal(await c.get('a', load), 1);
  assert.equal(c.peek('a'), 1);
  t += FRESH_MS - 1;
  assert.equal(await c.get('a', load), 1);
  assert.equal(calls, 1);
  t += 1; // 정확히 5분
  assert.equal(c.peek('a'), undefined);
  assert.equal(await c.get('a', load), 2);
});

await test('진행 중인 같은 키는 loader 1번만 (force 여도 합친다)', async () => {
  const c = new RunnersCache();
  const d = deferred();
  let calls = 0;
  const load = () => (calls++, d.p);
  const a = c.get('k', load);
  const b = c.get('k', load);
  const f = c.get('k', load, { force: true });
  d.resolve('v');
  assert.deepEqual(await Promise.all([a, b, f]), ['v', 'v', 'v']);
  assert.equal(calls, 1);
});

await test('force 는 신선해도 다시 부르고 새 값을 저장', async () => {
  const c = new RunnersCache();
  let calls = 0;
  const load = async () => ++calls;
  await c.get('k', load);
  assert.equal(await c.get('k', load, { force: true }), 2);
  assert.equal(c.peek('k'), 2);
});

await test('실패는 저장하지 않고 다음엔 다시 부른다', async () => {
  const c = new RunnersCache();
  let calls = 0;
  await assert.rejects(c.get('k', async () => (calls++, Promise.reject(new Error('x')))), /x/);
  assert.equal(c.peek('k'), undefined);
  assert.equal(await c.get('k', async () => (calls++, 'ok')), 'ok');
  assert.equal(calls, 2);
});

await test('invalidate 는 접두사만 지우고, 진행 중이던 요청의 늦은 결과는 저장하지 않는다', async () => {
  const c = new RunnersCache();
  await c.get('me:u1:a', async () => 1);
  await c.get('rank:x', async () => 2);
  const d = deferred();
  const late = c.get('me:u1:b', () => d.p);
  c.invalidate('me:');
  assert.equal(c.peek('me:u1:a'), undefined);
  assert.equal(c.peek('rank:x'), 2);
  d.resolve('옛값');
  assert.equal(await late, '옛값'); // 부른 쪽엔 돌려주되
  assert.equal(c.peek('me:u1:b'), undefined); // 캐시엔 안 남는다
  assert.equal(await c.get('me:u1:b', async () => '새값'), '새값');
});

await test('prefetch: 동시 2 제한, 순서대로, 끝나면 다음', async () => {
  const c = new RunnersCache();
  const ds = [0, 1, 2, 3].map(deferred);
  const started = [];
  [0, 1, 2, 3].forEach((i) => c.prefetch(`k${i}`, () => (started.push(i), ds[i].p)));
  assert.deepEqual(started, [0, 1]);
  ds[0].resolve(0);
  await tick();
  assert.deepEqual(started, [0, 1, 2]);
  ds[1].resolve(1);
  ds[2].resolve(2);
  await tick();
  assert.deepEqual(started, [0, 1, 2, 3]);
  ds[3].resolve(3);
  await tick();
  assert.equal(c.peek('k3'), 3);
});

await test('prefetch: 최대 8번, 이미 캐시·진행 중·대기 중인 키는 건너뛰고 횟수에 안 센다', async () => {
  const c = new RunnersCache();
  await c.get('cached', async () => 1);
  assert.equal(c.prefetch('cached', async () => 2), false);
  const d = deferred();
  c.prefetch('a', () => d.p);
  assert.equal(c.prefetch('a', () => d.p), false); // 진행 중
  c.prefetch('b', () => d.p);
  c.prefetch('c', () => d.p);
  assert.equal(c.prefetch('c', () => d.p), false); // 대기 중
  let ok = 3;
  for (let i = 0; i < 10; i++) if (c.prefetch(`z${i}`, () => d.p)) ok++;
  assert.equal(ok, 8);
  assert.equal(c.prefetch('more', async () => 1), false);
  d.resolve(1);
});

await test('prefetch 실패는 조용하고 다음 대기열은 계속 나간다', async () => {
  const c = new RunnersCache({ maxConcurrent: 1 });
  c.prefetch('bad', () => Promise.reject(new Error('no')));
  c.prefetch('good', async () => 'g');
  await tick();
  await tick();
  assert.equal(c.peek('good'), 'g');
  assert.equal(c.peek('bad'), undefined);
});

await test('cancelPrefetch 는 대기 중인 것만 취소하고 횟수를 돌려준다', async () => {
  const c = new RunnersCache({ maxJobs: 3 });
  const d = deferred();
  const started = [];
  for (const k of ['a', 'b', 'c']) c.prefetch(k, () => (started.push(k), d.p));
  assert.deepEqual(started, ['a', 'b']);
  c.cancelPrefetch();
  d.resolve(1);
  await tick();
  assert.deepEqual(started, ['a', 'b']); // c 는 안 나감
  assert.equal(c.peek('a'), 1);
  assert.equal(c.prefetch('c2', async () => 1), true); // 취소한 1번이 돌아와 남은 횟수 있음
});

await test('prefetch 중인 키를 get 하면 같은 요청을 쓴다', async () => {
  const c = new RunnersCache();
  const d = deferred();
  let calls = 0;
  c.prefetch('k', () => (calls++, d.p));
  const g = c.get('k', () => (calls++, d.p));
  d.resolve('v');
  assert.equal(await g, 'v');
  assert.equal(calls, 1);
});

/* ── runners.ts 연결 (가짜 supabase) ── */

const calls = [];
let serverProfile = { show_in_ranking: true, birth_year: 1985, gender: 'M', province: 'seoul' };
const rankRow = (n) => ({ rank: String(n), runner_id: `r${n}`, nickname: `n${n}`, province: null, decade: '40', gender: 'M', finish_sec: '9000', age_graded: null, verified: true, race_id: 'x', distance: 'full', year: '2025' });
globalThis.__rpc = async (name, args) => {
  calls.push({ name, args });
  await tick();
  if (name === 'public_ranking') return { data: [rankRow(1)], error: null };
  if (name === 'set_ranking_profile') serverProfile = { show_in_ranking: args.p_show, birth_year: args.p_birth_year, gender: args.p_gender, province: args.p_province };
  if (name === 'my_ranking_profile') return { data: [serverProfile], error: null };
  return { data: [], error: null };
};
const countRank = () => calls.filter((c) => c.name === 'public_ranking').length;
const Q = (distance, verifiedOnly = true, gender = null, decade = null) => ({ distance, gender, decade, verifiedOnly });

await test('fetchPublicRanking: 같은 조건은 rpc 1번, peek 로 즉시, 조건이 다르면 따로', async () => {
  assert.equal(R.peekPublicRanking(Q('full')), undefined);
  const a = await R.fetchPublicRanking(Q('full'));
  assert.equal(a[0].rank, 1); // 숫자로 바뀐 값
  const b = await R.fetchPublicRanking(Q('full'));
  assert.equal(a, b);
  assert.equal(R.peekPublicRanking(Q('full')), a);
  assert.equal(countRank(), 1);
  await R.fetchPublicRanking(Q('full', false));
  await R.fetchPublicRanking(Q('full', true, 'M'));
  assert.equal(countRank(), 3);
});

await test('prefetchRankingDefaults: 현재 조건·이미 캐시된 것 제외, 같은 verifiedOnly 먼저·풀→하프→10km→종합', async () => {
  const before = calls.length;
  R.prefetchRankingDefaults(Q('full')); // full/true·full/false 는 이미 캐시, full/true/M 은 대상이 아님
  for (let i = 0; i < 20; i++) await tick();
  const got = calls.slice(before).filter((c) => c.name === 'public_ranking').map((c) => `${c.args.p_distance}/${c.args.p_verified_only}/${c.args.p_gender}/${c.args.p_decade}`);
  assert.deepEqual(got, ['half/true/null/null', '10k/true/null/null', 'all/true/null/null', 'half/false/null/null', '10k/false/null/null', 'all/false/null/null']);
  const again = calls.length;
  R.prefetchRankingDefaults(Q('full'));
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(calls.length, again); // 두 번 불러도 중복 없음
});

await test('prefetchRankingDefaults: 성별·나이대가 있는 현재 조건도 8개 조합 중 이미 받은 것은 다시 안 부른다', async () => {
  const before = calls.length;
  R.prefetchRankingDefaults(Q('half', false, 'F', 30));
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(calls.length, before); // 8개 모두 이미 캐시 (한도 8번은 위 RunnersCache 시험에서 확인)
});

await test('내 기록은 사용자 id 로 키가 갈린다 · setRunnersUser 는 me: 만 비운다', async () => {
  // 사용자를 아직 모르면 캐시를 거치지 않는다
  await R.getMyRankingProfile();
  await R.getMyRankingProfile();
  assert.equal(calls.filter((c) => c.name === 'my_ranking_profile').length, 2);
  assert.equal(R.peekMyRankingProfile(), undefined);

  R.setRunnersUser('u1');
  const p1 = await R.getMyRankingProfile();
  assert.equal(R.peekMyRankingProfile(), p1); // 바로 보이기
  await R.getMyRankingProfile(); // 언제나 뒤에서 새로고침
  assert.equal(calls.filter((c) => c.name === 'my_ranking_profile').length, 4);

  const rankCached = R.peekPublicRanking(Q('full'));
  R.setRunnersUser('u1'); // 같은 사용자 → 그대로
  assert.ok(R.peekMyRankingProfile());
  R.setRunnersUser('u2'); // 계정 전환
  assert.equal(R.peekMyRankingProfile(), undefined); // 다른 사람 값이 안 보인다
  assert.equal(R.peekPublicRanking(Q('full')), rankCached); // 공개 캐시는 유지
  await R.getMyRankingProfile();
  R.setRunnersUser(null); // 로그아웃
  assert.equal(R.peekMyRankingProfile(), undefined);
  assert.ok(R.peekPublicRanking(Q('full')));
});

await test('saveMyRankingProfile: 무효화 뒤에 다시 읽어 새 값을 돌려주고 공개 순위 캐시도 비운다', async () => {
  R.setRunnersUser('u3');
  const old = await R.getMyRankingProfile();
  assert.ok(R.peekPublicRanking(Q('full')));
  const saved = await R.saveMyRankingProfile({ show_in_ranking: false, birth_year: 1990, gender: 'F', province: null });
  assert.notEqual(saved, old);
  assert.deepEqual(saved, { show_in_ranking: false, birth_year: 1990, gender: 'F', province: null }); // 캐시된 옛 값이 아니라 저장한 값
  assert.equal(old.birth_year, 1985);
  assert.equal(calls.at(-1).name, 'my_ranking_profile');
  assert.ok(calls.some((c) => c.name === 'set_ranking_profile'));
  assert.equal(R.peekPublicRanking(Q('full')), undefined);
});

await test('setResultUrl: 성공하면 내 기록·순위 캐시를 비운다', async () => {
  await R.fetchPublicRanking(Q('full'));
  assert.ok(R.peekPublicRanking(Q('full')));
  await R.setResultUrl('seoul-a', 'https://example.com/x');
  assert.equal(R.peekPublicRanking(Q('full')), undefined);
});

await test('rpc 실패는 캐시에 남지 않는다', async () => {
  const keep = globalThis.__rpc;
  globalThis.__rpc = async () => ({ data: null, error: { code: '500', message: 'boom' } });
  await assert.rejects(R.fetchPublicRegionShare(7), /boom/);
  globalThis.__rpc = async () => ({ data: [{ scope: 'kr', region: 'KR-11', pct: '5', prev_pct: null }], error: null });
  const rows = await R.fetchPublicRegionShare(7);
  assert.equal(rows[0].pct, 5);
  assert.equal(R.peekPublicRegionShare(7), rows);
  globalThis.__rpc = keep;
});

/* ── ?rmock 갈래 ── */

globalThis.location = { search: '?rmock&rdelay=0', pathname: '/runners', href: 'http://x/runners?rmock' };
await test('?rmock: 별도 캐시 — 진짜 값과 섞이지 않고, 캐시 적중이면 mock 을 다시 부르지 않는다', async () => {
  const a = await R.fetchPublicRanking(Q('full'));
  assert.ok(a.length > 0 && a[0].nickname.startsWith('러너'));
  assert.equal(R.peekPublicRanking(Q('full')), a);
  const rpcBefore = calls.length;
  await R.fetchPublicRanking(Q('full'));
  assert.equal(calls.length, rpcBefore); // supabase 는 안 부른다
  globalThis.location.search = '';
  assert.notEqual(R.peekPublicRanking(Q('full')), a); // 진짜 쪽 캐시는 따로 (위에서 비웠다)
  globalThis.location.search = '?rmock&rdelay=0';
});

await test('?rmock&rdelay: 캐시 미스엔 지연이 붙고 적중엔 안 붙는다', async () => {
  globalThis.location.search = '?rmock&rdelay=120';
  let t0 = Date.now();
  await R.fetchPublicRegionShare(30);
  assert.ok(Date.now() - t0 >= 120 + 100, `미스는 느려야 한다 (${Date.now() - t0}ms)`); // mock 자체 150ms + 120
  t0 = Date.now();
  await R.fetchPublicRegionShare(30);
  assert.ok(Date.now() - t0 < 30, '적중은 즉시');
  globalThis.location.search = '?rmock&rdelay=0';
});

await test('?rmock: 저장하면 다시 읽은 값이 새 값', async () => {
  R.setRunnersUser('m1');
  const first = await R.getMyRankingProfile();
  const saved = await R.saveMyRankingProfile({ ...first, show_in_ranking: !first.show_in_ranking });
  assert.equal(saved.show_in_ranking, !first.show_in_ranking);
  assert.equal(R.peekMyRankingProfile(), saved);
});

console.log(`runnerscache-test: ${n} passed`);
