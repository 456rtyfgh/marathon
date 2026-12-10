/**
 * 완주 배지 확인: node scripts/badges-test.mjs
 * src/lib/badges.ts 를 esbuild 로 임시 묶어 import 하고 단언한다.
 *  - 6대 메이저 id 가 public/data.json 에 실제로 있고 이름·나라가 맞는지 (근거 확인)
 *  - 국내 17개 시·도 · 6대 메이저 · 풀코스 10/50/100회 (participation_count 합산)
 */
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), 'badges-test-'));
const out = join(tmp, 'badges.mjs');
await build({
  stdin: { contents: "export * from './src/lib/badges.ts'; export { PROVINCES } from './src/lib/places.ts';", resolveDir: root, loader: 'ts' },
  outfile: out,
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  logLevel: 'error',
});
const { MAJORS, FULL_MILESTONES, computeBadges, fullCount, finishedProvinces, isFullRun, PROVINCES } = await import(pathToFileURL(out).href);
rmSync(tmp, { recursive: true, force: true });

let n = 0;
const test = (name, fn) => {
  try {
    fn();
    n++;
  } catch (e) {
    console.error(`✗ ${name}`);
    throw e;
  }
};
const run = (race_id, distance = '풀', distance_km = 42.195, participation_count = 1) => ({ race_id, distance, distance_km, participation_count });
const badge = (list, id) => list.find((b) => b.id === id);

// 시·도마다 가짜 국내 대회 하나 (city_ko 첫 글자로 시·도를 가른다)
const krRaces = PROVINCES.map((p, i) => ({ id: `kr-${i}`, city_ko: `${p.keys[0]} 어딘가`, country_code: 'KR' }));
const majorRaces = MAJORS.map((m) => ({ id: m.id, city_ko: m.name.ko, country_code: m.country }));
const races = [...krRaces, ...majorRaces, { id: 'unknown-city', city_ko: '', country_code: 'KR' }, { id: 'jp-other', city_ko: '오사카', country_code: 'JP' }];

test('메이저 6개 id 가 data.json 에 있고 이름·나라가 맞다', () => {
  const file = new URL('../public/data.json', import.meta.url);
  assert.ok(existsSync(file), 'public/data.json 없음');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const byId = new Map(data.races.map((r) => [r.id, r]));
  assert.deepEqual(MAJORS.map((m) => m.id), ['tokyo', 'boston', 'london', 'berlin', 'chicago', 'nyc']);
  const expectName = { tokyo: /도쿄 마라톤/, boston: /보스턴 마라톤/, london: /런던 마라톤/, berlin: /베를린 마라톤/, chicago: /시카고 마라톤/, nyc: /뉴욕 마라톤/ };
  for (const m of MAJORS) {
    const r = byId.get(m.id);
    assert.ok(r, `${m.id} 가 data.json 에 없다`);
    assert.equal(r.country_code, m.country, `${m.id} 나라`);
    assert.match(r.name_ko, expectName[m.id], `${m.id} 이름`);
    assert.ok((r.distances ?? []).includes('풀'), `${m.id} 풀코스`);
  }
});

test('기록이 없으면 받은 배지 없음, 진행도 0', () => {
  const b = computeBadges([], races);
  assert.equal(b.filter((x) => x.earned).length, 0);
  assert.deepEqual(badge(b, 'kr-all').progress, [0, 17]);
  assert.deepEqual(badge(b, 'majors-all').progress, [0, 6]);
  assert.deepEqual(badge(b, 'full-10').progress, [0, 10]);
  // 17 + 1, 6 + 1, 3
  assert.equal(b.length, 17 + 1 + 6 + 1 + FULL_MILESTONES.length);
});

test('17개 시·도: 16곳은 미완, 17곳이면 완료', () => {
  const runs16 = krRaces.slice(0, 16).map((r) => run(r.id, '10km', 10));
  let b = computeBadges(runs16, races);
  assert.equal(badge(b, 'kr-all').earned, false);
  assert.deepEqual(badge(b, 'kr-all').progress, [16, 17]);
  assert.equal(badge(b, `kr-${PROVINCES[0].id}`).earned, true);
  assert.equal(badge(b, `kr-${PROVINCES[16].id}`).earned, false);
  b = computeBadges([...runs16, run(krRaces[16].id, '하프', 21.0975)], races);
  assert.equal(badge(b, 'kr-all').earned, true);
});

test('시·도 판별: 광주(광역시)·서귀포(제주)·도시 없음·해외', () => {
  const extra = [
    { id: 'g', city_ko: '광주', country_code: 'KR' },
    { id: 's', city_ko: '서귀포', country_code: 'KR' },
    { id: 'gg', city_ko: '경기 광주', country_code: 'KR' },
  ];
  assert.deepEqual(finishedProvinces([run('g'), run('s'), run('gg'), run('unknown-city'), run('jp-other'), run('not-in-list')], [...races, ...extra]), ['gyeonggi', 'gwangju', 'jeju']);
});

test('6대 메이저: 5개면 미완, 6개면 완료 · 같은 대회 여러 번은 하나', () => {
  const five = MAJORS.slice(0, 5).map((m) => run(m.id, '풀', 42.195, 3));
  let b = computeBadges(five, races);
  assert.equal(badge(b, 'majors-all').earned, false);
  assert.deepEqual(badge(b, 'majors-all').progress, [5, 6]);
  assert.equal(badge(b, 'major-tokyo').earned, true);
  assert.equal(badge(b, 'major-nyc').earned, false);
  b = computeBadges([...five, run('nyc')], races);
  assert.equal(badge(b, 'majors-all').earned, true);
  // 메이저와 이름만 비슷한 대회는 세지 않는다
  b = computeBadges([run('boston-half', '하프', 21.0975), run('london-oh-marathon')], races);
  assert.equal(badge(b, 'majors-all').progress[0], 0);
});

test('풀코스 판별: km ±0.3, km 없으면 종목 이름', () => {
  assert.equal(isFullRun({ distance: null, distance_km: 42.195 }), true);
  assert.equal(isFullRun({ distance: null, distance_km: 42.4 }), true);
  assert.equal(isFullRun({ distance: null, distance_km: 41.8 }), false);
  assert.equal(isFullRun({ distance: '풀', distance_km: 21.0975 }), false); // km 가 있으면 km 를 본다
  assert.equal(isFullRun({ distance: '풀', distance_km: null }), true);
  assert.equal(isFullRun({ distance: 'Marathon', distance_km: null }), true);
  assert.equal(isFullRun({ distance: '하프', distance_km: null }), false);
  assert.equal(isFullRun({ distance: '50km', distance_km: 50 }), false);
});

test('풀코스 10/50/100회: participation_count 를 더한다', () => {
  const nine = [run('kr-0', '풀', 42.195, 4), run('kr-1', '풀', 42.195, 5), run('kr-2', '하프', 21.0975, 20)];
  assert.equal(fullCount(nine), 9);
  let b = computeBadges(nine, races);
  assert.equal(badge(b, 'full-10').earned, false);
  assert.deepEqual(badge(b, 'full-10').progress, [9, 10]);
  b = computeBadges([...nine, run('kr-3')], races);
  assert.equal(badge(b, 'full-10').earned, true);
  assert.deepEqual(badge(b, 'full-10').progress, [10, 10]);
  assert.equal(badge(b, 'full-50').earned, false);
  const many = [run('kr-0', '풀', 42.195, 99), run('kr-1', '풀', null, 1)];
  b = computeBadges(many, races);
  assert.equal(badge(b, 'full-50').earned, true);
  assert.equal(badge(b, 'full-100').earned, true);
  // 이상한 횟수(0·소수)는 1회 이상으로
  assert.equal(fullCount([run('a', '풀', 42.195, 0), run('b', '풀', 42.195, 2.4)]), 3);
});

test('배지 이름은 한/영 둘 다 있다', () => {
  for (const b of computeBadges([], races)) {
    assert.ok(b.label.ko && b.label.en, b.id);
    assert.notEqual(b.label.en, b.id, `${b.id} 영어 이름 빠짐`);
  }
});

console.log(`badges-test: ${n} 통과`);
