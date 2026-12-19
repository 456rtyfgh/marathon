/**
 * 목록 줄 '종목 뱃지' 분류(src/lib/distanceBadge.ts) 확인.
 *   node scripts/distance-badge-test.mjs
 * 표기 표 + 순서·중복·+n 경계 + 실제 public/data.json 에서 필터 분류(matchesDistances)와 뱃지가 어긋나는 대회 0개.
 * 끝에 스크린샷용 대회 id(풀+하프+10K+5K, 울트라, 울트라+트레일, '+n', 뱃지 없음)를 출력한다.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { DISTANCE_BUCKETS, matchesDistances } from '../src/lib/distanceFilter.ts';
import { BADGE_ORDER, distanceBadges, limitBadges } from '../src/lib/distanceBadge.ts';

let passed = 0;
const t = (name, fn) => {
  try {
    fn();
    passed++;
  } catch (e) {
    console.error(`x ${name}\n  ${e.message}`);
    process.exitCode = 1;
  }
};
const b = (...d) => distanceBadges({ distances: d });

// ── 표기 표 (한 표기 → 기대 뱃지) ──
const TABLE = [
  ['풀', ['full']],
  ['하프', ['half']],
  ['Full', ['full']],
  ['FULL', ['full']],
  ['full', ['full']],
  ['Half', ['half']],
  ['half', ['half']],
  ['marathon', ['full']],
  ['42K', ['full']],
  ['42k', ['full']],
  ['42km', ['full']],
  ['42.195km', ['full']],
  ['42.195K', ['full']],
  ['21K', ['half']],
  ['21km', ['half']],
  ['21.0975km', ['half']],
  ['21.1km', ['half']],
  ['10km', ['10k']],
  ['10K', ['10k']],
  ['10k', ['10k']],
  ['10 km', ['10k']],
  ['10마일', []],
  ['26.2마일', ['full']],
  ['5km', ['5k']],
  ['5K', ['5k']],
  ['5k', ['5k']],
  ['5.0km', ['5k']],
  ['50K', ['ultra']],
  ['50km', ['ultra']],
  ['100K', ['ultra']],
  ['100km', ['ultra']],
  ['100M', ['ultra']],
  ['100마일', ['ultra']],
  ['50마일', ['ultra']],
  ['50mi', ['ultra']],
  ['3km', []],
  ['3K', []],
  ['15K', []],
  ['15km', []],
  ['7km', []],
  ['30K', []],
  ['2.5km', []],
  ['건강달리기', []],
  ['걷기', []],
  ['', []],
  ['  ', []],
  ['?', []],
];
t(`표기 ${TABLE.length}가지`, () => {
  assert.ok(TABLE.length >= 30);
  for (const [label, want] of TABLE) assert.deepEqual(b(label), want, `'${label}'`);
});

// ── 순서·중복·여러 거리 ──
t('울트라 맨 앞, 풀→하프→10K→5K', () => {
  assert.deepEqual(b('5km', '10km', '하프', '풀', '100K'), ['ultra', 'full', 'half', '10k', '5k']);
  assert.deepEqual(b('5K', '풀'), ['full', '5k']);
  assert.deepEqual(b('10K', '하프'), ['half', '10k']);
});
t('입력 순서와 무관', () => {
  assert.deepEqual(b('풀', '5K', '10K', '하프'), b('5K', '하프', '풀', '10K'));
});
t('중복 제거 (표기만 다른 같은 종목)', () => {
  assert.deepEqual(b('10km', '10K', '10k'), ['10k']);
  assert.deepEqual(b('풀', 'Full', '42.195km'), ['full']);
  assert.deepEqual(b('50K', '100K', '100M'), ['ultra']);
});
t('분류 안 되는 거리는 섞여 있어도 빠진다', () => {
  assert.deepEqual(b('3km', '5km', '15K', '풀'), ['full', '5k']);
});
t('빈 배열·없음·이상한 값은 throw 없이 []', () => {
  assert.deepEqual(distanceBadges({ distances: [] }), []);
  assert.deepEqual(distanceBadges({}), []);
  assert.deepEqual(distanceBadges({ distances: null }), []);
  assert.deepEqual(distanceBadges({ distances: [null, 5, undefined, {}] }), []);
});
t('원본 배열을 바꾸지 않는다', () => {
  const d = ['5km', '풀'];
  distanceBadges({ distances: d });
  assert.deepEqual(d, ['5km', '풀']);
});
t('BADGE_ORDER 는 5개 버킷 전부, 울트라 맨 앞', () => {
  assert.deepEqual([...BADGE_ORDER], ['ultra', 'full', 'half', '10k', '5k']);
  assert.deepEqual([...BADGE_ORDER].sort(), [...DISTANCE_BUCKETS].sort());
});

// ── limitBadges ──
t('limitBadges 경계', () => {
  assert.deepEqual(limitBadges([]), { shown: [], more: 0 });
  assert.deepEqual(limitBadges(['full']), { shown: ['full'], more: 0 });
  assert.deepEqual(limitBadges(['full', 'half', '10k']), { shown: ['full', 'half', '10k'], more: 0 });
  assert.deepEqual(limitBadges(['full', 'half', '10k', '5k']), { shown: ['full', 'half', '10k'], more: 1 });
  assert.deepEqual(limitBadges(['ultra', 'full', 'half', '10k', '5k']), { shown: ['ultra', 'full', 'half'], more: 2 });
});
t('limitBadges max 변경·이상값', () => {
  assert.deepEqual(limitBadges(['ultra', 'full', 'half'], 2), { shown: ['ultra', 'full'], more: 1 });
  assert.deepEqual(limitBadges(['ultra', 'full'], 5), { shown: ['ultra', 'full'], more: 0 });
  assert.deepEqual(limitBadges(['ultra', 'full'], 0), { shown: [], more: 2 });
  assert.deepEqual(limitBadges(['ultra', 'full'], -1), { shown: [], more: 2 });
});

// ── 필터 분류와의 일치 (합성) ──
t('필터와 일치 — 표기 표 전체', () => {
  for (const [label] of TABLE) {
    const r = { distances: [label] };
    for (const k of DISTANCE_BUCKETS) assert.equal(matchesDistances(r, [k]), distanceBadges(r).includes(k), `'${label}' ${k}`);
  }
});

// ── 실제 public/data.json ──
const DATA = new URL('../public/data.json', import.meta.url);
if (!existsSync(DATA)) {
  console.error('x public/data.json 없음 — 실제 데이터 검사를 건너뜀');
  process.exitCode = 1;
} else {
  const races = JSON.parse(readFileSync(DATA, 'utf8')).races;
  const mismatch = [];
  const perBucket = Object.fromEntries(DISTANCE_BUCKETS.map((k) => [k, 0]));
  const unmapped = new Map();
  let none = 0;
  let over3 = 0;
  for (const r of races) {
    const badges = distanceBadges(r);
    if (!badges.length) none++;
    if (badges.length > 3) over3++;
    for (const k of badges) perBucket[k]++;
    for (const k of DISTANCE_BUCKETS) {
      if (matchesDistances(r, [k]) !== badges.includes(k)) mismatch.push(`${r.id}:${k}`);
    }
    // 어느 필터 칩에도 안 걸리는 대회는 뱃지 0개여야 한다 (합집합 필터와 같은 말)
    if (matchesDistances(r, [...DISTANCE_BUCKETS]) !== badges.length > 0) mismatch.push(`${r.id}:any`);
    for (const d of r.distances ?? []) if (distanceBadges({ distances: [d] }).length === 0) unmapped.set(d, (unmapped.get(d) ?? 0) + 1);
  }
  t(`data.json ${races.length}개 — 필터와 뱃지 불일치 0개`, () => {
    assert.deepEqual(mismatch.slice(0, 20), []);
  });
  console.log(`대회 ${races.length}개 · 버킷별 뱃지 대회 수`, perBucket, `· 뱃지 없음 ${none} · 뱃지 4개 이상 ${over3}`);
  console.log(
    `뱃지가 안 붙는 거리 표기(${unmapped.size}종):`,
    [...unmapped].sort((x, y) => y[1] - x[1]).slice(0, 25).map(([k, n]) => `${k}×${n}`).join(' '),
  );

  // 스크린샷용 대회 고르기
  const isTrail = (r) => r.discipline === 'trail';
  const all4 = (r) => ['full', 'half', '10k', '5k'].every((k) => distanceBadges(r).includes(k));
  const pick = (f) => races.filter(f).slice(0, 3).map((r) => r.id);
  console.log('스크린샷 후보 id:');
  console.log('  풀+하프+10K+5K:', pick((r) => all4(r) && !distanceBadges(r).includes('ultra')));
  console.log('  울트라:', pick((r) => distanceBadges(r).includes('ultra') && !isTrail(r) && distanceBadges(r).length <= 3));
  console.log('  울트라+트레일:', pick((r) => distanceBadges(r).includes('ultra') && isTrail(r)));
  console.log("  '+n'(뱃지 4개 이상):", pick((r) => distanceBadges(r).length >= 4));
  console.log("  '+n' 최대(5개):", pick((r) => distanceBadges(r).length === 5));
  console.log('  뱃지 없음:', pick((r) => distanceBadges(r).length === 0));
}

console.log(`${passed} passed${process.exitCode ? ' (실패 있음)' : ''}`);
