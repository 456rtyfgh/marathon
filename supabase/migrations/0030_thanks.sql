-- 0030: 후원자 · 명예의 전당 — 후원해 주신 분의 표시 닉네임만 공개하고, 관리자가 등록·숨기기·삭제·감사 메일 기록을 한다
--
-- ※ c-guide 브랜치에서 쓰기만 했다. 실행은 사용자(Cowork)가 한다(SQL 편집기에서 파일 전체를 한 번에). 아직 DB 에 적용하지 않았다.
-- ※ begin … commit 한 트랜잭션 — 중간에 실패하면 아무것도 안 바뀐다. 두 번 돌려도 같은 결과
--   (create table if not exists / create or replace / drop … if exists 후 다시 만들기 / revoke·grant 는 다시 해도 같음).
-- ※ 0013(user_alert_prefs) · 0017(user_alert_prefs.lang) 이 실행된 DB 위에서 돈다([0] 사전 점검). 다른 표·함수는 건드리지 않는다.
--
-- 만드는 것
--   (1) public.supporters   — 후원자 한 줄: display_name(명예의 전당에 보이는 이름) · email(선택) · memo(선택, 관리자만) · hidden · 메일 기록.
--                             금액은 저장하지 않는다. 표는 RLS 를 켜고 정책을 두지 않는다 — API 역할(anon·authenticated)은 표를 직접 못 읽고 못 쓴다.
--   (2) public.thanks_mail_log — 감사 메일을 이미 보낸(보내는 중인) 주소. email_lc(소문자) 기본키라 같은 주소로는 한 번만 선점된다.
--   (3) 공개 읽기(security definer): public_supporters() — 숨기지 않은 후원자의 display_name 한 칸만. 이메일·메모·날짜·id 는 내보내지 않는다.
--   (4) 관리자 rpc (is_admin 아니면 예외): admin_supporters · admin_add_supporter · admin_set_supporter_hidden · admin_delete_supporter ·
--       admin_thanks_claim_mail(메일 대상 주소를 정하고 선점) · admin_thanks_mail_result(결과 기록, 실패면 선점 풀기).
--       감사 메일 발송 자체는 사이트 함수(worker/thanks.ts, POST /api/admin/thanks-mail)가 관리자 토큰으로 이 rpc 를 불러 한다.
--
-- 메일 대상 정하는 규칙 (admin_thanks_claim_mail)
--   ① 등록할 때 이메일을 넣었으면 그 주소(소문자). 같은 주소(대소문자 무시)의 가입 회원이 있으면 그 회원의 언어(user_alert_prefs.lang)로.
--   ② 이메일이 없으면, display_name 이 가입 회원 닉네임(profiles.nickname)과 **대소문자까지 정확히 같을 때만** 그 회원의 메일 인증된 주소로.
--      (부분 일치·대소문자만 다른 경우는 대상이 아니다. 메일 인증 전 주소로는 보내지 않는다.)
--   ③ 언어: 회원이면 user_alert_prefs.lang, 회원이 아니거나 설정이 없으면 'ko'.
--   ④ thanks_mail_log 에 그 주소를 on conflict do nothing 으로 먼저 넣어 선점한다 — 이미 있으면 '이미 보냄'. 발송이 실패하면 admin_thanks_mail_result 가
--      선점을 풀어(p_release = true) 다음에 다시 보낼 수 있다. 후원자 줄을 지워도 로그는 남는다(같은 사람에게 두 번 가지 않게).
--
-- 공개 rpc 가 내보내지 않는 것: 이메일 · 메모 · 등록 날짜 · id · 숨긴 사람. 금액은 애초에 저장하지 않는다.
--
-- 실행 뒤 할 일 (사용자):
--   1) 확인:
--        select count(*) from public.supporters;                                                  -- 0 (처음)
--        select has_function_privilege('anon', 'public.public_supporters()', 'EXECUTE');          -- true
--        select has_function_privilege('anon', 'public.admin_supporters()', 'EXECUTE');          -- false
--        select has_table_privilege('anon', 'public.supporters', 'SELECT');                       -- false
--   2) 감사 메일을 보내려면 Cloudflare Pages 비밀값 RESEND_API_KEY 에 알림 메일(cron 워커)과 같은 키를 넣고 배포한다. 없으면 등록은 되고 메일만 '키 없음' 으로 표시된다.
--
-- 되돌리기: 파일 맨 아래 주석.

begin;

-- ── [0] 사전 점검 ─────────────────────────────────────────────────────────────────────────────
do $$
begin
  if to_regclass('public.profiles') is null or to_regclass('auth.users') is null or to_regclass('public.user_alert_prefs') is null then
    raise exception '0030 중단: profiles / auth.users / user_alert_prefs 중 없는 것이 있습니다 (0002·0013).';
  end if;
  if to_regprocedure('public.is_admin()') is null then
    raise exception '0030 중단: is_admin() 이 없습니다 (0010·0012).';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'user_alert_prefs' and column_name = 'lang') then
    raise exception '0030 중단: user_alert_prefs.lang 이 없습니다 (0017 먼저).';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'nickname') then
    raise exception '0030 중단: profiles.nickname 이 없습니다 (0002).';
  end if;
end $$;

-- ── [1] 표 ───────────────────────────────────────────────────────────────────────────────────
create table if not exists public.supporters (
  id           uuid primary key default gen_random_uuid(),
  display_name text not null,
  email        text,
  memo         text,
  hidden       boolean not null default false,
  created_at   timestamptz not null default now(),
  mailed_at    timestamptz,
  mail_status  text
);
alter table public.supporters drop constraint if exists supporters_name_len;
alter table public.supporters add constraint supporters_name_len check (char_length(display_name) between 1 and 30 and display_name = btrim(display_name));
alter table public.supporters drop constraint if exists supporters_email_len;
alter table public.supporters add constraint supporters_email_len check (email is null or (char_length(email) between 3 and 254 and email = lower(btrim(email))));
alter table public.supporters drop constraint if exists supporters_memo_len;
alter table public.supporters add constraint supporters_memo_len check (memo is null or char_length(memo) <= 500);
alter table public.supporters drop constraint if exists supporters_mail_status;
alter table public.supporters add constraint supporters_mail_status check (mail_status is null or mail_status in ('sent', 'failed', 'skipped'));
create index if not exists supporters_created_idx on public.supporters (created_at desc);
alter table public.supporters enable row level security;
revoke all on public.supporters from public, anon, authenticated;

create table if not exists public.thanks_mail_log (
  email_lc     text primary key,
  supporter_id uuid,
  sent_at      timestamptz not null default now()
);
alter table public.thanks_mail_log enable row level security;
revoke all on public.thanks_mail_log from public, anon, authenticated;

-- ── [2] 공개 읽기: 숨기지 않은 후원자의 표시 닉네임만 (가나다 순) ───────────────────────────────
create or replace function public.public_supporters()
returns table (display_name text)
language sql stable security definer set search_path = public as $$
  select s.display_name
    from public.supporters s
   where not s.hidden
   order by lower(s.display_name) collate "C", s.display_name collate "C"
$$;
revoke execute on function public.public_supporters() from public, anon, authenticated;
grant execute on function public.public_supporters() to anon, authenticated;

-- ── [3] 관리자 rpc (is_admin 아니면 예외) ────────────────────────────────────────────────────
create or replace function public.admin_supporters()
returns table (id uuid, display_name text, email text, memo text, hidden boolean, created_at timestamptz, mailed_at timestamptz, mail_status text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception '관리자만 볼 수 있습니다.'; end if;
  return query
    select s.id, s.display_name, s.email, s.memo, s.hidden, s.created_at, s.mailed_at, s.mail_status
      from public.supporters s
     order by s.created_at desc, s.id;
end $$;
revoke execute on function public.admin_supporters() from public, anon, authenticated;
grant execute on function public.admin_supporters() to authenticated;

-- 등록. 이름 1~30자(앞뒤 공백·연속 공백 정리) · 이메일은 소문자로 · 메모 500자.
-- mail_target = 이메일이 있거나, 이름이 가입 회원 닉네임과 대소문자까지 정확히 같음.
create or replace function public.admin_add_supporter(p_name text, p_email text default null, p_memo text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_name  text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_memo  text := nullif(btrim(coalesce(p_memo, '')), '');
  v_id    uuid;
begin
  if not public.is_admin() then raise exception '관리자만 할 수 있습니다.'; end if;
  if char_length(v_name) < 1 or char_length(v_name) > 30 or v_name ~ '[[:cntrl:]]' then
    raise exception '표시 닉네임은 1~30자로 적어 주세요.';
  end if;
  if v_email is not null and (char_length(v_email) > 254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
    raise exception '이메일 모양이 올바르지 않습니다.';
  end if;
  if v_memo is not null and char_length(v_memo) > 500 then raise exception '메모는 500자까지입니다.'; end if;
  insert into public.supporters (display_name, email, memo) values (v_name, v_email, v_memo) returning id into v_id;
  return jsonb_build_object(
    'id', v_id,
    'mail_target', (v_email is not null) or exists (select 1 from public.profiles p where p.nickname = v_name)
  );
end $$;
revoke execute on function public.admin_add_supporter(text, text, text) from public, anon, authenticated;
grant execute on function public.admin_add_supporter(text, text, text) to authenticated;

create or replace function public.admin_set_supporter_hidden(p_id uuid, p_hidden boolean)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception '관리자만 할 수 있습니다.'; end if;
  update public.supporters set hidden = coalesce(p_hidden, false) where id = p_id;
end $$;
revoke execute on function public.admin_set_supporter_hidden(uuid, boolean) from public, anon, authenticated;
grant execute on function public.admin_set_supporter_hidden(uuid, boolean) to authenticated;

-- 삭제. thanks_mail_log 는 남긴다 — 지웠다 다시 등록해도 같은 주소에 두 번 안 간다.
create or replace function public.admin_delete_supporter(p_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception '관리자만 할 수 있습니다.'; end if;
  delete from public.supporters where id = p_id;
end $$;
revoke execute on function public.admin_delete_supporter(uuid) from public, anon, authenticated;
grant execute on function public.admin_delete_supporter(uuid) to authenticated;

-- 메일 대상 정하고 선점. 항상 jsonb 를 돌려준다:
--   {"status":"claimed","email":"…","lang":"ko|en","name":"표시 닉네임"} — 이 주소로 보내면 된다(선점됨)
--   {"status":"already"}  — 이 주소에는 이미 보냈거나 보내는 중
--   {"status":"no_target"} — 보낼 주소가 없음(이메일 없음 + 닉네임이 회원과 정확히 같지 않음 / 후원자 줄이 없음)
create or replace function public.admin_thanks_claim_mail(p_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s       public.supporters%rowtype;
  v_email text;
  v_uid   uuid;
  v_lang  text := 'ko';
  v_rows  integer;
begin
  if not public.is_admin() then raise exception '관리자만 할 수 있습니다.'; end if;
  select * into s from public.supporters where id = p_id;
  if not found then return jsonb_build_object('status', 'no_target'); end if;

  if s.email is not null then
    v_email := s.email;
    select u.id into v_uid from auth.users u where lower(u.email) = v_email order by u.created_at limit 1;
  else
    select u.email, u.id into v_email, v_uid
      from public.profiles p join auth.users u on u.id = p.id
     where p.nickname = s.display_name and u.email_confirmed_at is not null and u.email is not null
     limit 1;
    v_email := lower(btrim(coalesce(v_email, '')));
  end if;
  if v_email is null or v_email = '' then return jsonb_build_object('status', 'no_target'); end if;

  if v_uid is not null then
    select coalesce(a.lang, 'ko') into v_lang from public.user_alert_prefs a where a.user_id = v_uid;
    v_lang := case when v_lang = 'en' then 'en' else 'ko' end;
  end if;

  insert into public.thanks_mail_log (email_lc, supporter_id) values (v_email, s.id) on conflict (email_lc) do nothing;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then return jsonb_build_object('status', 'already'); end if;
  return jsonb_build_object('status', 'claimed', 'email', v_email, 'lang', v_lang, 'name', s.display_name);
end $$;
revoke execute on function public.admin_thanks_claim_mail(uuid) from public, anon, authenticated;
grant execute on function public.admin_thanks_claim_mail(uuid) to authenticated;

-- 결과 기록. p_status 'sent' | 'failed' | 'skipped'. p_release = true 면 이 후원자가 선점한 로그를 풀어 다음에 다시 보낼 수 있게(실패·키 없음).
create or replace function public.admin_thanks_mail_result(p_id uuid, p_status text, p_release boolean default false)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception '관리자만 할 수 있습니다.'; end if;
  if p_status is null or p_status not in ('sent', 'failed', 'skipped') then raise exception '상태 값이 올바르지 않습니다.'; end if;
  update public.supporters
     set mail_status = p_status,
         mailed_at = case when p_status = 'sent' then now() else mailed_at end
   where id = p_id;
  if coalesce(p_release, false) then
    delete from public.thanks_mail_log where supporter_id = p_id;
  end if;
end $$;
revoke execute on function public.admin_thanks_mail_result(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.admin_thanks_mail_result(uuid, text, boolean) to authenticated;

-- ── [9] 사후 점검 ─────────────────────────────────────────────────────────────────────────────
do $$
declare bad text[] := '{}';
begin
  if has_table_privilege('anon', 'public.supporters', 'SELECT') or has_table_privilege('authenticated', 'public.supporters', 'SELECT')
     or has_table_privilege('anon', 'public.supporters', 'INSERT') or has_table_privilege('authenticated', 'public.supporters', 'INSERT')
     or has_table_privilege('anon', 'public.thanks_mail_log', 'SELECT') or has_table_privilege('authenticated', 'public.thanks_mail_log', 'SELECT')
     or has_table_privilege('anon', 'public.thanks_mail_log', 'INSERT') or has_table_privilege('authenticated', 'public.thanks_mail_log', 'INSERT') then
    bad := bad || 'supporters / thanks_mail_log 에 API 역할 권한이 열려 있음'::text;
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.supporters'::regclass)
     or not (select relrowsecurity from pg_class where oid = 'public.thanks_mail_log'::regclass) then
    bad := bad || 'RLS 가 꺼져 있음'::text;
  end if;
  if not (has_function_privilege('anon', 'public.public_supporters()', 'EXECUTE') and has_function_privilege('authenticated', 'public.public_supporters()', 'EXECUTE')) then
    bad := bad || 'public_supporters 를 anon 이 못 부름'::text;
  end if;
  if has_function_privilege('anon', 'public.admin_supporters()', 'EXECUTE')
     or has_function_privilege('anon', 'public.admin_add_supporter(text,text,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.admin_set_supporter_hidden(uuid,boolean)', 'EXECUTE')
     or has_function_privilege('anon', 'public.admin_delete_supporter(uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.admin_thanks_claim_mail(uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.admin_thanks_mail_result(uuid,text,boolean)', 'EXECUTE') then
    bad := bad || '관리자 rpc 를 anon 이 부를 수 있음'::text;
  end if;
  if array_length(bad, 1) is not null then
    raise exception '0030 사후 점검 실패: %', array_to_string(bad, ' / ');
  end if;
end $$;

commit;

-- ── 되돌리기 (필요할 때만, 한 번에 실행) ─────────────────────────────────────────────────────────
--   begin;
--   drop function if exists public.admin_thanks_mail_result(uuid, text, boolean);
--   drop function if exists public.admin_thanks_claim_mail(uuid);
--   drop function if exists public.admin_delete_supporter(uuid);
--   drop function if exists public.admin_set_supporter_hidden(uuid, boolean);
--   drop function if exists public.admin_add_supporter(text, text, text);
--   drop function if exists public.admin_supporters();
--   drop function if exists public.public_supporters();
--   drop table if exists public.thanks_mail_log;
--   drop table if exists public.supporters;
--   commit;
--   (표를 지우면 후원자 명단·메일 기록이 사라진다. 지우기 전에 select * from public.supporters; 로 따로 받아 둘 것.)
