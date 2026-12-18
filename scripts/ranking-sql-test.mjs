/**
 * 0029_ranking.sql 확인 (로컬 PGlite, 실제 DB 는 건드리지 않는다): node scripts/ranking-sql-test.mjs
 *  ① 파일 모양(0019 형식: begin…commit·사전·사후 점검·되돌리기 주석, 공개 rpc 가 내보내지 않는 칸, security definer 마다 search_path …)
 *  ② 상수 일치: wma_factors insert ↔ src/lib/ageGraded.ts 표, 이상 기록·종목 범위·19세 규칙 ↔ src/lib/ranking.ts, 시·도 규칙 ↔ places.ts
 *  ③ 실제로 돌려 본다: 0001~0019 위에 0029 를 두 번 → 켠 사람만 나오는지·정지·만 19세 미만·생년 없음·이상 기록 제외, 인증(링크→관리자 확인→
 *     기록 고치면 풀림), 사용자가 인증 칸을 못 쓰는지, 지역 집계(토큰·키 형식)·공개 %·관리자 건수, 그리고 SQL 결과 = TS rankEntries 결과.
 */
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeDb } from './alerts-db.mjs';

const root = new URL('../', import.meta.url).pathname;
const read = (p) => readFileSync(resolve(root, p), 'utf8');
const SQL = read('supabase/migrations/0029_ranking.sql');
let pass = 0;
let fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) pass++;
  else fail++;
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${!cond && extra ? ` — ${extra}` : ''}`);
};

// ── TS 쪽 (esbuild 로 임시 묶음) ──
const tmp = mkdtempSync(join(tmpdir(), 'ranking-sql-'));
const out = join(tmp, 'lib.mjs');
await build({
  stdin: {
    contents: "export * from './src/lib/ageGraded.ts'; export * from './src/lib/ranking.ts'; export { PROVINCES, provinceOf } from './src/lib/places.ts';",
    resolveDir: root,
    loader: 'ts',
  },
  outfile: out,
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  logLevel: 'error',
});
const T = await import(pathToFileURL(out).href);
rmSync(tmp, { recursive: true, force: true });

// ───────────────────────── ① 파일 모양 ─────────────────────────
ok(/^begin;$/m.test(SQL) && /^commit;$/m.test(SQL), 'begin … commit 한 트랜잭션');
ok(SQL.includes('[0] 사전 점검') && SQL.includes('[9] 사후 점검'), '사전·사후 점검');
ok(/되돌리기/.test(SQL.slice(SQL.indexOf('\ncommit;\n'))), '맨 아래 되돌리기 주석');
ok(!/create (or replace )?function public\.stat_hit\b/i.test(SQL), 'stat_hit 을 다시 정의하지 않는다 (0024 와 충돌 없음)');
// security definer 함수는 모두 set search_path
{
  const defs = SQL.slice(0, SQL.indexOf('\ncommit;\n')).split(/^create or replace function /m).slice(1).map((c) => [c, c.slice(0, c.indexOf('('))]);
  const sd = defs.filter(([c]) => /security definer/i.test(c.slice(0, c.indexOf('\nrevoke'))));
  const bad = sd.filter(([c]) => !/set search_path/i.test(c.slice(0, c.indexOf('\nrevoke')))).map(([, n]) => n);
  ok(sd.length >= 12 && bad.length === 0, `security definer 함수 ${sd.length}개 전부 search_path 고정`, bad.join(','));
}
// 공개 rpc 반환 칸
function returnsOf(fn) {
  const m = SQL.match(new RegExp(`function public\\.${fn}\\([\\s\\S]*?returns table \\(([\\s\\S]*?)\\)\\s*language`, 'i'));
  return m ? m[1] : '';
}
const FORBID = ['birth_year', 'user_id', 'result_url', 'verify_note', 'email'];
for (const fn of ['public_ranking', 'public_runners', 'public_runner_map', 'public_region_share']) {
  const r = returnsOf(fn);
  ok(r !== '' && FORBID.every((c) => !new RegExp(`\\b${c}\\b`).test(r)), `${fn} 반환에 생년·사용자 id·인증 링크·메모·이메일 없음`);
}
ok(/finish_sec/.test(returnsOf('public_ranking')), 'public_ranking 은 기록(finish_sec)을 낸다 (기록 순위라서)');
ok(!/finish_sec/.test(returnsOf('public_runners')) && !/finish_sec/.test(returnsOf('public_runner_map')), 'public_runners·public_runner_map 에는 기록(초) 없음');
ok(/_ranking_pool[\s\S]*?show_in_ranking[\s\S]*?birth_year is not null[\s\S]*?>= 20[\s\S]*?banned_until/.test(SQL), '[공개 조건] show_in_ranking·생년·20 이상·정지 가 한 곳(_ranking_pool)에 있다');
ok(/show_in_ranking boolean not null default false/.test(SQL), 'show_in_ranking 기본 false');
ok(/stat_region_hit[\s\S]*?private_settings[\s\S]*?digest\(p_token, 'sha256'\)/.test(SQL), 'stat_region_hit 이 토큰(해시) 검사를 한다');
ok(/revoke all on public\.private_settings from public, anon, authenticated/.test(SQL), 'private_settings 는 anon·authenticated 권한 전부 revoke');
{
  const re = SQL.match(/p_key !~ '(\^\(KR-\(([\d|]+)\)\|KR\|\[A-Z\]\{2\}\)\$)'/);
  ok(!!re, 'stat_region_hit key 정규식');
  const codes = re ? re[2].split('|') : [];
  ok(codes.length === 17, '시·도 코드 17개', String(codes.length));
}

// ───────────────────────── ② 상수 일치 ─────────────────────────
{
  const rows = [...SQL.matchAll(/\('(full|half|10k)','([MF])',(\d+),([\d.]+)\)/g)];
  ok(rows.length === 576, 'wma_factors insert 576행', String(rows.length));
  let diff = 0;
  for (const [, d, g, a, f] of rows) if (Math.abs(T.ageFactor(d, g, Number(a)) - Number(f)) > 1e-9) diff++;
  ok(diff === 0, 'wma_factors insert 값 = ageGraded.ts 표 전부', `${diff}곳 다름`);
  const oc = [...SQL.matchAll(/\('(full|half|10k)', '([MF])', (\d+)\)/g)];
  ok(oc.length === 6 && oc.every(([, d, g, s]) => T.OPEN_CLASS_SEC[d][g] === Number(s)), 'wma_open_class = OPEN_CLASS_SEC');
}
{
  const s = SQL.match(/ranking_sane[\s\S]*?else false end/)[0];
  const got = {};
  for (const [, d, lo, hi] of s.matchAll(/when '(full|half|10k)'\s+then p_sec between (\d+) and (\d+)/g)) got[d] = [Number(lo), Number(hi)];
  ok(['full', 'half', '10k'].every((d) => got[d]?.[0] === T.SANITY[d].minSec && got[d]?.[1] === T.SANITY[d].maxSec), '이상 기록 범위: SQL = SANITY', JSON.stringify(got));
  const dd = SQL.match(/function public\.ranking_dist[\s\S]*?\$\$;/)[0];
  const rng = [...dd.matchAll(/p_km between ([\d.]+) and ([\d.]+) then '(full|half|10k)'/g)];
  ok(rng.length === 3 && rng.every(([, lo, hi, d]) => Number(lo) === T.DISTANCE_RANGE[d].min && Number(hi) === T.DISTANCE_RANGE[d].max), '종목 거리 범위: SQL = DISTANCE_RANGE');
  ok(new RegExp(`- p\\.birth_year >= ${T.MIN_YEAR_DIFF}\\b`).test(SQL), '19세 규칙: SQL 의 20 = MIN_YEAR_DIFF');
}

// ───────────────────────── ③ 실제로 돌려 본다 ─────────────────────────
const db = await makeDb();
await db.exec(`alter table public.races add column if not exists discipline text`);
const mig = (f) => read(`supabase/migrations/${f}`);
for (const f of ['0014_community.sql', '0015_admin_edit.sql', '0016_event.sql', '0017_alert_send.sql', '0018_push.sql', '0019_participation.sql']) {
  try {
    await db.exec(mig(f));
  } catch (e) {
    ok(false, `선행 ${f}`, e.message);
  }
}
// Supabase 는 public 표에 API 역할 권한을 기본으로 준다 (alerts-db.mjs 의 기본 권한은 0013 뒤에 켜져서 profiles 에는 없다)
await db.exec(`grant select, update on public.profiles to authenticated; grant select on public.profiles to anon;`);
let e1 = null;
let e2 = null;
try {
  await db.exec(SQL);
} catch (e) {
  e1 = e.message;
}
ok(e1 == null, '0029 첫 실행', e1 ?? '');
try {
  await db.exec(SQL);
} catch (e) {
  e2 = e.message;
}
ok(e2 == null, '0029 두 번째 실행 (두 번 돌려도 같은 결과)', e2 ?? '');
if (e1 || e2) {
  console.log(`\n통과 ${pass} / 실패 ${fail}`);
  process.exit(1);
}

const q = async (sql, params) => (await db.query(sql, params)).rows;
async function err(sql, params) {
  try {
    await (params ? db.query(sql, params) : db.exec(sql));
    return null;
  } catch (e) {
    return e.message;
  }
}
async function as(role, uid = '') {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  if (role) await db.exec(`set role ${role}`);
}
await as(null);

ok((await q(`select count(*)::int n from public.wma_factors`))[0].n === 576, 'wma_factors 576행');
ok((await q(`select count(*)::int n from public.profiles where show_in_ranking`))[0].n === 0, '처음엔 아무도 공개로 켜지 않은 상태');

// SQL 쪽 age_graded = TS ageGraded (여러 점)
{
  let bad = 0;
  for (const [d, g, age, sec] of [['full', 'M', 40, 11400], ['full', 'F', 35, 12600], ['half', 'M', 55, 6000], ['10k', 'F', 62, 3000], ['full', 'M', 19, 9000], ['10k', 'M', 100, 9000]]) {
    const r = (await q(`select public.age_graded($1,$2,$3,$4) v`, [d, g, age, sec]))[0].v;
    if (Math.abs(Number(r) - T.ageGraded(d, g, age, sec)) > 0.0101) bad++;
  }
  ok(bad === 0, 'SQL age_graded = TS ageGraded');
  ok((await q(`select public.age_graded('full','M',4,10000) v`))[0].v == null && (await q(`select public.age_graded('full','M',101,10000) v`))[0].v == null, '표 밖 나이는 null');
}
// 시·도 규칙: 실제 대회 목록의 국내 city_ko 전부 SQL = places.ts provinceOf
{
  const data = JSON.parse(read('public/data.json'));
  const cities = [...new Set(data.races.filter((r) => r.country_code === 'KR').map((r) => r.city_ko))];
  let bad = [];
  for (const c of cities) {
    const s = (await q(`select public.kr_province_id($1) v`, [c]))[0].v;
    if ((s ?? null) !== (T.provinceOf({ city_ko: c }) ?? null)) bad.push(c);
  }
  ok(cities.length > 20 && bad.length === 0, `kr_province_id = provinceOf (국내 도시 ${cities.length}종)`, bad.slice(0, 5).join(','));
}

// ── 사용자·대회 ──
const KY = T.kstYear();
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const USERS = [
  // n, 닉네임, 나이(= KY - 출생), 성별, 공개 켬
  [1, '러너1', 40, 'M', true],
  [2, '러너2', 35, 'F', true],
  [3, '러너3', 18, 'M', true], // 만 19세 미만
  [4, '러너4', null, 'M', true], // 생년 없음
  [5, '러너5', 30, 'M', false], // 안 켬
  [6, '러너6', 50, 'F', true], // 정지 중
  [7, '러너7', 45, 'M', true], // 정지가 끝남
  [8, '러너8', 33, null, true], // 성별 없음
  [9, '러너9', 19, 'F', true], // 올해-생년 = 19 → 제외
  [10, '러너10', 20, 'M', true], // = 20 → 포함
  [11, '점검러너', 44, 'M', false],
];
for (const [n, nick] of USERS) {
  await db.query(`insert into auth.users(id, email) values ($1, $2)`, [id(n), `u${n}@example.com`]);
  await db.query(`update public.profiles set nickname = $2 where id = $1`, [id(n), nick]);
}
// 관리자 지정은 트리거(guard_is_admin)가 막으므로 트리거를 잠깐 끄고 넣는다 (운영에서는 admin_emails 로 지정)
await db.exec(`set session_replication_role = replica`);
await db.query(`update public.profiles set is_admin = true where id = $1`, [id(11)]);
await db.exec(`set session_replication_role = origin`);
await db.query(`update auth.users set email_confirmed_at = now() where id = $1`, [id(11)]); // 0012 is_admin() 은 메일 인증을 마친 계정만
await db.query(`update public.profiles set banned_until = now() + interval '10 days' where id = $1`, [id(6)]);
await db.query(`update public.profiles set banned_until = now() - interval '1 day' where id = $1`, [id(7)]);
for (const [n, , age, gender, show] of USERS) {
  await db.query(
    `update public.profiles set show_in_ranking = $2, birth_year = $3, gender = $4, ranking_province = $5 where id = $1`,
    [id(n), show, age == null ? null : KY - age, gender, n === 1 ? 'seoul' : n === 2 ? 'busan' : null],
  );
}
const RACES = [
  ['seoul-m', '서울', 'KR', '2026-03-15'],
  ['busan-h', '부산 해운대', 'KR', '2026-10-10'],
  ['gimhae', '경남 김해', 'KR', '2026-11-01'],
  ['gwangju-gg', '경기 광주', 'KR', '2026-05-01'],
  ['tokyo', '도쿄', 'JP', '2027-03-07'],
  ['boston', '보스턴', 'US', '2027-04-19'],
];
for (const [rid, city, cc, date] of RACES) {
  await db.query(
    `insert into public.races(id, name_ko, name_en, city_ko, country_ko, country_code, region, race_date, entry_type, official_url)
     values ($1, $1, $1, $2, $3, $3, '기타', $4, 'open', 'https://example.com/')`,
    [rid, city, cc, date],
  );
}
const FULL = 42.195;
const HALF = 21.0975;
// [사용자, 대회, 종목 이름, km, 기록(초), 횟수, 마지막 해]
const RECS = [
  [1, 'seoul-m', '풀', FULL, 11400, 3, KY - 1],
  [1, 'busan-h', '하프', HALF, 5400, 1, KY - 1],
  [1, 'tokyo', '풀', FULL, 6600, 2, KY - 1], // 풀 1:50:00 → 이상 기록(제외)
  [2, 'seoul-m', '풀', FULL, 12600, 1, KY - 1],
  [2, 'busan-h', '10km', 10, 1200, 1, KY - 1], // 10km 20:00 → 이상 기록
  [2, 'boston', '하프', HALF, 6600, 1, KY - 1],
  [3, 'seoul-m', '풀', FULL, 10200, 1, KY - 1],
  [4, 'seoul-m', '풀', FULL, 10300, 1, KY - 1],
  [5, 'seoul-m', '풀', FULL, 10400, 1, KY - 1],
  [6, 'seoul-m', '풀', FULL, 10500, 1, KY - 1],
  [7, 'seoul-m', '풀', FULL, 14400, 1, KY - 1],
  [8, 'seoul-m', '풀', FULL, 12000, 1, KY - 1],
  [9, 'seoul-m', '풀', FULL, 10600, 1, KY - 1],
  [10, 'seoul-m', '풀', FULL, 10800, 1, KY - 1],
  [10, 'gimhae', '10km', 10, 2700, 1, KY - 2],
  [10, 'gwangju-gg', '건강달리기', null, 3000, 1, KY - 2], // 종목 모름 → 순위 대상 아님
];
for (const [n, rid, label, km, sec, cnt, ly] of RECS) {
  await db.query(
    `insert into public.user_races(user_id, race_id, status, distance, distance_km, finish_sec, participation_count, last_year)
     values ($1,$2,'finished',$3,$4,$5,$6,$7)`,
    [id(n), rid, label, km, sec, cnt, ly],
  );
}
// 종목 거리 없이 이름만 있는 풀 기록 (distance_km null → 이름으로 분류)
await db.query(`insert into public.races(id, name_ko, name_en, city_ko, country_ko, country_code, region, race_date, entry_type, official_url)
  values ('nokm','nokm','nokm','서울','KR','KR','기타','2026-06-01','open','https://example.com/')`);
await db.query(`insert into public.user_races(user_id, race_id, status, distance, distance_km, finish_sec, last_year) values ($1,'nokm','finished','풀',null,11000,$2)`, [id(10), KY - 1]);

const key = async (n) => (await q(`select ranking_key k from public.profiles where id = $1`, [id(n)]))[0].k;
const keys = Object.fromEntries(await Promise.all(USERS.map(async ([n]) => [n, await key(n)])));
const rank = async (...a) => (await q(`select * from public.public_ranking($1,$2,$3,$4,$5)`, a));
const names = (rows) => rows.map((r) => r.nickname);

await as('anon');
// 전체(미인증 포함): 러너1·2·7·8·10 만. 3(만 19세 미만)·4(생년 없음)·5(안 켬)·6(정지)·9(19) 는 안 나온다
{
  const r = await rank('full', null, null, false, 50);
  ok(JSON.stringify(names(r)) === JSON.stringify(['러너10', '러너1', '러너8', '러너2', '러너7']), '풀 순위(기록 짧은 순): 공개 조건을 통과한 5명', names(r).join(','));
  ok(!names(r).some((n) => ['러너3', '러너4', '러너5', '러너6', '러너9'].includes(n)), '만 19세 미만·생년 없음·안 켬·정지·19 는 제외');
  const u1 = r.find((x) => x.nickname === '러너1');
  ok(u1.finish_sec === 11400 && u1.race_id === 'seoul-m', '러너1 풀 최고 = 3:10:00 (1:50:00 이상 기록은 제외)');
  ok(u1.decade === 40 && u1.gender === 'M' && u1.province === 'seoul' && u1.distance === 'full', '나이대·성별·시·도·종목');
  ok(r.find((x) => x.nickname === '러너10').finish_sec === 10800, '거리 없이 이름만 있는 풀(3:03:20)이 아니라 더 빠른 3:00:00');
  ok(r.find((x) => x.nickname === '러너8').age_graded === null, '성별 없는 러너는 종목별에 나오되 점수 null');
  ok(r.every((x) => !('birth_year' in x) && !('user_id' in x) && !('result_url' in x) && !('email' in x)), '반환 칸에 생년·사용자 id·링크·이메일 없음');
}
ok((await rank('full', null, null, true, 50)).length === 0, '인증 기록만(기본)은 아직 0명');
ok((await rank('bad', null, null, false, 50)).length === 0 && (await rank('full', 'X', null, false, 50)).length === 0, '이상한 종목·성별 값은 빈 결과');
{
  const half = await rank('half', null, null, false, 50);
  ok(JSON.stringify(names(half)) === JSON.stringify(['러너1', '러너2']), '하프 순위', names(half).join(','));
  const k10 = await rank('10k', null, null, false, 50);
  ok(JSON.stringify(names(k10)) === JSON.stringify(['러너10']), '10km: 20:00 기록(이상)은 제외', names(k10).join(','));
  const f = await rank('full', 'F', null, false, 50);
  ok(JSON.stringify(names(f)) === JSON.stringify(['러너2']), '성별 필터 (여자 풀)');
  const d = await rank('full', null, 40, false, 50);
  ok(JSON.stringify(names(d)) === JSON.stringify(['러너1', '러너7']), '나이대 필터 (40대)', names(d).join(','));
  const all = await rank('all', null, null, false, 50);
  ok(!names(all).includes('러너8') && all.every((x) => x.age_graded != null), '종합: 성별 없는 러너 제외, 점수 있는 사람만');
  ok(all.every((x, i) => i === 0 || Number(all[i - 1].age_graded) >= Number(x.age_graded)), '종합: 점수 높은 순');
  ok(new Set(names(all)).size === all.length, '종합도 러너당 1행');
}

// ── SQL 결과 = TS rankEntries ──
{
  await as(null);
  const rows = await q(`
    select p.ranking_key rid, p.nickname, p.ranking_province prov, p.birth_year, p.gender, p.show_in_ranking, p.banned_until,
           u.race_id, u.distance_km, u.distance, u.finish_sec, coalesce(u.last_year, extract(year from r.race_date)::int) yr, (u.verified_at is not null) verified
      from public.user_races u join public.profiles p on p.id = u.user_id join public.races r on r.id = u.race_id
     where u.status = 'finished' and u.finish_sec is not null`);
  const inputs = rows.map((r) => ({
    runner_id: r.rid, nickname: r.nickname, province: r.prov, birthYear: r.birth_year, gender: r.gender, showInRanking: r.show_in_ranking,
    bannedUntil: r.banned_until ? new Date(r.banned_until).toISOString() : null, race_id: r.race_id,
    distance_km: r.distance_km == null ? null : Number(r.distance_km), distance_label: r.distance, finish_sec: r.finish_sec, year: r.yr, verified: r.verified,
  }));
  let mismatch = [];
  await as('anon');
  for (const [dist, gender, decade] of [['full', null, null], ['half', null, null], ['10k', null, null], ['all', null, null], ['full', 'M', null], ['full', 'F', null], ['all', 'M', 40], ['all', 'F', null], ['full', null, 30]]) {
    const s = await rank(dist, gender, decade, false, 100);
    const t = T.rankEntries(inputs, { distance: dist, gender, decade, verifiedOnly: false });
    const a = JSON.stringify(s.map((x) => [x.rank, x.nickname, x.finish_sec, x.race_id, x.distance]));
    const b = JSON.stringify(t.map((x) => [x.rank, x.nickname, x.finish_sec, x.race_id, x.distance]));
    if (a !== b) mismatch.push(`${dist}/${gender}/${decade}: SQL ${a} ≠ TS ${b}`);
  }
  ok(mismatch.length === 0, 'SQL public_ranking = TS rankEntries (9가지 조합)', mismatch[0]);
}

// ── 많이 뛴 러너 · 러너 지도 ──
{
  const r = await q(`select * from public.public_runners('count', 50)`);
  const u1 = r.find((x) => x.nickname === '러너1');
  ok(u1 && u1.finish_count === 6, '러너1 완주 횟수 = 3+1+2 = 6 (참가 횟수 반영)', JSON.stringify(u1));
  ok(u1 && Number(u1.total_km) === Math.round((FULL * 5 + HALF) * 10) / 10, '총 거리 = Σ 거리×횟수', String(u1?.total_km));
  ok(u1.country_count === 2 && u1.province_count === 2, '나라 수 2(KR·JP) · 시·도 수 2(서울·부산)');
  ok(!names(r).some((n) => ['러너3', '러너4', '러너5', '러너6', '러너9'].includes(n)), '공개 조건 밖은 제외');
  ok(r.every((x, i) => i === 0 || r[i - 1].finish_count >= x.finish_count), '완주 횟수 순');
  ok(r.every((x) => !('finish_sec' in x) && !('user_id' in x)), '러너 목록에 기록(초)·사용자 id 없음');
  const c = await q(`select * from public.public_runners('countries', 50)`);
  ok(c.every((x, i) => i === 0 || c[i - 1].country_count >= x.country_count), '방문 나라 수 순');
  const m = await q(`select * from public.public_runner_map($1)`, [keys[1]]);
  ok(m.length === 3 && m.every((x) => !('finish_sec' in x) && !('user_id' in x)), '러너1 지도: 완주 3곳, 기록 없음');
  ok((await q(`select * from public.public_runner_map($1)`, [keys[5]])).length === 0, '안 켠 러너의 지도는 0행');
  ok((await q(`select * from public.public_runner_map($1)`, [keys[6]])).length === 0, '정지 중 러너의 지도는 0행');
  ok((await q(`select * from public.public_runner_map($1)`, [keys[3]])).length === 0, '만 19세 미만 러너의 지도는 0행');
  ok((await q(`select * from public.public_runner_map(null)`)).length === 0, 'null 키는 0행');
}

// ── 끄면 즉시 빠진다 ──
await as('authenticated', id(1));
ok((await q(`select * from public.set_ranking_profile(false, $1, 'M', 'seoul')`, [KY - 40]))[0].show_in_ranking === false, '러너1 이 공개를 끈다');
await as('anon');
ok(!names(await rank('full', null, null, false, 50)).includes('러너1'), '끄자마자 순위에서 빠짐');
ok(!(await q(`select * from public.public_runners('count', 50)`)).some((x) => x.nickname === '러너1'), '끄자마자 러너 목록에서 빠짐');
ok((await q(`select * from public.public_runner_map($1)`, [keys[1]])).length === 0, '끄자마자 지도도 비공개');
await as('authenticated', id(1));
await db.query(`select * from public.set_ranking_profile(true, $1, 'M', 'seoul')`, [KY - 40]);

// ── 본인 설정 rpc ──
{
  await as('authenticated', id(2));
  const me = (await q(`select * from public.my_ranking_profile()`))[0];
  ok(me.show_in_ranking === true && me.birth_year === KY - 35 && me.gender === 'F' && me.province === 'busan', 'my_ranking_profile');
  ok((await err(`select * from public.set_ranking_profile(true, ${KY + 1}, 'F', 'busan')`)) != null, '미래 출생연도는 거절');
  ok((await err(`select * from public.set_ranking_profile(true, 1990, 'X', 'busan')`)) != null, '이상한 성별은 거절');
  ok((await err(`select * from public.set_ranking_profile(true, 1990, 'F', 'atlantis')`)) != null, '없는 시·도는 거절');
  await as('anon');
  ok((await err(`select * from public.my_ranking_profile()`)) != null && (await err(`select * from public.set_ranking_profile(true, 1990, 'F', null)`)) != null, 'anon 은 본인 rpc 를 못 쓴다');
  await as('authenticated', id(2));
  // 직접 UPDATE 로 공개용 키는 못 바꾼다
  const before = await key(2);
  await db.query(`update public.profiles set ranking_key = gen_random_uuid() where id = $1`, [id(2)]);
  await as(null);
  ok((await key(2)) === before, '본인이 직접 UPDATE 해도 ranking_key 는 그대로');
}

// ── 기록 인증 ──
{
  await as('authenticated', id(1));
  ok((await err(`update public.user_races set result_url = 'https://x.example/r' where race_id = 'seoul-m'`)) != null, '사용자는 result_url 을 직접 쓸 수 없다 (칸 권한)');
  ok((await err(`update public.user_races set verified_at = now() where race_id = 'seoul-m'`)) != null, '사용자는 verified_at 을 직접 쓸 수 없다');
  ok((await err(`select public.set_record_result_url('seoul-m', 'http://insecure.example/r')`)) != null, 'http 링크 거절');
  ok((await err(`select public.set_record_result_url('seoul-m', 'https://a b')`)) != null, '공백 든 링크 거절');
  ok((await err(`select public.set_record_result_url('seoul-m', 'javascript:alert(1)')`)) != null, 'javascript: 거절');
  ok((await err(`select public.set_record_result_url('busan-h', '${'https://x.example/'.padEnd(305, 'a')}')`)) != null, '300자 넘는 링크 거절');
  ok((await err(`select public.set_record_result_url('tokyo-nope', 'https://x.example/r')`)) != null, '내 완주 기록이 아닌 대회는 거절');
  ok((await err(`select public.set_record_result_url('seoul-m', 'https://results.example.com/r/123')`)) == null, '링크 붙이기');
  const proof = await q(`select * from public.my_record_proof()`);
  ok(proof.length === 1 && proof[0].result_url === 'https://results.example.com/r/123' && proof[0].verified === false, 'my_record_proof: 링크·미인증');
  await as('authenticated', id(2));
  ok((await q(`select * from public.my_record_proof()`)).length === 0, '다른 사람의 인증 정보는 안 보인다');
  ok((await err(`select * from public.admin_pending_records(10)`)) != null && (await err(`select public.admin_verify_record('${id(1)}','seoul-m',true,null)`)) != null, '관리자가 아니면 인증 rpc 거절');
  ok((await err(`select * from public.admin_region_stats(30)`)) != null, '관리자가 아니면 지역 숫자 거절');
  await as('anon');
  ok((await err(`select * from public.admin_pending_records(10)`)) != null, 'anon 은 관리 rpc 실행 불가');
  await as('authenticated', id(11));
  const pend = await q(`select * from public.admin_pending_records(10)`);
  ok(pend.length === 1 && pend[0].nickname === '러너1' && pend[0].race_id === 'seoul-m' && pend[0].result_url.startsWith('https://'), '관리자: 인증 대기 1건');
  await db.query(`select public.admin_verify_record($1, 'seoul-m', true, null)`, [id(1)]);
  ok((await q(`select * from public.admin_pending_records(10)`)).length === 0, '인증하면 대기에서 빠진다');
  await as('anon');
  const v = await rank('full', null, null, true, 50);
  ok(JSON.stringify(names(v)) === JSON.stringify(['러너1']) && v[0].verified === true, '인증 기록만 순위: 러너1 만');
  await as('authenticated', id(1));
  ok((await q(`select * from public.my_record_proof()`))[0].verified === true, '본인에게도 인증됨으로 보인다');
  // 기록을 고치면 인증이 풀린다
  await db.query(`update public.user_races set finish_sec = 11300 where race_id = 'seoul-m'`);
  ok((await q(`select * from public.my_record_proof()`))[0].verified === false, '기록(finish_sec)을 고치면 인증이 풀린다');
  await as('anon');
  ok((await rank('full', null, null, true, 50)).length === 0, '풀려서 인증 순위에서 빠진다');
  // 다시 인증 → 링크를 바꾸면 풀림
  await as('authenticated', id(11));
  await db.query(`select public.admin_verify_record($1, 'seoul-m', true, null)`, [id(1)]);
  await as('authenticated', id(1));
  await db.query(`select public.set_record_result_url('seoul-m', 'https://results.example.com/r/999')`);
  ok((await q(`select * from public.my_record_proof()`))[0].verified === false, '링크를 바꾸면 인증이 풀린다');
  // 반려: 링크는 비우고 사유만 남는다
  await as('authenticated', id(11));
  await db.query(`select public.admin_verify_record($1, 'seoul-m', false, '링크의 이름이 다릅니다')`, [id(1)]);
  await as('authenticated', id(1));
  const rj = (await q(`select * from public.my_record_proof()`))[0];
  ok(rj.result_url == null && rj.verified === false && rj.verify_note === '링크의 이름이 다릅니다', '반려: 링크 비움 + 사유가 본인에게 보인다');
  // 인증 칸으로 INSERT 도 못 한다
  await db.query(`delete from public.user_races where race_id = 'gwangju-gg' and user_id = $1`, [id(10)]).catch(() => {});
  await as('authenticated', id(1));
  ok((await err(`insert into public.user_races(race_id, status, finish_sec, result_url) values ('gimhae','finished',3000,'https://x.example/r')`)) != null, '사용자 INSERT 로 result_url 을 못 넣는다');
  await as(null);
  ok((await err(`update public.user_races set verified_at = now() where user_id = '${id(1)}' and race_id = 'busan-h'`)) != null, '링크 없이 verified_at 만 넣으면 DB 가 막는다 (check)');
  ok((await err(`update public.user_races set result_url = 'ftp://x.example/a' where user_id = '${id(1)}' and race_id = 'busan-h'`)) != null, 'https 가 아닌 링크는 DB 가 막는다 (check)');
}

// ── 지역 집계 ──
{
  await as(null);
  const TOKEN = 'unit-test-token-0123456789abcdef';
  await as('anon');
  ok((await q(`select public.stat_region_hit('KR-11', $1) ok`, [TOKEN]))[0].ok === false, '토큰이 설정되기 전에는 아무것도 안 센다');
  await as(null);
  await db.query(`insert into public.private_settings(name, value_hash) values ('region_stat_token', encode(extensions.digest($1, 'sha256'), 'hex'))`, [TOKEN]);
  await as('anon');
  ok((await err(`select * from public.private_settings`)) != null, 'anon 은 private_settings 를 못 읽는다');
  ok((await q(`select public.stat_region_hit('KR-11', 'wrong-token-wrong-token-1') ok`))[0].ok === false, '틀린 토큰은 거절');
  ok((await q(`select public.stat_region_hit('KR-11', null) ok`))[0].ok === false, '토큰 없음은 거절');
  for (const bad of ['KR-99', 'kr-11', 'KR-1', 'JPN', 'J', '', "KR-11'; --", 'XX1']) {
    const r = (await q(`select public.stat_region_hit($1, $2) ok`, [bad, TOKEN]))[0].ok;
    if (r !== false) ok(false, `키 형식 거절: ${bad}`);
  }
  ok((await q(`select public.stat_region_hit('KR-11', $1) ok`, [TOKEN]))[0].ok === true, '맞는 토큰 + 시·도 키는 센다');
  ok((await q(`select public.stat_region_hit('JP', $1) ok`, [TOKEN]))[0].ok === true && (await q(`select public.stat_region_hit('KR', $1) ok`, [TOKEN]))[0].ok === true, '나라 코드·KR 도 센다');
  await as(null);
  const row = (await q(`select n from public.stat_daily where event = 'visit_region' and key = 'KR-11'`))[0];
  ok(row?.n === 1, 'stat_daily 에 visit_region/KR-11 = 1');
  ok((await q(`select count(*)::int n from public.stat_daily where event = 'visit_region'`))[0].n === 3, '거절된 키는 기록되지 않았다');
  // 같은 사람(worker 가 만든 IP 해시)은 하루 20번까지만
  {
    const client = 'ab'.repeat(32);
    await as('anon');
    let n = 0;
    for (let i = 0; i < 25; i++) if ((await q(`select public.stat_region_hit('ZZ', $1, $2) ok`, [TOKEN, client]))[0].ok) n++;
    ok(n === 20, '같은 client 해시는 하루 20번까지만 센다', String(n));
    ok((await q(`select public.stat_region_hit('ZZ', $1, 'not-a-hash') ok`, [TOKEN]))[0].ok === true, 'client 형식이 틀리면 한도 없이 건너뛴다(로컬 확인용)');
    await as(null);
    ok((await q(`select count(*)::int n from public.rate_limits where bucket = 'region' and ip_hash = $1`, [client]))[0].n === 1, '한도는 rate_limits 에 해시 한 줄로만 남는다');
    await db.exec(`delete from public.stat_daily where key = 'ZZ'`);
  }
  // 공개 비율: 합계 50 미만이면 0행
  await as('anon');
  ok((await q(`select * from public.public_region_share(30)`)).length === 0, '표본 50 미만이면 공개 비율 없음');
  await as(null);
  const today = (await q(`select (now() at time zone 'Asia/Seoul')::date d`))[0].d;
  const day = (off) => `(date '${new Date(today).toISOString().slice(0, 10)}' - ${off})`;
  await db.exec(`
    insert into public.stat_daily(day, event, key, n) values
      (${day(1)}, 'visit_region', 'KR-11', 40), (${day(1)}, 'visit_region', 'KR-41', 20), (${day(2)}, 'visit_region', 'JP', 30),
      (${day(1)}, 'visit_region', 'US', 10), (${day(3)}, 'visit_region', 'KR', 5),
      (${day(10)}, 'visit_region', 'KR-11', 30), (${day(10)}, 'visit_region', 'KR-41', 30), (${day(10)}, 'visit_region', 'JP', 40)
    on conflict (day, event, key) do update set n = public.stat_daily.n + excluded.n`);
  await as('anon');
  const s7 = await q(`select * from public.public_region_share(7)`);
  const kr = s7.filter((x) => x.scope === 'kr');
  const world = s7.filter((x) => x.scope === 'world');
  // 최근 7일 한국: KR-11 = 41, KR-41 = 20 (총 61) → 67.2% / 32.8%
  ok(kr.length === 2 && Math.abs(Number(kr.find((x) => x.region === 'KR-11').pct) - 67.2) < 0.06, '공개 % (한국 시·도): KR-11 ≈ 67.2%', JSON.stringify(kr));
  ok(Math.abs(kr.reduce((a, x) => a + Number(x.pct), 0) - 100) < 0.2, '한국 시·도 비율 합 ≈ 100%');
  // 세계(최근 7일): KR(KR-11+KR-41+KR 5+1 = 61+6=67), JP 31, US 10 → 합 108
  ok(world.length === 3 && world.find((x) => x.region === 'KR') && !world.some((x) => x.region.startsWith('KR-')), "세계: 'KR-xx' 는 'KR' 하나로 합친다", JSON.stringify(world));
  ok(s7.every((x) => !('n' in x) && !('n_cur' in x)), '공개 반환에 건수 칸이 없다');
  ok(Number(kr.find((x) => x.region === 'KR-11').prev_pct) === 50, '직전 7일(8~14일 전) 비율 prev_pct = 50.0 (합계 60 ≥ 50)', JSON.stringify(kr));
  const s30 = await q(`select * from public.public_region_share(30)`);
  ok(s30.filter((x) => x.scope === 'kr').every((x) => x.prev_pct == null), '직전 30일 표본이 50 미만이면 prev_pct = null');
  ok(s30.length > 0 && (await q(`select * from public.public_region_share(5)`)).length === s30.length, '기간은 7·30 만 (그 밖은 30)');
  await as('authenticated', id(11));
  const adm = await q(`select * from public.admin_region_stats(7)`);
  const a11 = adm.find((x) => x.region === 'KR-11');
  ok(a11 && Number(a11.n_cur) === 41 && Number(a11.n_prev) === 30, '관리자: 실제 건수 (최근·직전)', JSON.stringify(a11));
}

// ── 권한 ──
{
  await as('authenticated', id(1));
  ok((await err(`select * from public._ranking_pool()`)) != null, '내부 함수 _ranking_pool 은 authenticated 도 못 부른다');
  ok((await err(`select public.age_graded('full','M',40,10000)`)) != null, 'age_graded 는 직접 못 부른다');
  ok((await err(`select * from public.wma_factors`)) != null, 'wma_factors 는 못 읽는다');
  ok((await err(`select * from public.profiles where id <> '${id(1)}'`)) == null && (await q(`select * from public.profiles where id <> '${id(1)}'`)).length === 0, '다른 사람 프로필(생년·성별)은 여전히 0행');
  await as('anon');
  ok((await q(`select * from public.profiles`).catch(() => [])).length === 0, 'anon 은 프로필 0행');
}

await as(null);
console.log(`\n통과 ${pass} / 실패 ${fail}`);
process.exit(fail ? 1 : 0);
