/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enabledProviders, providersFromSettings, needsOnboarding, nextStep, nicknameProblem, suggestNickname, type AuthEvent, type AuthStep } from './authFlow.ts';

const spam = (t: string) => (/카지노|casino/i.test(t) ? 'spam' : null);
const run = (start: AuthStep, evs: AuthEvent[]) => {
  let s: AuthStep | 'close' = start;
  for (const e of evs) {
    assert.notEqual(s, 'close');
    s = nextStep(s as AuthStep, e);
  }
  return s;
};

test('이메일 코드: 시작 → 코드 → 처음이면 닉네임 → 닫기', () => {
  assert.equal(run('start', [{ type: 'emailSubmitted' }]), 'otp');
  assert.equal(run('start', [{ type: 'emailSubmitted' }, { type: 'otpVerified', needsNickname: true }]), 'nickname');
  assert.equal(run('start', [{ type: 'emailSubmitted' }, { type: 'otpVerified', needsNickname: true }, { type: 'nicknameSaved' }]), 'close');
});

test('이메일 코드: 기존 회원은 바로 닫힌다 / 코드 화면에서 뒤로', () => {
  assert.equal(run('start', [{ type: 'emailSubmitted' }, { type: 'otpVerified', needsNickname: false }]), 'close');
  assert.equal(run('start', [{ type: 'emailSubmitted' }, { type: 'back' }]), 'start');
});

test('비밀번호 로그인·찾기·재설정', () => {
  assert.equal(run('start', [{ type: 'usePassword' }]), 'password');
  assert.equal(run('start', [{ type: 'usePassword' }, { type: 'passwordSignedIn', needsNickname: false }]), 'close');
  assert.equal(run('password', [{ type: 'passwordSignedIn', needsNickname: true }]), 'nickname');
  assert.equal(run('password', [{ type: 'forgot' }, { type: 'forgotSent' }, { type: 'recoveryVerified' }]), 'reset');
  assert.equal(run('password', [{ type: 'forgot' }, { type: 'forgotSent' }, { type: 'recoveryVerified' }, { type: 'resetDone' }]), 'close');
  assert.equal(run('password', [{ type: 'forgot' }, { type: 'back' }]), 'password');
  assert.equal(run('password', [{ type: 'back' }]), 'start');
});

test('관계없는 사건은 단계를 바꾸지 않는다 (가입 화면으로 가는 길 없음)', () => {
  assert.equal(nextStep('start', { type: 'nicknameSaved' }), 'start');
  assert.equal(nextStep('nickname', { type: 'back' }), 'nickname');
  assert.equal(nextStep('otp', { type: 'usePassword' }), 'otp');
});

test('enabledProviders: 설정값에 있는 것만, 앱에서는 없음', () => {
  assert.deepEqual(enabledProviders(undefined, false), []);
  assert.deepEqual(enabledProviders('', false), []);
  assert.deepEqual(enabledProviders('kakao,google', false), ['kakao', 'google']);
  assert.deepEqual(enabledProviders(' Google , kakao ', false), ['kakao', 'google']);
  assert.deepEqual(enabledProviders('google,apple,google', false), ['google']);
  assert.deepEqual(enabledProviders('kakao,google', true), []);
});

test('suggestNickname: 소셜 이름 우선, 없으면 이메일 앞부분', () => {
  assert.equal(suggestNickname({ email: 'runner.kim@gmail.com', name: '김마라' }), '김마라');
  assert.equal(suggestNickname({ email: 'runner_kim@gmail.com' }), 'runner_kim');
  assert.equal(suggestNickname({ email: 'han+news@gmail.com' }), 'han');
});

test('suggestNickname: 길이·글자·광고 검사', () => {
  assert.equal(suggestNickname({ email: 'averyveryverylongrunnername@x.com' }), 'averyveryverylon');
  assert.equal(suggestNickname({ email: 'a@x.com', name: '김 마 라' }), '김마라');
  // 이름이 광고로 걸리면 이메일 앞부분으로
  assert.equal(suggestNickname({ email: 'milo@x.com', name: '카지노왕' }, { spam }), 'milo');
  // 둘 다 못 쓰면 러너+숫자
  assert.match(suggestNickname({ email: 'a@x.com', name: '!' }, { rand: () => 0.5 }), /^러너\d{4}$/);
});

test('suggestNickname: 이미 있는 닉네임이면 숫자를 붙인다', () => {
  const used = new Set(['milo', 'milo1']);
  assert.equal(suggestNickname({ email: 'milo@x.com' }, { taken: (n) => used.has(n) }), 'milo2');
  const long = 'abcdefghijklmnop'; // 16자
  const r = suggestNickname({ email: `${long}@x.com` }, { taken: (n) => n === long });
  assert.equal(r, 'abcdefghijklmno1');
  assert.ok(Array.from(r).length <= 16);
});

test('nicknameProblem', () => {
  assert.equal(nicknameProblem('a'), 'len');
  assert.equal(nicknameProblem('x'.repeat(17)), 'len');
  assert.equal(nicknameProblem('카지노왕', spam), 'spam');
  assert.equal(nicknameProblem('한강러너'), null);
});

test('needsOnboarding: 동의 기록 없음 또는 닉네임 없음', () => {
  assert.equal(needsOnboarding(null, {}), true);
  assert.equal(needsOnboarding(null, undefined), true);
  assert.equal(needsOnboarding({ nickname: '러너' }, {}), true);
  assert.equal(needsOnboarding({ nickname: '러너' }, { policy_version: '2026-11-09' }), false);
  assert.equal(needsOnboarding({ nickname: '  ' }, { policy_version: '2026-11-09' }), true);
  assert.equal(needsOnboarding(null, { policy_version: '2026-11-09' }), false); // 프로필은 아직 불러오는 중
});

test('providersFromSettings: Supabase 에서 켜진 것만, 앱은 없음', () => {
  assert.deepEqual(providersFromSettings({ email: true, google: true, kakao: false }, false), ['google']);
  assert.deepEqual(providersFromSettings({ google: true, kakao: true }, true), []);
  assert.deepEqual(providersFromSettings(undefined, false), []);
});
