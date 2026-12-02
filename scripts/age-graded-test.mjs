/**
 * 나이·성별 보정 점수(src/lib/ageGraded.ts) 확인: node scripts/age-graded-test.mjs
 * 표(WMA 도로 연령 계수 2020, 종목 3 × 성별 2 × 나이 5~100)가 온전한지, 출처 원본에서 확인해 둔 값과 같은지, 계산이 맞는지.
 */
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), 'age-graded-test-'));
const out = join(tmp, 'm.mjs');
await build({ entryPoints: [join(root, 'src/lib/ageGraded.ts')], outfile: out, bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', logLevel: 'error' });
const M = await import(pathToFileURL(out).href);
rmSync(tmp, { recursive: true, force: true });
const { ageFactor, ageGraded, decadeOf, ageAt, WMA_FACTORS, OPEN_CLASS_SEC, WMA_SOURCE, WMA_MIN_AGE, WMA_MAX_AGE } = M;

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
const D = ['full', 'half', '10k'];
const G = ['M', 'F'];

test('표 모양: 종목 3 × 성별 2 × 나이 5~100 (96칸), 값은 0 초과 1 이하', () => {
  assert.equal(WMA_MIN_AGE, 5);
  assert.equal(WMA_MAX_AGE, 100);
  for (const d of D)
    for (const g of G) {
      const arr = WMA_FACTORS[d][g];
      assert.equal(arr.length, 96, `${d}/${g}`);
      for (const f of arr) assert.ok(f > 0 && f <= 1, `${d}/${g} ${f}`);
    }
});
test('출처 문구와 오픈 클래스 기록(OC sec)', () => {
  assert.match(WMA_SOURCE, /Alan Jones/);
  assert.match(WMA_SOURCE, /CC0/);
  assert.deepEqual(OPEN_CLASS_SEC.full, { M: 7299, F: 8044 }); // 2:01:39 · 2:14:04
  assert.deepEqual(OPEN_CLASS_SEC.half, { M: 3481, F: 3898 });
  assert.deepEqual(OPEN_CLASS_SEC['10k'], { M: 1584, F: 1783 });
});
test('원본 xlsx(AgeStdFactors)에서 확인해 둔 값', () => {
  assert.equal(ageFactor('10k', 'M', 40), 0.9636);
  assert.equal(ageFactor('half', 'M', 50), 0.8922);
  assert.equal(ageFactor('full', 'M', 40), 0.9696);
  assert.equal(ageFactor('full', 'M', 100), 0.1903);
  assert.equal(ageFactor('full', 'F', 60), 0.7766);
  assert.equal(ageFactor('half', 'F', 70), 0.6755);
  assert.equal(ageFactor('10k', 'F', 80), 0.5745);
  assert.equal(ageFactor('full', 'F', 100), 0.0638);
  assert.equal(ageFactor('full', 'M', 5), 0.6056);
});
test('한창 나이(남 30세·여 30세)는 계수 1 → 오픈 클래스 기록이 100%', () => {
  assert.equal(ageFactor('full', 'M', 30), 1);
  assert.equal(ageFactor('full', 'F', 30), 1);
  assert.equal(ageGraded('full', 'M', 30, 7299), 100);
  assert.equal(ageGraded('full', 'F', 30, 8044), 100);
  assert.equal(ageGraded('10k', 'M', 30, 1584), 100);
});
test('나이가 들수록 계수가 줄어든다 (40세 이후 매년 감소)', () => {
  for (const d of D)
    for (const g of G) for (let a = 41; a <= 100; a++) assert.ok(ageFactor(d, g, a) < ageFactor(d, g, a - 1), `${d}/${g}/${a}`);
});
test('계산: 40세 남자 풀 3:10:00 = 7299 ÷ (0.9696 × 11400) × 100 ≈ 66.03%', () => {
  assert.equal(ageGraded('full', 'M', 40, 11400), 66.03);
  // 같은 기록이면 나이가 많을수록 점수가 높다
  assert.ok(ageGraded('full', 'M', 60, 11400) > ageGraded('full', 'M', 40, 11400));
  // 같은 기록이면 기록이 빠를수록 점수가 높다
  assert.ok(ageGraded('half', 'F', 45, 6000) > ageGraded('half', 'F', 45, 6600));
});
test('소수 둘째 자리까지 반올림', () => {
  const v = ageGraded('10k', 'F', 52, 3000);
  assert.equal(v, Math.round(v * 100) / 100);
});
test('표 밖·값 이상 → null (보간·추정 없음)', () => {
  assert.equal(ageFactor('full', 'M', 4), null);
  assert.equal(ageFactor('full', 'M', 101), null);
  assert.equal(ageFactor('full', 'M', 40.5), null);
  assert.equal(ageFactor('full', 'M', NaN), null);
  assert.equal(ageGraded('full', 'M', 40, 0), null);
  assert.equal(ageGraded('full', 'M', 40, -5), null);
  assert.equal(ageGraded('full', 'M', 40, NaN), null);
  assert.equal(ageGraded('full', 'M', 120, 10000), null);
  assert.equal(ageFactor('5k', 'M', 40), null);
  assert.equal(ageFactor('full', 'X', 40), null);
});
test('나이대·나이', () => {
  assert.equal(decadeOf(40), 40);
  assert.equal(decadeOf(49), 40);
  assert.equal(decadeOf(20), 20);
  assert.equal(decadeOf(9), 0);
  assert.equal(ageAt(1985, 2026), 41);
});

console.log(`age-graded-test: ${n}개 통과`);
