/**
 * 0030_thanks.sql 확인 (로컬 PGlite, 실제 DB 는 건드리지 않는다): node scripts/thanks-sql-test.mjs
 *  ① 파일 모양(begin…commit·사전·사후 점검·되돌리기 주석, security definer 마다 search_path, RLS, 공개 rpc 반환 칸)
 *  ② 실제로 돌려 본다: 0001~0013 + 0017 위에 0030 을 두 번 → 공개 rpc 는 display_name 한 칸만·숨김 제외, 비관리자(anon·일반 회원)는 쓰기·관리자 rpc 예외,
 *     같은 이메일 두 번째 claim 은 already, release 후 다시 claim 가능, 닉네임은 정확히 같을 때만(부분·대소문자 다름 제외), 메일 인증 전 회원 제외,
 *     회원 언어(en)·모르면 ko, 삭제해도 같은 주소 중복 방지는 유지.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { makeDb, migration0017 } from './alerts-db.mjs';

const root = new URL('../', import.meta.url).pathname;
const SQL = readFileSync(resolve(root, 'supabase/migrations/0030_thanks.sql'), 'utf8');
let pass = 0;
let fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) pass++;
  else fail++;
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${!cond && extra ? ` — ${extra}` : ''}`);
};

// ───────────────────────── ① 파일 모양 ─────────────────────────
const body = SQL.slice(0, SQL.indexOf('\ncommit;\n'));
ok(/^begin;$/m.test(SQL) && /^commit;$/m.test(SQL), 'begin … commit 한 트랜잭션');
ok(SQL.includes('[0] 사전 점검') && SQL.includes('[9] 사후 점검'), '사전·사후 점검');
ok(/되돌리기/.test(SQL.slice(SQL.indexOf('\ncommit;\n'))), '맨 아래 되돌리기 주석');
ok(/아직 DB 에 적용하지 않았다/.test(SQL), '머리 주석: 아직 적용하지 않았다 + 실행은 사용자');
ok(/create table if not exists public\.supporters/.test(body) && /create table if not exists public\.thanks_mail_log/.test(body), '표는 if not exists');
ok(/alter table public\.supporters enable row level security/.test(body) && /alter table public\.thanks_mail_log enable row level security/.test(body), '두 표 RLS 켬');
ok(!/create policy/i.test(body), '정책을 만들지 않는다 (API 역할은 표를 직접 못 씀)');
ok(!/\bamount\b|\bprice\b|금액 *(int|numeric)/i.test(body.replace(/--.*$/gm, '')), '금액 칸이 없다');
{
  const defs = body.split(/^create or replace function /m).slice(1);
  const sd = defs.filter((c) => /security definer/i.test(c.slice(0, c.indexOf('\nrevoke'))));
  const bad = sd.filter((c) => !/set search_path = public/i.test(c.slice(0, c.indexOf('\nrevoke')))).map((c) => c.slice(0, 40));
  ok(sd.length === 7 && bad.length === 0, `security definer 함수 ${sd.length}개 전부 search_path 고정`, bad.join(','));
  const noRevoke = defs.filter((c) => !/revoke execute on function public\./.test(c.slice(0, c.indexOf('\nrevoke') + 400 > c.length ? c.length : c.length)));
  ok(noRevoke.length === 0, '함수마다 revoke execute');
  const adm = defs.filter((c) => /^public\.admin_/.test(c));
  ok(adm.length === 6 && adm.every((c) => /public\.is_admin\(\)/.test(c)), '관리자 rpc 6개 전부 is_admin 확인');
}
{
  const m = body.match(/function public\.public_supporters\(\)\s*returns table \(([\s\S]*?)\)\s*language/i);
  ok(!!m && m[1].trim() === 'display_name text', 'public_supporters 반환 칸 = display_name 하나', m?.[1]);
}

// ───────────────────────── ② 실제로 돌려 본다 ─────────────────────────
const db = await makeDb();
try {
  await db.exec(migration0017());
} catch (e) {
  // 0017 이 0013 만으로 안 돌면 user_alert_prefs.lang 만 직접 둔다 (0030 이 필요한 것은 이 칸 하나)
  await db.exec(`alter table public.user_alert_prefs add column if not exists lang text not null default 'ko'`);
  console.log(`(참고) 0017 대신 lang 칸만 추가: ${e.message.slice(0, 80)}`);
}
let e1 = null;
let e2 = null;
try {
  await db.exec(SQL);
} catch (e) {
  e1 = e.message;
}
ok(e1 == null, '0030 첫 실행', e1 ?? '');
try {
  await db.exec(SQL);
} catch (e) {
  e2 = e.message;
}
ok(e2 == null, '0030 두 번째 실행 (두 번 돌려도 같은 결과)', e2 ?? '');
if (e1 || e2) {
  console.log(`\n통과 ${pass} / 실패 ${fail}`);
  process.exit(1);
}

const q = async (sql, params) => (await db.query(sql, params)).rows;
async function err(sql, params) {
  try {
    await db.query(sql, params);
    return null;
  } catch (e) {
    return e.message;
  }
}
async function as(role, uid = '') {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  if (role) await db.exec(`set role ${role}`);
}
const id = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
await as(null);

// 사용자: 1 관리자, 2 '달리는곰'(메일 인증, 영어), 3 '새벽러너'(인증 전), 4 'Sunny'(인증, 설정 없음), 5 '곰'(인증)
const USERS = [
  [1, 'junu', true, 'admin@example.com'],
  [2, '달리는곰', true, 'bear@example.com'],
  [3, '새벽러너', false, 'dawn@example.com'],
  [4, 'Sunny', true, 'sunny@example.com'],
  [5, '곰곰이', true, 'gom@example.com'],
];
for (const [n, nick, confirmed, email] of USERS) {
  await db.query(`insert into auth.users(id, email) values ($1, $2)`, [id(n), email]);
  await db.query(`update public.profiles set nickname = $2 where id = $1`, [id(n), nick]);
  if (confirmed) await db.query(`update auth.users set email_confirmed_at = now() where id = $1`, [id(n)]);
}
await db.exec(`set session_replication_role = replica`);
await db.query(`update public.profiles set is_admin = true where id = $1`, [id(1)]);
await db.exec(`set session_replication_role = origin`);
await db.exec(`grant select, update on public.profiles to authenticated; grant select on public.profiles to anon;`);
await db.query(`insert into public.user_alert_prefs(user_id, lang) values ($1, 'en') on conflict (user_id) do update set lang = 'en'`, [id(2)]);

// ── 권한: 일반 회원·anon 은 표를 직접 못 읽고 못 쓴다 / 관리자 rpc 는 예외 ──
await as('anon');
ok((await err(`select * from public.supporters`)) != null, 'anon 은 supporters 를 직접 못 읽는다');
ok((await err(`insert into public.supporters(display_name) values ('x')`)) != null, 'anon 은 supporters 에 직접 못 쓴다');
ok((await err(`select * from public.thanks_mail_log`)) != null, 'anon 은 thanks_mail_log 를 직접 못 읽는다');
ok((await err(`select * from public.admin_supporters()`)) != null, 'anon 은 admin_supporters 를 못 부른다');
ok((await err(`select public.admin_add_supporter('x')`)) != null, 'anon 은 admin_add_supporter 를 못 부른다');
ok((await err(`select public.admin_thanks_claim_mail($1)`, [id(9)])) != null, 'anon 은 admin_thanks_claim_mail 을 못 부른다');
ok((await q(`select count(*)::int n from public.public_supporters()`))[0].n === 0, 'anon 은 public_supporters 를 부를 수 있다 (처음 0명)');
await as('authenticated', id(2));
ok((await err(`select * from public.supporters`)) != null, '일반 회원도 supporters 를 직접 못 읽는다');
ok(/관리자만/.test((await err(`select public.admin_add_supporter('가짜')`)) ?? ''), '일반 회원: admin_add_supporter → 관리자만');
ok(/관리자만/.test((await err(`select * from public.admin_supporters()`)) ?? ''), '일반 회원: admin_supporters → 관리자만');
ok(/관리자만/.test((await err(`select public.admin_set_supporter_hidden($1, true)`, [id(9)])) ?? ''), '일반 회원: 숨기기 → 관리자만');
ok(/관리자만/.test((await err(`select public.admin_delete_supporter($1)`, [id(9)])) ?? ''), '일반 회원: 삭제 → 관리자만');
ok(/관리자만/.test((await err(`select public.admin_thanks_claim_mail($1)`, [id(9)])) ?? ''), '일반 회원: claim → 관리자만');
ok(/관리자만/.test((await err(`select public.admin_thanks_mail_result($1, 'sent')`, [id(9)])) ?? ''), '일반 회원: 결과 기록 → 관리자만');

// ── 관리자: 등록 ──
await as('authenticated', id(1));
const add = async (name, email, memo) => (await q(`select public.admin_add_supporter($1, $2, $3) r`, [name, email ?? null, memo ?? null]))[0].r;
const rA = await add('  달리는곰 ', null, '카카오페이 메모');
ok(rA.mail_target === true && typeof rA.id === 'string', '닉네임이 회원과 정확히 같으면 mail_target (공백 정리 후)');
const rB = await add('달리는', null); // 부분 일치
ok(rB.mail_target === false, '부분 일치는 mail_target 아님');
const rD = await add('sunny', null); // 회원 'Sunny' 와 대소문자만 다름
ok(rD.mail_target === false, '닉네임 대소문자가 다르면 mail_target 아님 (정확히 같을 때만)');
const rE = await add('손님', 'Guest@Example.com');
ok(rE.mail_target === true, '이메일이 있으면 mail_target');
await as(null);
ok((await q(`select email from public.supporters where id = $1`, [rE.id]))[0].email === 'guest@example.com', '이메일은 소문자로 저장');
await as('authenticated', id(1));
ok(/1~30자/.test((await err(`select public.admin_add_supporter('')`)) ?? ''), '빈 닉네임 거부');
ok(/1~30자/.test((await err(`select public.admin_add_supporter($1)`, ['가'.repeat(31)])) ?? ''), '31자 닉네임 거부');
ok(/이메일/.test((await err(`select public.admin_add_supporter('x', 'not-an-email')`)) ?? ''), '이메일 모양 거부');
ok(/500자/.test((await err(`select public.admin_add_supporter('x', null, $1)`, ['a'.repeat(501)])) ?? ''), '메모 500자 초과 거부');

// ── 공개 rpc: display_name 한 칸만, 숨김 제외, 가나다 순 ──
await add('나비', null, '비밀 메모');
await add('가람', 'garam@example.com');
const hid = await add('숨길사람', null);
await q(`select public.admin_set_supporter_hidden($1, true)`, [hid.id]);
await as('anon');
{
  const r = await db.query(`select * from public.public_supporters()`);
  ok(r.fields.length === 1 && r.fields[0].name === 'display_name', '공개 rpc 결과 칸이 display_name 하나뿐', r.fields.map((f) => f.name).join(','));
  const names = r.rows.map((x) => x.display_name);
  ok(!names.includes('숨길사람'), '숨긴 사람은 공개 목록에 없다');
  ok(names.includes('가람') && names.includes('나비') && names.includes('달리는곰'), '보이는 사람은 공개 목록에 있다');
  ok(names.indexOf('가람') < names.indexOf('나비') && names.indexOf('나비') < names.indexOf('달리는곰'), '가나다 순');
  const flat = JSON.stringify(r.rows);
  ok(!/example\.com|메모|@/.test(flat), '공개 결과에 이메일·메모 문자열이 없다');
}
await as('authenticated', id(1));
await q(`select public.admin_set_supporter_hidden($1, false)`, [hid.id]);
ok((await q(`select count(*)::int n from public.public_supporters() where display_name = '숨길사람'`))[0].n === 1, '숨기기를 풀면 다시 보인다');
ok((await q(`select count(*)::int n from public.admin_supporters()`))[0].n >= 7, '관리자는 admin_supporters 로 전부 본다');

// ── claim: 대상·언어·중복·release ──
const claim = async (rid) => (await q(`select public.admin_thanks_claim_mail($1) r`, [rid]))[0].r;
const c1 = await claim(rA.id); // 닉네임 '달리는곰' = 회원 2 (en)
ok(c1.status === 'claimed' && c1.email === 'bear@example.com' && c1.lang === 'en' && c1.name === '달리는곰', '닉네임이 같은 회원 → 그 회원 주소·언어(en)·이름', JSON.stringify(c1));
ok((await claim(rA.id)).status === 'already', '같은 후원자 두 번째 claim → already');
ok((await claim(rB.id)).status === 'no_target', '이메일 없고 회원과 닉네임이 다르면 no_target');
ok((await claim(rD.id)).status === 'no_target', '대소문자만 다른 닉네임은 no_target');
const c5 = await claim(rE.id);
ok(c5.status === 'claimed' && c5.email === 'guest@example.com' && c5.lang === 'ko', '이메일 입력 → 그 주소, 회원이 아니면 ko', JSON.stringify(c5));
// 같은 이메일(대소문자 다르게)로 다른 후원자 등록 → 두 번째는 already
const rF = await add('손님2', 'GUEST@example.com');
ok((await claim(rF.id)).status === 'already', '같은 이메일의 다른 후원자 줄 → already (한 사람에게 한 번)');
// 입력한 이메일이 회원 이메일이면 그 회원의 언어
const rG = await add('아무개', 'Bear@example.com');
ok((await claim(rG.id)).status === 'already', '회원 이메일로 등록해도 이미 보낸 주소면 already');
// 메일 인증 전 회원은 닉네임으로 대상이 되지 않는다
const rH = await add('새벽러너', null);
ok(rH.mail_target === true, '(참고) 닉네임이 같으면 mail_target 은 true 지만');
ok((await claim(rH.id)).status === 'no_target', '메일 인증 전 회원 주소로는 보내지 않는다 (no_target)');
// 설정이 없는 회원은 ko
const rI = await add('Sunny', null);
const cI = await claim(rI.id);
ok(cI.status === 'claimed' && cI.email === 'sunny@example.com' && cI.lang === 'ko', '언어 설정이 없는 회원은 ko', JSON.stringify(cI));
// 없는 id
ok((await claim(id(99))).status === 'no_target', '없는 후원자 id → no_target');

// ── 결과 기록·release ──
await q(`select public.admin_thanks_mail_result($1, 'sent', false)`, [rA.id]);
await as(null);
{
  const r = (await q(`select mail_status, mailed_at from public.supporters where id = $1`, [rA.id]))[0];
  ok(r.mail_status === 'sent' && r.mailed_at != null, "sent 기록: mail_status='sent' · mailed_at 채움");
}
await as('authenticated', id(1));
ok((await claim(rA.id)).status === 'already', 'sent 뒤에도 already (선점 유지)');
await as('authenticated', id(1));
await q(`select public.admin_thanks_mail_result($1, 'failed', true)`, [rI.id]);
await as(null);
{
  const r = (await q(`select mail_status, mailed_at from public.supporters where id = $1`, [rI.id]))[0];
  ok(r.mail_status === 'failed' && r.mailed_at == null, "failed 기록: mailed_at 비움");
}
await as('authenticated', id(1));
const c9 = await claim(rI.id);
ok(c9.status === 'claimed' && c9.email === 'sunny@example.com', 'release 한 뒤에는 다시 claim 할 수 있다');
ok(/상태 값/.test((await err(`select public.admin_thanks_mail_result($1, 'bogus')`, [rA.id])) ?? ''), '모르는 상태 값 거부');

// ── 삭제해도 같은 주소 중복 방지는 유지 ──
await q(`select public.admin_delete_supporter($1)`, [rA.id]);
ok((await q(`select count(*)::int n from public.admin_supporters() where id = $1`, [rA.id]))[0].n === 0, '삭제하면 목록에서 사라진다');
const rA2 = await add('달리는곰', null);
ok((await claim(rA2.id)).status === 'already', '지웠다 다시 등록해도 같은 주소에는 또 안 간다');
await as(null);
ok((await q(`select count(*)::int n from public.thanks_mail_log where email_lc = 'bear@example.com'`))[0].n === 1, 'thanks_mail_log 는 주소당 한 줄');

// 두 번 돌렸는데 데이터가 안 바뀌었다 (0030 재실행)
await db.exec(SQL);
ok((await q(`select count(*)::int n from public.thanks_mail_log`))[0].n >= 3, '0030 을 다시 돌려도 기록이 남아 있다');

console.log(`\n통과 ${pass} / 실패 ${fail}`);
process.exit(fail ? 1 : 0);
