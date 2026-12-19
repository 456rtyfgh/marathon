/**
 * 후원자·명예의 전당 확인 (Supabase·Resend 는 안 부른다, 실제 메일 안 나감): node scripts/thanks-test.mjs
 *  - src/lib/thanks.ts: normalizeSupporterName · isThanksPath · looksLikeEmail · mailResultText · 가짜 데이터(?tmock) 규칙
 *  - worker/thanks.ts: renderThanksEmail (한/영·이스케이프·링크) · thanksMailRoute (비관리자 403 · 이미 보냄 · 대상 없음 · 키 없음 → 선점 풀기 · 발송 실패 → 선점 풀기 · 성공 · 주소 비노출)
 *  esbuild 로 임시 묶음. Supabase 클라이언트는 가짜 모듈, import.meta.env 는 { DEV: true } (가짜 데이터 갈래 확인용).
 */
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), 'thanks-test-'));
const out = join(tmp, 'thanks.mjs');
await build({
  stdin: {
    contents:
      "export * from './src/lib/thanks.ts'; export * as mock from './src/dev/thanksMock.ts'; export * from './worker/thanks.ts'; export { thanksT, thanksKo, thanksEn } from './src/i18n/thanksText.ts';",
    resolveDir: root,
    loader: 'ts',
  },
  outfile: out,
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  logLevel: 'error',
  define: { 'import.meta.env': '{"DEV":true}' },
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

let n = 0;
const test = async (name, fn) => {
  try {
    await fn();
    n++;
    console.log(`ok   ${name}`);
  } catch (e) {
    console.log(`FAIL ${name}\n     ${e.message}`);
    process.exitCode = 1;
  }
};

/* ── 클라이언트 라이브러리 ─────────────────────────────── */
await test('normalizeSupporterName: 공백 정리 · 1~30자 · 제어문자 거부', () => {
  const f = m.normalizeSupporterName;
  assert.equal(f('  달리는   곰  '), '달리는 곰');
  assert.equal(f(''), '');
  assert.equal(f('   '), '');
  assert.equal(f('a'.repeat(30)), 'a'.repeat(30));
  assert.equal(f('a'.repeat(31)), '');
  assert.equal(f('가'.repeat(30)), '가'.repeat(30));
  assert.equal(f('가'.repeat(31)), '');
  assert.equal(f('줄\u0000바꿈'), '');
  assert.equal(f('줄\n바꿈'), '줄 바꿈'); // 줄바꿈은 공백 1칸으로
});
await test('isThanksPath: /thanks · /en/thanks · 끝 슬래시 허용, 하위·다른 경로 아님', () => {
  assert.equal(m.THANKS_PATH, '/thanks');
  for (const p of ['/thanks', '/thanks/', '/en/thanks', '/en/thanks/']) assert.equal(m.isThanksPath(p), true, p);
  for (const p of ['/thanks/x', '/en/thanks/x', '/runners', '/thank', '/', '/en', '/xthanks', '/ko/thanks']) assert.equal(m.isThanksPath(p), false, p);
});
await test('looksLikeEmail', () => {
  assert.equal(m.looksLikeEmail('a@b.co'), true);
  for (const s of ['', 'a', 'a@b', '@b.co', 'a b@c.co', 'a@b .co']) assert.equal(m.looksLikeEmail(s), false, s);
});
await test('mailResultText: 상태마다 다른 문구, 실패에도 "등록은 되었습니다"', () => {
  const seen = new Set();
  for (const status of ['sent', 'already', 'no_target', 'unconfigured', 'failed']) {
    const t = m.mailResultText({ status });
    assert.ok(t.length > 5);
    seen.add(t);
  }
  assert.equal(seen.size, 5);
  assert.match(m.mailResultText({ status: 'failed', message: 'x' }), /등록은 되었습니다/);
  assert.match(m.mailResultText({ status: 'unconfigured' }), /RESEND_API_KEY/);
});
await test('thanksMockOn: location 이 없으면(node) false', () => {
  assert.equal(m.thanksMockOn(), false);
});
await test('thanksMock: 공개 목록은 숨긴 사람 제외 · 이름 문자열만 · 이메일/메모 없음', async () => {
  const names = await m.mock.mockPublic();
  assert.ok(names.length >= 5);
  assert.ok(names.every((x) => typeof x === 'string'));
  const admin = await m.mock.mockAdminList();
  const hidden = admin.filter((r) => r.hidden).map((r) => r.displayName);
  assert.ok(hidden.length >= 1 && hidden.every((h) => !names.includes(h)));
  assert.ok(names.every((x) => !x.includes('@')));
});
await test('thanksMock: 같은 이메일 두 번째는 already · 닉네임만(대상 없음)은 no_target', async () => {
  const a = await m.mock.mockAdd('테스트A', 'x@example.com', '');
  assert.equal(a.mailTarget, true);
  assert.equal((await m.mock.mockSendMail(a.id)).status, 'sent');
  const b = await m.mock.mockAdd('테스트B', 'X@example.com', '');
  assert.equal((await m.mock.mockSendMail(b.id)).status, 'already');
  const c = await m.mock.mockAdd('아무개', '', '');
  assert.equal(c.mailTarget, false);
  assert.equal((await m.mock.mockSendMail(c.id)).status, 'no_target');
  await m.mock.mockDelete(a.id);
  assert.ok(!(await m.mock.mockAdminList()).some((r) => r.id === a.id));
});

/* ── 문구 ──────────────────────────────────────────────── */
await test('thanksText: 한/영 키가 같고, 비어 있지 않고, 빈 상태 문구가 있다', () => {
  const k = Object.keys(m.thanksKo).filter((x) => !x.endsWith('_one')).sort();
  const e = Object.keys(m.thanksEn).filter((x) => !x.endsWith('_one')).sort();
  assert.deepEqual(k, e);
  assert.ok(k.every((x) => x.startsWith('thanks.')));
  for (const key of k) assert.ok(m.thanksKo[key].length > 0 && m.thanksEn[key].length > 0, key);
  assert.equal(m.thanksT('ko', 'thanks.empty'), '첫 후원자를 기다려요');
  assert.match(m.thanksT('en', 'thanks.count', { n: 3 }), /3 supporters/);
  assert.equal(m.thanksT('en', 'thanks.count', { n: 1 }), '1 supporter');
  // 명예의 전당 문구에 금액·결제 강요가 없다
  const all = [...Object.values(m.thanksKo), ...Object.values(m.thanksEn)].join(' ');
  assert.ok(!/\d\s*원|₩|\$\d|\bUSD\b|꼭 후원|must donate/i.test(all));
});

/* ── 메일 문안 ─────────────────────────────────────────── */
await test('renderThanksEmail: 한국어·영어, 이름 이스케이프, 링크', () => {
  const ko = m.renderThanksEmail('<b>곰</b>', 'ko', 'https://marathon82.com/');
  assert.match(ko.subject, /후원/);
  assert.ok(ko.text.includes('https://marathon82.com/thanks'));
  assert.ok(!ko.text.includes('/en/thanks'));
  assert.ok(ko.html.includes('&lt;b&gt;곰&lt;/b&gt;') && !ko.html.includes('<b>곰'));
  assert.ok(ko.from.endsWith('<noreply@marathon82.com>'));
  const en = m.renderThanksEmail('Sunny', 'en');
  assert.match(en.subject, /Thank you/);
  assert.ok(en.text.includes('https://marathon82.com/en/thanks'));
  assert.ok(en.text.includes('Hello Sunny,'));
  assert.equal(m.renderThanksEmail('x', 'fr').subject, ko.subject); // 모르는 언어는 한국어
  assert.ok(m.renderThanksEmail('  ', 'ko').text.includes('후원자 님'));
  // 광고·금액 문구 없음
  assert.ok(!/\d\s*원|₩|\$\d/.test(ko.text + en.text));
});

/* ── 워커 라우트 (가짜 fetch) ──────────────────────────── */
const ID = '11111111-2222-3333-4444-555555555555';
const SECRET = 'TEST_RESEND_KEY_NOT_REAL';
const TOKEN = 'user-token-abc';

function fake({ admin = true, claim, resendStatus = 200, resendThrow = false, rpcFail = {} }) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, init, body });
    const u = String(url);
    if (u.endsWith('/rpc/is_admin')) return new Response(JSON.stringify(admin), { status: 200 });
    if (u.endsWith('/rpc/admin_thanks_claim_mail')) return rpcFail.claim ? new Response('{}', { status: 400 }) : new Response(JSON.stringify(claim), { status: 200 });
    if (u.endsWith('/rpc/admin_thanks_mail_result')) return rpcFail.result ? new Response('{}', { status: 500 }) : new Response('null', { status: 200 });
    if (u === 'https://api.resend.com/emails') {
      if (resendThrow) throw new Error('boom');
      return new Response(JSON.stringify({ id: 'msg_1', name: resendStatus === 200 ? undefined : 'validation_error' }), { status: resendStatus });
    }
    return new Response('{}', { status: 404 });
  };
  return { fn, calls };
}
const req = (opts = {}) =>
  new Request('https://marathon82.com/api/admin/thanks-mail', {
    method: opts.method ?? 'POST',
    headers: { ...(opts.noAuth ? {} : { Authorization: `Bearer ${TOKEN}` }), 'Content-Type': 'application/json' },
    body: opts.method === 'GET' ? undefined : JSON.stringify(opts.body ?? { id: ID }),
  });
const claimed = { status: 'claimed', email: 'member@example.com', lang: 'ko', name: '달리는곰' };
const results = (calls) => calls.filter((c) => String(c.url).endsWith('/admin_thanks_mail_result')).map((c) => c.body);
const resendCalls = (calls) => calls.filter((c) => c.url === 'https://api.resend.com/emails');
const allText = async (res) => JSON.stringify(await res.clone().json());

await test('라우트: GET → 405 · 토큰 없음 → 403 · 관리자 아님 → 403 (claim·Resend 안 부름)', async () => {
  const f = fake({ admin: false, claim: claimed });
  assert.equal((await m.thanksMailRoute(req({ method: 'GET' }), { RESEND_API_KEY: SECRET }, f.fn)).status, 405);
  assert.equal((await m.thanksMailRoute(req({ noAuth: true }), { RESEND_API_KEY: SECRET }, f.fn)).status, 403);
  const r = await m.thanksMailRoute(req(), { RESEND_API_KEY: SECRET }, f.fn);
  assert.equal(r.status, 403);
  assert.ok(f.calls.every((c) => String(c.url).endsWith('/rpc/is_admin')));
  assert.equal(resendCalls(f.calls).length, 0);
});
await test('라우트: Supabase 확인 실패(5xx) → 502', async () => {
  const fn = async () => new Response('x', { status: 503 });
  assert.equal((await m.thanksMailRoute(req(), {}, fn)).status, 502);
});
await test('라우트: id 가 uuid 아니면 400', async () => {
  const f = fake({ claim: claimed });
  assert.equal((await m.thanksMailRoute(req({ body: { id: 'x' } }), { RESEND_API_KEY: SECRET }, f.fn)).status, 400);
  assert.equal((await m.thanksMailRoute(req({ body: {} }), { RESEND_API_KEY: SECRET }, f.fn)).status, 400);
});
await test('라우트: 이미 보낸 주소(already) → Resend 안 부름', async () => {
  const f = fake({ claim: { status: 'already' } });
  const j = await (await m.thanksMailRoute(req(), { RESEND_API_KEY: SECRET }, f.fn)).json();
  assert.equal(j.status, 'already');
  assert.equal(j.ok, false);
  assert.equal(resendCalls(f.calls).length, 0);
});
await test('라우트: 대상 없음(no_target) · claim 이 null 이어도 → no_target', async () => {
  for (const claim of [{ status: 'no_target' }, null]) {
    const f = fake({ claim });
    const j = await (await m.thanksMailRoute(req(), { RESEND_API_KEY: SECRET }, f.fn)).json();
    assert.equal(j.status, 'no_target');
    assert.equal(resendCalls(f.calls).length, 0);
  }
});
await test('라우트: RESEND_API_KEY 없음 → unconfigured, 선점을 푼다(release=true)', async () => {
  const f = fake({ claim: claimed });
  const j = await (await m.thanksMailRoute(req(), {}, f.fn)).json();
  assert.equal(j.status, 'unconfigured');
  assert.equal(resendCalls(f.calls).length, 0);
  const r = results(f.calls);
  assert.equal(r.length, 1);
  assert.equal(r[0].p_release, true);
  assert.equal(r[0].p_id, ID);
});
await test('라우트: 발송 거절(422) → failed + 선점 풀기, 응답에 주소·키 없음', async () => {
  const f = fake({ claim: claimed, resendStatus: 422 });
  const res = await m.thanksMailRoute(req(), { RESEND_API_KEY: SECRET }, f.fn);
  const txt = await allText(res);
  const j = JSON.parse(txt);
  assert.equal(j.status, 'failed');
  assert.ok(!txt.includes('member@example.com') && !txt.includes(SECRET));
  const r = results(f.calls);
  assert.deepEqual([r[0].p_status, r[0].p_release], ['failed', true]);
});
await test('라우트: 연결 실패 → failed + 선점 풀기', async () => {
  const f = fake({ claim: claimed, resendThrow: true });
  const j = await (await m.thanksMailRoute(req(), { RESEND_API_KEY: SECRET }, f.fn)).json();
  assert.equal(j.status, 'failed');
  assert.equal(results(f.calls)[0].p_release, true);
});
await test('라우트: 성공 → sent, Resend 요청 모양 · 선점 안 풀고 sent 기록', async () => {
  const f = fake({ claim: { ...claimed, lang: 'en', name: 'Sunny' } });
  const res = await m.thanksMailRoute(req(), { RESEND_API_KEY: SECRET, SITE_ORIGIN: 'https://marathon82.com' }, f.fn);
  const j = await res.json();
  assert.equal(j.status, 'sent');
  assert.equal(j.ok, true);
  assert.equal(res.headers.get('Cache-Control'), 'private, no-store');
  const rc = resendCalls(f.calls);
  assert.equal(rc.length, 1);
  assert.equal(rc[0].init.headers.Authorization, `Bearer ${SECRET}`);
  assert.equal(rc[0].init.headers['Idempotency-Key'], `thanks-${ID}`);
  assert.deepEqual(rc[0].body.to, ['member@example.com']);
  assert.ok(rc[0].body.from.includes('<noreply@marathon82.com>'));
  assert.match(rc[0].body.subject, /Thank you/); // 회원 언어 en
  assert.ok(rc[0].body.text.includes('/en/thanks'));
  const r = results(f.calls);
  assert.deepEqual([r[0].p_status, r[0].p_release], ['sent', false]);
  // 사용자 토큰으로만 Supabase 를 불렀다 (서비스 키 없음)
  for (const c of f.calls.filter((x) => String(x.url).includes('/rpc/'))) assert.equal(c.init.headers.Authorization, `Bearer ${TOKEN}`);
});
await test('라우트: 보냈는데 기록 rpc 만 실패해도 sent (다시 보내지 않게 선점은 그대로)', async () => {
  const f = fake({ claim: claimed, rpcFail: { result: true } });
  const j = await (await m.thanksMailRoute(req(), { RESEND_API_KEY: SECRET }, f.fn)).json();
  assert.equal(j.status, 'sent');
  assert.ok(results(f.calls).every((x) => x.p_release === false));
});
await test('라우트: claim rpc 가 실패(0030 미적용 등) → failed, Resend 안 부름', async () => {
  const f = fake({ claim: claimed, rpcFail: { claim: true } });
  const j = await (await m.thanksMailRoute(req(), { RESEND_API_KEY: SECRET }, f.fn)).json();
  assert.equal(j.status, 'failed');
  assert.equal(resendCalls(f.calls).length, 0);
});

/* ── 배포 빌드에 가짜 데이터가 안 섞이게: 호출부가 DEV 분기 안에서만 import ── */
await test('lib/thanks.ts: thanksMock 은 import.meta.env.DEV 분기 안의 동적 import 뿐', () => {
  const src = readFileSync(join(root, 'src/lib/thanks.ts'), 'utf8');
  assert.ok(!/^import .*thanksMock/m.test(src), '정적 import 금지');
  const calls = src.split('\n').filter((l) => /await import\('\.\.\/dev\/thanksMock'\)/.test(l));
  assert.ok(calls.length >= 6, `동적 import ${calls.length}곳`);
  for (const line of calls) assert.ok(/import\.meta\.env\.DEV && mockOn\(\)/.test(line), line);
});

console.log(`\n통과 ${n}`);
