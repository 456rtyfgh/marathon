/**
 * 순위 규칙(src/lib/ranking.ts) 확인: node scripts/ranking-test.mjs
 * 공개 조건(켬·생년·만 19세 규칙·정지), 이상 기록 제외, 종목 분류, 인증 필터, 러너당 1행, 종합(나이·성별 보정) 정렬.
 * 같은 규칙을 SQL 이 지키는지는 scripts/ranking-sql-test.mjs 가 본다.
 */
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), 'ranking-test-'));
const out = join(tmp, 'm.mjs');
await build({
  stdin: { contents: "export * from './src/lib/ranking.ts'; export * from './src/lib/ageGraded.ts';", resolveDir: root, loader: 'ts' },
  outfile: out, bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', logLevel: 'error',
});
const M = await import(pathToFileURL(out).href);
rmSync(tmp, { recursive: true, force: true });
const { SANITY, classifyDistance, sane, eligible, kstYear, rankEntries, ageGraded, MIN_YEAR_DIFF } = M;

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

const NOW = new Date('2026-11-30T03:00:00Z'); // 한국 시간 2026-11-30 12:00
const Y = kstYear(NOW);
const base = { showInRanking: true, bannedUntil: null, gender: 'M', province: null, verified: true, year: Y - 1, distance_label: null };
let uid = 0;
const row = (nick, over) => ({ runner_id: `id-${nick}`, nickname: nick, birthYear: Y - 40, race_id: `r${++uid}`, distance_km: 42.195, finish_sec: 11000, ...base, ...over });

test('kstYear: 한국 시간 기준 (UTC 12-31 16:00 은 한국 새해)', () => {
  assert.equal(kstYear(new Date('2026-12-31T14:59:00Z')), 2026);
  assert.equal(kstYear(new Date('2026-12-31T15:00:00Z')), 2027);
  assert.equal(Y, 2026);
});

test('종목 분류: 거리 범위(양끝 포함)', () => {
  assert.equal(classifyDistance(42.195), 'full');
  assert.equal(classifyDistance(41.895), 'full');
  assert.equal(classifyDistance(42.495), 'full');
  assert.equal(classifyDistance(41.8), null);
  assert.equal(classifyDistance(42.6), null);
  assert.equal(classifyDistance(21.0975), 'half');
  assert.equal(classifyDistance(21.3), null);
  assert.equal(classifyDistance(10), '10k');
  assert.equal(classifyDistance(10.15), '10k');
  assert.equal(classifyDistance(10.2), null);
  assert.equal(classifyDistance(5), null);
  assert.equal(classifyDistance(50), null);
  assert.equal(classifyDistance(100), null);
});
test('종목 분류: 거리가 없을 때만 이름을 본다', () => {
  for (const l of ['풀', 'Full', 'marathon']) assert.equal(classifyDistance(null, l), 'full');
  for (const l of ['하프', 'HALF']) assert.equal(classifyDistance(null, l), 'half');
  for (const l of ['10km', '10K', '10 km']) assert.equal(classifyDistance(null, l), '10k');
  assert.equal(classifyDistance(null, '건강달리기'), null);
  assert.equal(classifyDistance(null, null), null);
  assert.equal(classifyDistance(5, '풀'), null, '거리가 있으면 이름은 무시');
});

test('이상 기록 범위 (풀 2:00 미만·10km 26분 미만)', () => {
  assert.equal(sane('full', 7199), false);
  assert.equal(sane('full', 7200), true);
  assert.equal(sane('full', 36000), true);
  assert.equal(sane('full', 36001), false);
  assert.equal(sane('half', 3479), false);
  assert.equal(sane('half', 3480), true);
  assert.equal(sane('half', 18001), false);
  assert.equal(sane('10k', 1559), false);
  assert.equal(sane('10k', 1560), true);
  assert.equal(sane('10k', 9001), false);
  assert.deepEqual(SANITY.full, { minSec: 7200, maxSec: 36000 });
});

test('공개 조건 eligible: 켬·생년·올해-생년 ≥ 20·정지 아님', () => {
  const ok = { showInRanking: true, birthYear: Y - 30, bannedUntil: null };
  assert.equal(MIN_YEAR_DIFF, 20);
  assert.equal(eligible(ok, NOW), true);
  assert.equal(eligible({ ...ok, showInRanking: false }, NOW), false, '안 켬');
  assert.equal(eligible({ ...ok, birthYear: null }, NOW), false, '생년 없음');
  assert.equal(eligible({ ...ok, birthYear: Y - 19 }, NOW), false, '19 → 제외');
  assert.equal(eligible({ ...ok, birthYear: Y - 20 }, NOW), true, '20 → 포함');
  assert.equal(eligible({ ...ok, birthYear: Y - 10 }, NOW), false);
  assert.equal(eligible({ ...ok, bannedUntil: '2026-12-01T00:00:00Z' }, NOW), false, '정지 중');
  assert.equal(eligible({ ...ok, bannedUntil: '9999-12-31T00:00:00Z' }, NOW), false, '무기한 정지');
  assert.equal(eligible({ ...ok, bannedUntil: '2026-11-01T00:00:00Z' }, NOW), true, '정지가 끝남');
});

const opts = (o) => ({ verifiedOnly: false, now: NOW, ...o });
const nicks = (rows) => rows.map((r) => r.nickname);

test('공개 조건 밖은 순위에 없다', () => {
  const rows = [
    row('ok1', { finish_sec: 10000 }),
    row('off', { showInRanking: false, finish_sec: 9000 }),
    row('nobirth', { birthYear: null, finish_sec: 9100 }),
    row('minor', { birthYear: Y - 18, finish_sec: 9200 }),
    row('banned', { bannedUntil: '2027-01-01T00:00:00Z', finish_sec: 9300 }),
  ];
  assert.deepEqual(nicks(rankEntries(rows, opts({ distance: 'full' }))), ['ok1']);
});
test('이상한 기록은 순위에서 빠지고, 그 사람의 다음 좋은 기록이 대신 쓰인다', () => {
  const rows = [
    row('a', { finish_sec: 7000 }), // 1:56:40 → 이상
    row('a', { finish_sec: 12000, race_id: 'a2' }),
    row('b', { finish_sec: 7100 }), // 이상 → b 는 순위 없음
    row('c', { distance_km: 10, finish_sec: 1500 }), // 25:00 → 이상
    row('c', { distance_km: 10, finish_sec: 2400, race_id: 'c2' }),
  ];
  const full = rankEntries(rows, opts({ distance: 'full' }));
  assert.deepEqual(nicks(full), ['a']);
  assert.equal(full[0].finish_sec, 12000);
  const k = rankEntries(rows, opts({ distance: '10k' }));
  assert.deepEqual(nicks(k), ['c']);
  assert.equal(k[0].finish_sec, 2400);
});
test('종목별: 기록 짧은 순, 러너당 1행, 같은 기록은 같은 순위', () => {
  const rows = [
    row('slow', { finish_sec: 14000 }),
    row('fast', { finish_sec: 9000 }),
    row('fast', { finish_sec: 9500, race_id: 'f2' }),
    row('mid', { finish_sec: 11000 }),
    row('mid2', { finish_sec: 11000 }),
  ];
  const r = rankEntries(rows, opts({ distance: 'full' }));
  assert.deepEqual(nicks(r), ['fast', 'mid', 'mid2', 'slow']);
  assert.deepEqual(r.map((x) => x.rank), [1, 2, 2, 4]);
  assert.equal(r[0].finish_sec, 9000);
});
test('종목 분류: 하프·10km 는 따로, 거리 모르는 기록은 제외', () => {
  const rows = [
    row('h', { distance_km: 21.0975, finish_sec: 5400 }),
    row('t', { distance_km: 10, finish_sec: 2700 }),
    row('x', { distance_km: 5, finish_sec: 1500 }),
    row('lbl', { distance_km: null, distance_label: '하프', finish_sec: 6000 }),
  ];
  assert.deepEqual(nicks(rankEntries(rows, opts({ distance: 'half' }))), ['h', 'lbl']);
  assert.deepEqual(nicks(rankEntries(rows, opts({ distance: '10k' }))), ['t']);
  assert.deepEqual(nicks(rankEntries(rows, opts({ distance: 'all' }))).sort(), ['h', 'lbl', 't']);
});
test('인증 기록만(verifiedOnly)', () => {
  const rows = [row('v', { verified: true, finish_sec: 12000 }), row('u', { verified: false, finish_sec: 9000 })];
  assert.deepEqual(nicks(rankEntries(rows, opts({ distance: 'full', verifiedOnly: true }))), ['v']);
  const all = rankEntries(rows, opts({ distance: 'full', verifiedOnly: false }));
  assert.deepEqual(nicks(all), ['u', 'v']);
  assert.deepEqual(all.map((x) => x.verified), [false, true], '전체에서는 미인증 표시가 구분된다');
  // 인증 못 한 더 빠른 기록이 있어도 인증 순위는 인증된 최고 기록
  const same = [row('w', { verified: false, finish_sec: 9000 }), row('w', { verified: true, finish_sec: 10000, race_id: 'w2' })];
  assert.equal(rankEntries(same, opts({ distance: 'full', verifiedOnly: true }))[0].finish_sec, 10000);
  assert.equal(rankEntries(same, opts({ distance: 'full', verifiedOnly: false }))[0].finish_sec, 9000);
});
test('성별·나이대 필터 (나이대는 지금 나이)', () => {
  const rows = [
    row('m40', { birthYear: Y - 41, gender: 'M' }),
    row('f40', { birthYear: Y - 49, gender: 'F', finish_sec: 12000 }),
    row('m30', { birthYear: Y - 30, gender: 'M', finish_sec: 10000 }),
    row('none', { birthYear: Y - 55, gender: null, finish_sec: 13000 }),
  ];
  assert.deepEqual(nicks(rankEntries(rows, opts({ distance: 'full', gender: 'F' }))), ['f40']);
  assert.deepEqual(nicks(rankEntries(rows, opts({ distance: 'full', decade: 40 }))), ['m40', 'f40']);
  assert.deepEqual(nicks(rankEntries(rows, opts({ distance: 'full', gender: 'M', decade: 30 }))), ['m30']);
  const r = rankEntries(rows, opts({ distance: 'full' }));
  assert.equal(r.find((x) => x.nickname === 'm40').decade, 40);
  assert.equal(r.find((x) => x.nickname === 'none').gender, null);
  assert.equal(r.find((x) => x.nickname === 'none').age_graded, null, '성별 없으면 점수 null');
});
test('종합(all): 점수 높은 순 · 성별 없는 러너 제외 · 러너당 가장 높은 점수의 기록', () => {
  const rows = [
    // 20대 남자 풀 2:50:00 vs 60대 남자 풀 3:30:00 — 60대의 보정 점수가 더 높다
    row('young', { birthYear: Y - 25, finish_sec: 10200, year: Y - 1 }),
    row('senior', { birthYear: Y - 66, finish_sec: 12600, year: Y - 1 }),
    row('nogender', { gender: null, finish_sec: 9000 }),
    row('both', { birthYear: Y - 30, distance_km: 10, finish_sec: 2400, race_id: 'b10' }),
    row('both', { birthYear: Y - 30, distance_km: 42.195, finish_sec: 18000, race_id: 'bfull' }),
  ];
  const r = rankEntries(rows, opts({ distance: 'all' }));
  assert.ok(!nicks(r).includes('nogender'));
  assert.equal(r.filter((x) => x.nickname === 'both').length, 1);
  assert.equal(r.find((x) => x.nickname === 'both').distance, '10k', '점수가 더 높은 기록(10km)');
  for (let i = 1; i < r.length; i++) assert.ok(r[i - 1].age_graded >= r[i].age_graded);
  const s = r.find((x) => x.nickname === 'senior');
  const y = r.find((x) => x.nickname === 'young');
  assert.ok(s.age_graded > y.age_graded);
  assert.equal(s.age_graded, ageGraded('full', 'M', 65, 12600), '점수는 기록한 해(Y-1)의 나이 = 65세 계수');
});
test('limit', () => {
  const rows = Array.from({ length: 10 }, (_, i) => row(`r${i}`, { finish_sec: 9000 + i * 100 }));
  assert.equal(rankEntries(rows, opts({ distance: 'full', limit: 3 })).length, 3);
});
test('반환 칸에 생년·인증 링크 등이 없다', () => {
  const [r] = rankEntries([row('p', { province: 'seoul' })], opts({ distance: 'full' }));
  assert.deepEqual(Object.keys(r).sort(), ['age_graded', 'decade', 'distance', 'finish_sec', 'gender', 'nickname', 'province', 'race_id', 'rank', 'runner_id', 'verified', 'year']);
  assert.equal(r.province, 'seoul');
});

console.log(`ranking-test: ${n}개 통과`);
