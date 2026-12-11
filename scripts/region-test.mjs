/**
 * 지역별 방문 집계 워커(worker/region.ts) 확인 (Supabase 는 안 부른다): node scripts/region-test.mjs
 *  · regionKey: request.cf → 'KR-11' 같은 키 (시·도 17개·이름으로 찾기·알 수 없는 시·도·해외·XX/T1·null)
 *  · 키 규칙이 0029 의 stat_region_hit 정규식과 같은지
 *  · visitRoute: 토큰 없음·GET·사이트 밖 요청·봇 → 부르지 않음 / 정상 → 한 번, 지역·IP 해시만 / fetch 가 실패·throw 해도 204
 */
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), 'region-test-'));
const out = join(tmp, 'region.mjs');
await build({ entryPoints: [join(root, 'worker/region.ts')], outfile: out, bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', logLevel: 'error' });
const { regionKey, visitRoute, KR_REGION_CODES } = await import(pathToFileURL(out).href);
rmSync(tmp, { recursive: true, force: true });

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

// ── regionKey ──
await test('한국 시·도 17개: regionCode 두 자리', () => {
  assert.equal(KR_REGION_CODES.length, 17);
  for (const c of KR_REGION_CODES) assert.equal(regionKey({ country: 'KR', regionCode: c }), `KR-${c}`);
});
await test('regionCode 가 KR-11 꼴이거나 소문자여도', () => {
  assert.equal(regionKey({ country: 'KR', regionCode: 'KR-11' }), 'KR-11');
  assert.equal(regionKey({ country: 'kr', regionCode: '41' }), 'KR-41');
});
await test('regionCode 가 없거나 이상하면 region 이름(영어)으로', () => {
  const t = (region, code) => assert.equal(regionKey({ country: 'KR', region }), `KR-${code}`, region);
  t('Seoul', '11'); t('Busan', '26'); t('Daegu', '27'); t('Incheon', '28'); t('Gwangju', '29'); t('Daejeon', '30'); t('Ulsan', '31');
  t('Sejong', '36'); t('Gyeonggi-do', '41'); t('Gyeonggi', '41'); t('Gangwon-do', '42'); t('Gangwon State', '42');
  t('North Chungcheong', '43'); t('Chungcheongbuk-do', '43'); t('South Chungcheong', '44'); t('Chungcheongnam-do', '44');
  t('North Jeolla', '45'); t('Jeollabuk-do', '45'); t('South Jeolla', '46'); t('Jeollanam-do', '46');
  t('North Gyeongsang', '47'); t('Gyeongsangbuk-do', '47'); t('South Gyeongsang', '48'); t('Gyeongsangnam-do', '48'); t('Jeju', '50');
  assert.equal(regionKey({ country: 'KR', regionCode: '99', region: 'Seoul' }), 'KR-11');
});
await test('한국인데 시·도를 모르면 KR', () => {
  assert.equal(regionKey({ country: 'KR' }), 'KR');
  assert.equal(regionKey({ country: 'KR', regionCode: '99', region: 'Atlantis' }), 'KR');
  assert.equal(regionKey({ country: 'KR', regionCode: '', region: '' }), 'KR');
});
await test('해외는 나라 코드만 (시·도·주 이름은 쓰지 않는다)', () => {
  assert.equal(regionKey({ country: 'JP', regionCode: '13', region: 'Tokyo' }), 'JP');
  assert.equal(regionKey({ country: 'us', regionCode: 'CA' }), 'US');
});
await test('알 수 없음(XX)·Tor(T1)·없음·이상한 값은 세지 않는다', () => {
  for (const cf of [undefined, null, {}, { country: 'XX' }, { country: 'T1' }, { country: '' }, { country: 'KOR' }, { country: '1' }, { country: 5 }])
    assert.equal(regionKey(cf), null, JSON.stringify(cf));
});

// ── 0029 의 키 규칙과 같은가 ──
const SQL = readFileSync(join(root, 'supabase/migrations/0029_ranking.sql'), 'utf8');
const m = SQL.match(/p_key !~ '(\^\(KR-\(([\d|]+)\)\|KR\|\[A-Z\]\{2\}\)\$)'/);
await test('SQL 키 정규식의 시·도 목록 = KR_REGION_CODES', () => {
  assert.ok(m, 'stat_region_hit 의 키 정규식을 못 찾음');
  assert.deepEqual(m[2].split('|'), [...KR_REGION_CODES]);
});
await test('regionKey 가 내는 모든 키가 SQL 정규식을 통과한다', () => {
  const re = new RegExp(m[1]);
  const keys = [
    ...KR_REGION_CODES.map((c) => regionKey({ country: 'KR', regionCode: c })),
    regionKey({ country: 'KR' }), regionKey({ country: 'JP' }), regionKey({ country: 'US' }), regionKey({ country: 'DE' }),
  ];
  for (const k of keys) assert.ok(re.test(k), k);
});

// ── visitRoute ──
const SB = 'https://zhwmfvkwtmakieatlqtz.supabase.co';
const TOKEN = 'test-token-0123456789abcdef';
const IP = '203.0.113.77';
function makeReq({ method = 'POST', cf = { country: 'KR', regionCode: '11', region: 'Seoul', city: 'Seoul', latitude: '37.5' }, ua = 'Mozilla/5.0 (iPhone)', ip = IP } = {}) {
  const req = new Request('https://marathon82.com/api/visit', { method, headers: { 'User-Agent': ua, 'cf-connecting-ip': ip, Referer: 'https://marathon82.com/' } });
  Object.defineProperty(req, 'cf', { value: cf });
  return req;
}
const fake = (impl) => {
  const calls = [];
  const fn = (url, init) => {
    calls.push({ url, init });
    return impl ? impl(url, init) : Promise.resolve(new Response('true'));
  };
  return { fn, calls };
};
const ctx = () => {
  const jobs = [];
  return { waitUntil: (p) => jobs.push(p), jobs };
};

await test('정상: 204, 한 번만 부르고 (키·토큰·IP 해시) 말고는 안 보낸다', async () => {
  const f = fake();
  const c = ctx();
  const res = await visitRoute(makeReq(), { REGION_STAT_TOKEN: TOKEN }, c, true, f.fn);
  await Promise.all(c.jobs);
  assert.equal(res.status, 204);
  assert.equal(c.jobs.length, 1, 'waitUntil 로 뒤에서 센다');
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, `${SB}/rest/v1/rpc/stat_region_hit`);
  const body = JSON.parse(f.calls[0].init.body);
  assert.deepEqual(Object.keys(body).sort(), ['p_client', 'p_key', 'p_token']);
  assert.equal(body.p_key, 'KR-11');
  assert.equal(body.p_token, TOKEN);
  assert.match(body.p_client, /^[0-9a-f]{64}$/);
  const raw = JSON.stringify(f.calls[0].init);
  assert.ok(!raw.includes(IP), '원본 IP 는 보내지 않는다');
  assert.ok(!/Seoul|37\.5|iPhone/.test(raw), '도시·좌표·UA 는 보내지 않는다');
});
await test('ctx 가 없으면 기다렸다 센다', async () => {
  const f = fake();
  const res = await visitRoute(makeReq(), { REGION_STAT_TOKEN: TOKEN }, undefined, true, f.fn);
  assert.equal(res.status, 204);
  assert.equal(f.calls.length, 1);
});
await test('같은 IP 는 같은 해시, 다른 IP 는 다른 해시', async () => {
  const f = fake();
  for (const ip of [IP, IP, '198.51.100.5']) await visitRoute(makeReq({ ip }), { REGION_STAT_TOKEN: TOKEN }, undefined, true, f.fn);
  const h = f.calls.map((c) => JSON.parse(c.init.body).p_client);
  assert.equal(h[0], h[1]);
  assert.notEqual(h[0], h[2]);
});
await test('해외 방문은 나라 코드', async () => {
  const f = fake();
  await visitRoute(makeReq({ cf: { country: 'JP', regionCode: '13' } }), { REGION_STAT_TOKEN: TOKEN }, undefined, true, f.fn);
  assert.equal(JSON.parse(f.calls[0].init.body).p_key, 'JP');
});
await test('토큰 없음 / 공백 토큰 → 부르지 않고 204', async () => {
  for (const env of [{}, { REGION_STAT_TOKEN: '' }, { REGION_STAT_TOKEN: '   ' }]) {
    const f = fake();
    const res = await visitRoute(makeReq(), env, ctx(), true, f.fn);
    assert.equal(res.status, 204);
    assert.equal(f.calls.length, 0);
  }
});
await test('GET · 사이트 밖 요청 · 봇 · 지역 모름 → 부르지 않고 204', async () => {
  const cases = [
    [makeReq({ method: 'GET' }), true],
    [makeReq(), false],
    [makeReq({ ua: 'Googlebot/2.1' }), true],
    [makeReq({ ua: 'Mozilla/5.0 HeadlessChrome/120' }), true],
    [makeReq({ cf: { country: 'XX' } }), true],
    [makeReq({ cf: null }), true],
  ];
  for (const [req, from] of cases) {
    const f = fake();
    const res = await visitRoute(req, { REGION_STAT_TOKEN: TOKEN }, ctx(), from, f.fn);
    assert.equal(res.status, 204);
    assert.equal(f.calls.length, 0);
  }
});
await test('DB 호출이 reject·throw 해도 예외 없이 204', async () => {
  for (const impl of [() => Promise.reject(new Error('boom')), () => { throw new Error('sync boom'); }]) {
    const f = fake(impl);
    const c = ctx();
    const res = await visitRoute(makeReq(), { REGION_STAT_TOKEN: TOKEN }, c, true, f.fn);
    await Promise.all(c.jobs);
    assert.equal(res.status, 204);
  }
});
await test('응답에는 지역·건수 정보가 없다', async () => {
  const res = await visitRoute(makeReq(), { REGION_STAT_TOKEN: TOKEN }, undefined, true, fake().fn);
  assert.equal(await res.text(), '');
  assert.equal(res.headers.get('Cache-Control'), 'private, no-store');
});

console.log(`region-test: ${n}개 통과`);
