/**
 * '러너' 계산·흉내 데이터 확인: node scripts/runners-test.mjs
 * src/lib/runners.ts(완주 지도 계산·주소·링크 검사·지역 키)와 src/dev/runnersMock.ts(공개 규칙을 지키는지)를 esbuild 로 임시 묶어 단언한다.
 * Supabase 는 가짜 모듈로 바꾸고 import.meta.env 는 { DEV: false } 로 둔다(호출은 하지 않는다).
 */
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), 'runners-test-'));
const out = join(tmp, 'runners.mjs');
await build({
  stdin: {
    contents:
      "export * from './src/lib/runners.ts'; export * as mock from './src/dev/runnersMock.ts'; export { PROVINCES } from './src/lib/places.ts'; export { eligible, kstYear } from './src/lib/ranking.ts';",
    resolveDir: root,
    loader: 'ts',
  },
  outfile: out,
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  logLevel: 'error',
  define: { 'import.meta.env': '{"DEV":false}', __DATA_LIST_URL__: '"/d/x.json"' },
  plugins: [
    {
      name: 'stub-supabase',
      setup(b) {
        b.onResolve({ filter: /^@supabase\// }, (a) => ({ path: a.path, namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const createClient = () => null;', loader: 'js' }));
      },
    },
  ],
});
const m = await import(pathToFileURL(out).href);
rmSync(tmp, { recursive: true, force: true });
const { myRunStats, validResultUrl, provinceOfRegionKey, ISO_PROVINCE, isRunnersPath, tabFromSearch, countryLabel, PROVINCES, mock, eligible, kstYear } = m;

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

const races = [
  { id: 'seoul-a', city_ko: '서울', country_code: 'KR' },
  { id: 'seoul-b', city_ko: '서울 송파', country_code: 'KR' },
  { id: 'jeju-a', city_ko: '제주 서귀포', country_code: 'KR' },
  { id: 'nowhere-kr', city_ko: '', country_code: 'KR' },
  { id: 'tokyo', city_ko: '도쿄', country_code: 'JP' },
  { id: 'berlin', city_ko: '베를린', country_code: 'DE' },
];
const r = (race_id, distance, distance_km, participation_count = 1) => ({ race_id, distance, distance_km, participation_count });

await test('완주 수·총 거리는 participation_count 를 곱한다', () => {
  const s = myRunStats([r('seoul-a', '풀', 42.195, 3), r('seoul-b', '하프', 21.0975, 2), r('tokyo', '풀', 42.195)], races);
  assert.equal(s.finishes, 6);
  assert.equal(s.races, 3);
  assert.equal(s.totalKm, Math.round((42.195 * 3 + 21.0975 * 2 + 42.195) * 10) / 10);
});

await test('distance_km 가 없으면 종목 이름으로 km, 모르는 종목은 0 km 지만 완주로 센다', () => {
  const s = myRunStats([r('seoul-a', '10km', null), r('seoul-b', '건강달리기', null, 2)], races);
  assert.equal(s.totalKm, 10);
  assert.equal(s.finishes, 3);
});

await test('시·도 수·나라 수(한국 포함)·핀', () => {
  const s = myRunStats([r('seoul-a', '풀', 42.195, 2), r('seoul-b', '10km', 10), r('jeju-a', '풀', 42.195), r('nowhere-kr', '풀', 42.195), r('tokyo', '풀', 42.195), r('berlin', '풀', 42.195)], races);
  assert.equal(s.provinces, 2); // 서울·제주 (도시 없는 국내 대회는 시·도 핀 없음)
  assert.equal(s.countries, 3); // kr·jp·de
  const kr = s.pins.filter((p) => p.scope === 'kr');
  assert.deepEqual(kr.map((p) => [p.id, p.count]), [['seoul', 3], ['jeju', 1]]);
  const world = s.pins.filter((p) => p.scope === 'world');
  assert.deepEqual(world.map((p) => [p.id, p.count]), [['kr', 5], ['de', 1], ['jp', 1]]);
  assert.deepEqual(kr[0].raceIds, ['seoul-a', 'seoul-b']);
});

await test('대회 목록에 없는 id 는 핀 없이 수·거리만, 같은 대회 두 줄은 한 번만', () => {
  const s = myRunStats([r('gone', '풀', 42.195, 2), r('tokyo', '풀', 42.195), r('tokyo', '풀', 42.195, 5)], races);
  assert.equal(s.finishes, 3);
  assert.equal(s.races, 2);
  assert.equal(s.countries, 1);
});

await test('빈 기록', () => {
  const s = myRunStats([], races);
  assert.deepEqual([s.finishes, s.totalKm, s.provinces, s.countries, s.pins.length], [0, 0, 0, 0, 0]);
});

await test('공식 기록 링크 검사: https 만, 300자, 공백 없음, 빈 값은 지우기', () => {
  assert.equal(validResultUrl(''), true);
  assert.equal(validResultUrl('  '), true);
  assert.equal(validResultUrl('https://record.example.com/r?id=1'), true);
  assert.equal(validResultUrl('http://record.example.com/'), false);
  assert.equal(validResultUrl('javascript:alert(1)'), false);
  assert.equal(validResultUrl('https://localhost/x'), false);
  assert.equal(validResultUrl('https://a.com/ b'), false);
  assert.equal(validResultUrl('https://a.com/x"y'), false, 'DB 가 막는 글자(큰따옴표·< >·역슬래시)');
  assert.equal(validResultUrl('https://a.com/' + 'x'.repeat(300)), false);
});

await test('지역 키 KR-xx → 시·도 17개가 places.ts 의 시·도와 하나씩 맞는다', () => {
  const ids = Object.values(ISO_PROVINCE);
  assert.equal(ids.length, 17);
  assert.deepEqual([...ids].sort(), PROVINCES.map((p) => p.id).sort());
  assert.equal(provinceOfRegionKey('KR-11'), 'seoul');
  assert.equal(provinceOfRegionKey('KR-50'), 'jeju');
  assert.equal(provinceOfRegionKey('KR-99'), null);
  assert.equal(provinceOfRegionKey('KR'), null);
  assert.equal(provinceOfRegionKey('JP'), null);
});

await test('주소: /runners · /en/runners · ?tab=', () => {
  assert.equal(isRunnersPath('/runners'), true);
  assert.equal(isRunnersPath('/en/runners/'), true);
  assert.equal(isRunnersPath('/runners/x'), false);
  assert.equal(isRunnersPath('/community'), false);
  assert.equal(tabFromSearch('?tab=rank'), 'rank');
  assert.equal(tabFromSearch('?tab=settings'), 'settings');
  assert.equal(tabFromSearch('?tab=evil'), 'region');
  assert.equal(tabFromSearch(''), 'region');
});

await test('나라 이름 한/영', () => {
  assert.equal(countryLabel('JP', 'en'), 'Japan');
  assert.equal(countryLabel('jp', 'ko'), '일본');
});

/* ── 흉내 데이터가 공개 규칙을 지키는지 ─────────────────── */

await test('흉내 랭킹: 닉네임은 러너N, 공개 안 함·생년 없음·만 19세 미만·정지는 빠진다', async () => {
  for (const verifiedOnly of [true, false])
    for (const distance of ['full', 'half', '10k', 'all']) {
      const rows = await mock.mockPublicRanking({ distance, gender: null, decade: null, verifiedOnly }, 100);
      for (const x of rows) {
        assert.match(x.nickname, /^러너\d+$/);
        const i = Number(x.nickname.slice(2));
        assert.ok(i % 5 !== 0 && i !== 38 && i !== 39 && i !== 40, `${x.nickname} 은 공개되면 안 된다`);
        if (verifiedOnly) assert.equal(x.verified, true);
        if (distance === 'all') assert.ok(x.age_graded != null && x.gender != null);
        else assert.equal(x.distance, distance);
        assert.ok(x.decade >= 20);
        assert.equal('birth_year' in x, false);
      }
      // 러너당 1행, 순위는 오름차순
      assert.equal(new Set(rows.map((x) => x.runner_id)).size, rows.length);
      for (let i = 1; i < rows.length; i++) assert.ok(rows[i].rank >= rows[i - 1].rank);
    }
  // 러너7 의 풀 1:40 같은 이상 기록은 순위에 없다
  const all = await mock.mockPublicRanking({ distance: 'full', gender: null, decade: null, verifiedOnly: false }, 100);
  assert.ok(all.every((x) => x.finish_sec >= 7200));
  assert.ok(all.length > 5, '흉내 풀코스 순위가 너무 적다');
});

await test('흉내 많이 뛴 러너·러너 지도: 공개한 사람만, 정렬', async () => {
  const byCount = await mock.mockPublicRunners('count', 50);
  assert.ok(byCount.length > 10);
  for (let i = 1; i < byCount.length; i++) assert.ok(byCount[i].finish_count <= byCount[i - 1].finish_count);
  const byCountry = await mock.mockPublicRunners('countries', 50);
  for (let i = 1; i < byCountry.length; i++) assert.ok(byCountry[i].country_count <= byCountry[i - 1].country_count);
  assert.ok(byCount.every((x) => Number(x.nickname.slice(2)) % 5 !== 0));
  const map = await mock.mockRunnerMap(byCount[0].runner_id);
  assert.ok(map.length > 0);
  assert.equal('finish_sec' in map[0], false);
  // 공개 안 한 러너5 는 0행
  assert.deepEqual(await mock.mockRunnerMap('00000000-0000-4000-8000-000000000005'), []);
});

await test('흉내 지역 %: 국내 시·도 합·나라 합이 100% 근처, 건수 없음', async () => {
  for (const days of [7, 30]) {
    const rows = await mock.mockRegionShare(days);
    const kr = rows.filter((x) => x.scope === 'kr');
    const world = rows.filter((x) => x.scope === 'world');
    assert.equal(kr.length, 17);
    assert.ok(kr.every((x) => /^KR-\d{2}$/.test(x.region)));
    assert.ok(world.some((x) => x.region === 'KR') && world.every((x) => /^[A-Z]{2}$/.test(x.region)));
    assert.ok(Math.abs(kr.reduce((a, x) => a + x.pct, 0) - 100) < 1);
    assert.ok(Math.abs(world.reduce((a, x) => a + x.pct, 0) - 100) < 1);
    assert.ok(rows.every((x) => Object.keys(x).sort().join() === 'pct,prev_pct,region,scope'));
  }
});

await test('공개 규칙 (ranking.eligible): 올해 - 출생연도 ≥ 20', () => {
  const y = kstYear();
  assert.equal(eligible({ birthYear: y - 20, showInRanking: true, bannedUntil: null }), true);
  assert.equal(eligible({ birthYear: y - 19, showInRanking: true, bannedUntil: null }), false);
});

console.log(`runners-test: ${n} 통과`);
