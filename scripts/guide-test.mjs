/**
 * 사용법 안내 표시 규칙·버전 키·앱 숨김·문구 확인: node scripts/guide-test.mjs
 * src/lib/guide.ts · src/lib/platform.ts · src/i18n/guideText.ts 를 esbuild 로 임시 묶어 단언한다.
 * platform 은 import.meta.env.DEV 를 false(배포)·true(개발 서버) 두 번 묶어 ?app=1 흉내가 배포에서 빠지는지도 본다.
 */
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), 'guide-test-'));
const bundle = async (name, dev) => {
  const out = join(tmp, `${name}.mjs`);
  await build({
    stdin: {
      contents:
        "export * from './src/lib/guide.ts'; export { isApp } from './src/lib/platform.ts'; export { guideKo, guideEn } from './src/i18n/guideText.ts';",
      resolveDir: root,
      loader: 'ts',
    },
    outfile: out,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    logLevel: 'error',
    define: { 'import.meta.env': JSON.stringify({ DEV: dev }) },
  });
  return import(pathToFileURL(out).href);
};

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
};

try {
  const g = await bundle('prod', false);
  const dev = await bundle('dev', true);
  const { guideModeFor, cardsFor, finishState, parseGuideState, readGuideState, writeGuideState, GUIDE_VERSION, NEWS_VERSION, GUIDE_KEY } = g;
  const web = { isApp: false, path: '/' };
  const app = { isApp: true, path: '/' };
  const cur = { v: GUIDE_VERSION, n: NEWS_VERSION, mute: false };
  const HIDDEN_IN_APP = ['app', 'donate', 'thanks'];

  test('기록 없음(첫 방문·안내 전부터 쓰던 기존 이용자) → 처음부터', () => {
    assert.equal(guideModeFor(null, web), 'full');
    assert.equal(guideModeFor(null, { isApp: false, path: '/en/' }), 'full');
    assert.deepEqual(cardsFor('full', web), ['search', 'filter', 'saved', 'me', 'app', 'donate']);
  });

  test('이번 안내를 본 사람 → 안 뜬다', () => {
    assert.equal(guideModeFor(cur, web), null);
    assert.equal(guideModeFor({ ...cur, mute: true }, web), null);
  });

  test('예전 안내 버전 → 처음부터 한 번 더', () => {
    assert.equal(guideModeFor({ v: GUIDE_VERSION - 1, n: 0, mute: false }, web), 'full');
  });

  test("이번 안내는 봤고 새 소식이 있음 → '새로 생긴 것' 카드만 (지금: 앱 출시·명예의 전당·후원)", () => {
    const s = { v: GUIDE_VERSION, n: NEWS_VERSION - 1, mute: false };
    assert.equal(guideModeFor(s, web), 'news');
    assert.deepEqual(cardsFor('news', { isApp: false, seenNews: s.n }), ['app', 'thanks', 'donate']);
  });

  test('NEWS_VERSION 을 올리면 그 사이 생긴 카드만, GUIDE_VERSION 을 올리면 처음부터', () => {
    const items = [
      { since: 1, id: 'app' },
      { since: 1, id: 'thanks' },
      { since: 1, id: 'donate' },
      { since: 2, id: 'saved' },
    ];
    const v2 = { guide: 1, news: 2, items };
    assert.equal(guideModeFor({ v: 1, n: 1, mute: false }, web, v2), 'news');
    assert.deepEqual(cardsFor('news', { isApp: false, seenNews: 1 }, v2), ['saved']);
    assert.deepEqual(cardsFor('news', { isApp: false, seenNews: 0 }, v2), ['app', 'thanks', 'donate', 'saved']);
    assert.equal(guideModeFor({ v: 1, n: 2, mute: false }, web, v2), null);
    assert.equal(guideModeFor({ v: 1, n: 2, mute: false }, web, { ...v2, guide: 2 }), 'full');
    // 끝내면 지금 버전까지 본 것으로
    assert.deepEqual(finishState({ v: 1, n: 1, mute: false }, 'done', v2), { v: 1, n: 2, mute: false });
  });

  test("다시 보지 않기(mute) → 새 소식도, 버전을 올린 안내도 자동으로는 안 뜬다", () => {
    assert.equal(guideModeFor({ v: GUIDE_VERSION, n: NEWS_VERSION - 1, mute: true }, web), null);
    assert.equal(guideModeFor({ v: GUIDE_VERSION - 1, n: 0, mute: true }, web), null);
  });

  test('finishState: done·skip 은 지금 버전, mute 는 거기에 mute, 한 번 mute 면 유지', () => {
    assert.deepEqual(finishState(null, 'done'), { v: GUIDE_VERSION, n: NEWS_VERSION, mute: false });
    assert.deepEqual(finishState(null, 'skip'), { v: GUIDE_VERSION, n: NEWS_VERSION, mute: false });
    assert.deepEqual(finishState(null, 'mute'), { v: GUIDE_VERSION, n: NEWS_VERSION, mute: true });
    assert.deepEqual(finishState({ v: 0, n: 0, mute: true }, 'done'), { v: GUIDE_VERSION, n: NEWS_VERSION, mute: true });
    // 끝낸 뒤에는 안 뜬다
    for (const how of ['done', 'skip', 'mute']) assert.equal(guideModeFor(finishState(null, how), web), null);
  });

  test('특정 화면으로 바로 온 주소에서는 자동으로 안 띄운다', () => {
    for (const path of ['/r/seoul-2027', '/en/r/x', '/cal/x.ics', '/unsubscribe', '/thanks', '/en/thanks/', '/community', '/community/abc', '/runners', '/en/runners', '/admin'])
      assert.equal(guideModeFor(null, { isApp: false, path }), null, path);
    for (const path of ['/', '/en/', '/en', '/rally', '/thanksgiving']) assert.equal(guideModeFor(null, { isApp: false, path }), 'full', path);
  });

  test('앱(isApp): 후원·앱 출시·명예의 전당 카드가 하나도 없다', () => {
    const full = cardsFor('full', app);
    assert.deepEqual(full, ['search', 'filter', 'saved', 'me']);
    for (let seen = 0; seen <= NEWS_VERSION; seen++) {
      const news = cardsFor('news', { isApp: true, seenNews: seen });
      assert.equal(news.filter((id) => HIDDEN_IN_APP.includes(id)).length, 0);
    }
    assert.equal(guideModeFor(null, app), 'full');
    // 새 소식이 전부 후원·앱 관련이라 앱에서는 빼고 나면 없다 → 안 띄움
    assert.equal(guideModeFor({ v: GUIDE_VERSION, n: NEWS_VERSION - 1, mute: false }, app), null);
  });

  test('저장 값 풀기: 깨진 값·모양 틀림 → null', () => {
    for (const raw of [null, undefined, '', 'x', '[]', 'null', '1', '{"v":"1","n":1}', '{"v":1}', '{"v":-1,"n":0}', '{"v":1,"n":NaN}'])
      assert.equal(parseGuideState(raw), null, String(raw));
    assert.deepEqual(parseGuideState('{"v":1,"n":1,"mute":true}'), { v: 1, n: 1, mute: true });
    assert.deepEqual(parseGuideState('{"v":1,"n":0,"mute":"yes"}'), { v: 1, n: 0, mute: false });
  });

  test('localStorage: 읽기·쓰기 정상, 접근 불가(예외)여도 안 터진다', () => {
    const mem = new Map();
    globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
    assert.equal(readGuideState(), null);
    writeGuideState({ v: 1, n: 1, mute: false });
    assert.equal(mem.get(GUIDE_KEY), '{"v":1,"n":1,"mute":false}');
    assert.deepEqual(readGuideState(), { v: 1, n: 1, mute: false });
    mem.set(GUIDE_KEY, '{broken');
    assert.equal(readGuideState(), null);
    globalThis.localStorage = {
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('QuotaExceededError');
      },
    };
    assert.equal(readGuideState(), null);
    assert.doesNotThrow(() => writeGuideState({ v: 1, n: 1, mute: false }));
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('blocked');
      },
    });
    assert.equal(readGuideState(), null);
    assert.doesNotThrow(() => writeGuideState({ v: 1, n: 1, mute: false }));
    delete globalThis.localStorage;
  });

  test('isApp: Capacitor 네이티브만 참, ?app=1 흉내는 개발 서버에서만', () => {
    assert.equal(g.isApp(), false); // window 없음 (노드)
    globalThis.window = {};
    globalThis.location = { search: '?app=1' };
    assert.equal(g.isApp(), false, '배포 빌드에서는 ?app=1 이 먹지 않는다');
    assert.equal(dev.isApp(), true, '개발 서버에서는 ?app=1 로 흉내');
    globalThis.location = { search: '' };
    assert.equal(dev.isApp(), false);
    globalThis.window = { Capacitor: { isNativePlatform: () => false } };
    assert.equal(g.isApp(), false);
    globalThis.window = { Capacitor: { isNativePlatform: () => true } };
    assert.equal(g.isApp(), true);
    globalThis.window = {
      Capacitor: {
        isNativePlatform() {
          throw new Error('x');
        },
      },
    };
    assert.equal(g.isApp(), false);
    delete globalThis.window;
    delete globalThis.location;
  });

  test('문구: 한/영 키가 같고, 비지 않고, 너무 길지 않고, 이모지·금액 권유가 없다', () => {
    const ko = g.guideKo;
    const en = g.guideEn;
    assert.deepEqual(Object.keys(en).sort(), Object.keys(ko).sort());
    for (const [k, v] of Object.entries(ko)) {
      assert.ok(v.trim(), k);
      assert.ok(en[k].trim(), k);
      const max = k.endsWith('.body') ? 160 : 60;
      assert.ok(v.length <= max, `${k} 한국어 ${v.length}자`);
      assert.ok(en[k].length <= max * 1.9, `${k} 영어 ${en[k].length}자`);
      for (const s of [v, en[k]]) {
        assert.ok(!/\p{Extended_Pictographic}/u.test(s), `${k} 이모지`);
        assert.ok(!/\d[\d,]*\s*원|₩|\$\d|금액|최소|minimum|amount/i.test(s), `${k} 금액 문구: ${s}`);
      }
    }
    // 후원 문구에 꼭 들어갈 뜻: 메모에 닉네임·가입 이메일, 감사 메시지, 명예의 전당
    for (const w of ['메모', '닉네임', '가입한 이메일', '감사 메시지', '명예의 전당']) assert.ok(ko['guide.donate.body'].includes(w), w);
    for (const w of ['memo', 'nickname', 'email', 'thank-you', 'Hall of Fame']) assert.ok(en['guide.donate.body'].includes(w), w);
    for (const w of ['안드로이드', 'iOS']) assert.ok(ko['guide.app.body'].includes(w), w);
    // 카드마다 제목·본문 키가 있다 (donate 는 DonateCard 가 본문)
    for (const id of ['search', 'filter', 'saved', 'me', 'app', 'thanks', 'donate']) {
      assert.ok(ko[`guide.${id}.title`], `${id} 제목`);
      assert.ok(ko[`guide.${id}.body`], `${id} 본문`);
    }
  });

  console.log(`\nguide-test: ${passed} 통과`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
