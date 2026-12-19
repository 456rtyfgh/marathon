-- 0032 일정 발표·변경 알림 (새 알림 종류 'schedule')
-- 실행: Supabase SQL 편집기에서 이 파일 전체를 한 번 (다시 돌려도 같다: if not exists / create or replace / drop … if exists).
-- 먼저 0017_alert_send.sql · 0018_push.sql 이 들어가 있어야 한다.
--
--   race_changes                                       races 의 대회일·접수일·신뢰도가 바뀐 기록 (트리거가 넣는다)
--   automation_schedule_changes(p_key, p_channel, p_limit)  보낼 변경 + 받을 사람 (jsonb)
--   automation_schedule_mark(p_key, p_items, p_channel)     보낸 것 기록 + 다 보낸 변경에 notified_at
--
-- 규칙
--   · 감시하는 칸: race_date, date_confidence, entry_opens, entry_closes, entry_confidence. 값이 같으면(is not distinct from) 무시.
--   · 같은 대회·같은 칸의 아직 안 보낸 행이 있으면 새 행을 만들지 않고 new_value 만 바꾼다(old_value 는 처음 값 유지).
--     합친 결과 old = new(원래대로 돌아옴)이면 그 행을 지운다.
--   · 받는 사람(schedule_recipients): confirmed alert_subscriptions(그 대회) ∪ user_alert_prefs.saved_races = true 이면서
--     user_favorites 에 그 대회가 있는 메일 인증 회원. 이메일 소문자 기준 한 사람 한 줄(토큰은 모은다).
--   · 취소·중단 대회(notes_ko '[취소]'·'[중단]')는 보내지 않는다.
--   · 중복 방지(멱등키): alert_send_log 의 기존 unique (channel, email, race_id, kind, scheduled_for) 그대로, kind = 'schedule',
--     scheduled_for = 보낸 날(KST). 받는 사람에서 빼는 기준 = 같은 채널로 ① 오늘 이미 보냈거나 ② 마지막 변경 뒤에 보낸 기록이 있음.
--     → 같은 날 또 바뀐 것은 다음 날 묶어서 나간다.
--   · notified_at: 메일(email) 채널에서 받는 사람 전원이 그 변경 뒤에 기록(sent 또는 failed=주소 오류)을 가지면 채운다.
--     잠깐 실패(기록 없음)가 있으면 비워 두어 다음 실행에 그 사람만 다시. 받는 사람이 0명인 변경·취소 대회의 변경은
--     automation_schedule_changes(email) 를 부를 때 바로 채운다(쌓이지 않게).
--   · 푸시(push)는 부가 채널: notified_at 이 비었거나 2일 안에 채워진 변경을 보고, push 기록으로만 중복을 막는다.
--   · D-14/D-3 등 날짜 알림(automation_due_alerts)은 매일 races 의 지금 날짜로 다시 계산하고, 중복 판정이 event_date 까지
--     같아야 하므로 날짜가 바뀌면 새 날짜로 다시 나간다 → 0017 은 고치지 않는다.

do $$
begin
  if to_regclass('public.alert_send_log') is null or to_regclass('public.push_subscriptions') is null then
    raise exception '0017_alert_send.sql · 0018_push.sql 을 먼저 실행하세요.';
  end if;
end $$;

begin;

-- ── 변경 기록 ────────────────────────────────────────────────────────────────────────────────
create table if not exists public.race_changes (
  id          bigint generated always as identity primary key,
  race_id     text not null references public.races(id) on delete cascade on update cascade,
  field       text not null check (field in ('race_date', 'date_confidence', 'entry_opens', 'entry_closes', 'entry_confidence')),
  old_value   text,
  new_value   text,
  changed_at  timestamptz not null default now(),
  notified_at timestamptz
);
create index if not exists race_changes_pending_idx on public.race_changes (race_id) where notified_at is null;
create unique index if not exists race_changes_pending_field_key on public.race_changes (race_id, field) where notified_at is null;
create index if not exists race_changes_notified_at_idx on public.race_changes (notified_at);
alter table public.race_changes enable row level security;
revoke all on public.race_changes from public, anon, authenticated;
-- 정책 없음 = API 로 직접 못 읽는다. 아래 automation_* 함수로만.

-- ── 트리거: races 가 바뀌면 기록 ─────────────────────────────────────────────────────────────
create or replace function public.races_log_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  f text;
  o text;
  n text;
  oj jsonb := to_jsonb(old);
  nj jsonb := to_jsonb(new);
begin
  foreach f in array array['race_date', 'date_confidence', 'entry_opens', 'entry_closes', 'entry_confidence'] loop
    o := oj ->> f;
    n := nj ->> f;
    continue when o is not distinct from n;
    update public.race_changes
       set new_value = n, changed_at = now()
     where race_id = new.id and field = f and notified_at is null;
    if found then
      -- 원래 값으로 돌아왔으면 알릴 것이 없다
      delete from public.race_changes
       where race_id = new.id and field = f and notified_at is null and old_value is not distinct from new_value;
    else
      insert into public.race_changes (race_id, field, old_value, new_value) values (new.id, f, o, n);
    end if;
  end loop;
  return null;
end $$;
revoke execute on function public.races_log_change() from public, anon, authenticated;

drop trigger if exists races_log_change on public.races;
create trigger races_log_change
  after update of race_date, date_confidence, entry_opens, entry_closes, entry_confidence on public.races
  for each row execute function public.races_log_change();

-- ── 알림 종류에 'schedule' 추가 ──────────────────────────────────────────────────────────────
-- 0017 은 열 안에 check 를 적어 이름이 자동(alert_send_log_kind_check)이다.
alter table public.alert_send_log drop constraint if exists alert_send_log_kind_check;
alter table public.alert_send_log add constraint alert_send_log_kind_check
  check (kind in ('entry_opens', 'entry_closes', 'race_day', 'schedule'));

-- ── 받는 사람 (내부용) ───────────────────────────────────────────────────────────────────────
-- 0017 automation_due_alerts 의 members/src 와 같은 규칙. lang = 구독 lang → 회원 설정 → 'ko' (구독 쪽 우선, 0017 과 같음)
create or replace function public.schedule_recipients(p_race_id text)
returns table (email text, user_id uuid, lang text, toks uuid[])
language sql stable security definer set search_path = public as $$
  with members as (
    select u.id as user_id, lower(btrim(u.email)) as email, p.lang, p.saved_races, p.unsubscribe_token
      from auth.users u left join public.user_alert_prefs p on p.user_id = u.id
     where u.email is not null and u.email_confirmed_at is not null
  ),
  src as (
    select lower(btrim(s.email)) as email, m.user_id, coalesce(s.lang, m.lang, 'ko') as lang, s.unsubscribe_token as tok, 0 as pri
      from public.alert_subscriptions s left join members m on m.email = lower(btrim(s.email))
     where s.race_id = p_race_id and s.confirmed_at is not null
    union all
    select m.email, m.user_id, coalesce(m.lang, 'ko'), m.unsubscribe_token, 1
      from members m join public.user_favorites f on f.user_id = m.user_id
     where m.saved_races and f.race_id = p_race_id
  )
  select s.email,
         (array_agg(s.user_id) filter (where s.user_id is not null))[1],
         (array_agg(s.lang order by s.pri, s.lang))[1],
         coalesce(array_agg(distinct s.tok) filter (where s.tok is not null), '{}')
    from src s
   group by s.email
$$;
revoke execute on function public.schedule_recipients(text) from public, anon, authenticated;

-- ── 보낼 변경 + 받을 사람 ────────────────────────────────────────────────────────────────────
-- 반환: { date, channel, sent_today, races: [ { race_id, name_ko, name_en, city_ko, country_ko, official_url,
--          race_date, date_confidence, entry_opens, entry_closes, entry_confidence,
--          change_ids[], changes: [ {field, old_value, new_value} ],
--          recipients: [ {email, user_id, lang, unsubscribe_tokens[]} ] } ] }
-- races 는 오래된 변경부터. recipients 가 빈 대회도 돌려준다(이미 다 보냄 — 워커는 건너뛴다).
create or replace function public.automation_schedule_changes(p_key text, p_channel text default 'email', p_limit integer default 50)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d date := (now() at time zone 'Asia/Seoul')::date;
  lim int := least(greatest(coalesce(p_limit, 50), 1), 200);
  res jsonb;
  sent int;
begin
  if not public.automation_ok('alerts', p_key) then
    raise exception using message = 'automation key rejected', errcode = '28000';
  end if;
  if p_channel is null or p_channel not in ('email', 'push') then
    raise exception using message = 'bad channel', errcode = '22023';
  end if;

  -- 보낼 사람이 아무도 없는 변경·취소된 대회의 변경은 처리된 것으로 (쌓이지 않게)
  if p_channel = 'email' then
    update public.race_changes c set notified_at = now()
     where c.notified_at is null
       and (not exists (select 1 from public.schedule_recipients(c.race_id))
            or exists (select 1 from public.races r
                        where r.id = c.race_id and coalesce(r.notes_ko, '') ~ '^\s*\[(취소|중단)\]'));
  end if;

  select count(distinct coalesce(l.message_id, l.email)) into sent
    from public.alert_send_log l
   where l.channel = p_channel and l.status = 'sent' and (l.sent_at at time zone 'Asia/Seoul')::date = d;

  with pend as (
    select c.* from public.race_changes c
     where c.notified_at is null
        or (p_channel = 'push' and c.notified_at > now() - interval '2 days')
  ),
  rc as (
    select p.race_id,
           array_agg(p.id order by p.id) as ids,
           max(p.changed_at) as last_at,
           jsonb_agg(jsonb_build_object('field', p.field, 'old_value', p.old_value, 'new_value', p.new_value) order by p.id) as changes
      from pend p group by p.race_id
  ),
  rr as (
    select rc.*, r.name_ko, r.name_en, r.city_ko, r.country_ko, r.official_url,
           r.race_date, r.date_confidence, r.entry_opens, r.entry_closes, r.entry_confidence
      from rc join public.races r on r.id = rc.race_id
     where coalesce(r.notes_ko, '') !~ '^\s*\[(취소|중단)\]'
     order by rc.last_at
     limit lim
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'race_id', rr.race_id, 'name_ko', rr.name_ko, 'name_en', rr.name_en, 'city_ko', rr.city_ko,
           'country_ko', rr.country_ko, 'official_url', rr.official_url,
           'race_date', rr.race_date, 'date_confidence', rr.date_confidence,
           'entry_opens', rr.entry_opens, 'entry_closes', rr.entry_closes, 'entry_confidence', rr.entry_confidence,
           'change_ids', to_jsonb(rr.ids), 'changes', rr.changes,
           'recipients', (
             select coalesce(jsonb_agg(jsonb_build_object(
                      'email', x.email, 'user_id', x.user_id, 'lang', x.lang, 'unsubscribe_tokens', to_jsonb(x.toks))
                      order by x.email), '[]'::jsonb)
               from public.schedule_recipients(rr.race_id) x
              where not exists (
                select 1 from public.alert_send_log l
                 where l.channel = p_channel and l.email = x.email and l.race_id = rr.race_id and l.kind = 'schedule'
                   and (l.scheduled_for = d or l.sent_at >= rr.last_at)))
         ) order by rr.last_at), '[]'::jsonb)
    into res
    from rr;

  return jsonb_build_object('date', d, 'channel', p_channel, 'sent_today', sent, 'races', res);
end $$;

-- ── 보낸 것 기록 ─────────────────────────────────────────────────────────────────────────────
-- p_items: [ { email, race_id, change_ids?, status?('sent'|'failed'), message_id? } ] — 새로 기록한 수를 돌려준다.
-- 'failed' = 주소 오류처럼 다시 보내도 안 되는 것(0017 과 같음). 잠깐 실패는 넘기지 말 것 → 다음 실행에 다시.
create or replace function public.automation_schedule_mark(p_key text, p_items jsonb, p_channel text default 'email')
returns integer language plpgsql security definer set search_path = public as $$
declare
  d date := (now() at time zone 'Asia/Seoul')::date;
  n int;
begin
  if not public.automation_ok('alerts', p_key) then
    raise exception using message = 'automation key rejected', errcode = '28000';
  end if;
  if p_channel is null or p_channel not in ('email', 'push') then
    raise exception using message = 'bad channel', errcode = '22023';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 500 then
    raise exception using message = 'p_items must be an array (max 500)', errcode = '22023';
  end if;

  insert into public.alert_send_log (channel, email, race_id, kind, event_date, scheduled_for, status, message_id)
  select p_channel, lower(btrim(x ->> 'email')), r.id, 'schedule', coalesce(r.race_date, d), d,
         case when x ->> 'status' = 'failed' then 'failed' else 'sent' end, left(x ->> 'message_id', 200)
    from jsonb_array_elements(p_items) x
    join public.races r on r.id = x ->> 'race_id'   -- 그새 지워진 대회는 건너뛴다
  on conflict (channel, email, race_id, kind, scheduled_for) do nothing;
  get diagnostics n = row_count;

  -- 메일: 받는 사람 전원이 변경 뒤에 기록을 가진 변경은 알림 끝
  if p_channel = 'email' then
    update public.race_changes c set notified_at = now()
     where c.notified_at is null
       and c.race_id in (select x ->> 'race_id' from jsonb_array_elements(p_items) x)
       and not exists (
         select 1 from public.schedule_recipients(c.race_id) s
          where not exists (
            select 1 from public.alert_send_log l
             where l.channel = 'email' and l.email = s.email and l.race_id = c.race_id and l.kind = 'schedule'
               and l.sent_at >= c.changed_at));
  end if;

  -- 오래된 변경 기록은 더 필요 없다
  delete from public.race_changes where notified_at < now() - interval '30 days';
  return n;
end $$;

-- 0012 [M5] 와 같게: automation_* 는 service_role 만
revoke execute on function public.automation_schedule_changes(text, text, integer) from public, anon, authenticated;
revoke execute on function public.automation_schedule_mark(text, jsonb, text) from public, anon, authenticated;
grant execute on function public.automation_schedule_changes(text, text, integer) to service_role;
grant execute on function public.automation_schedule_mark(text, jsonb, text) to service_role;

commit;

-- ── 확인 ─────────────────────────────────────────────────────────────────────────────────────
-- 키 없이 부르면 거절돼야 한다:
--   select public.automation_schedule_changes('x');            → ERROR automation key rejected
--   select public.automation_schedule_mark('x', '[]'::jsonb);  → ERROR automation key rejected
-- 트리거 동작 (트랜잭션 안에서 해 보고 되돌리기):
--   begin;
--   update public.races set race_date = race_date + 1 where id = '<race_id>';
--   select * from public.race_changes where race_id = '<race_id>' and notified_at is null;   → race_date 한 줄
--   rollback;
--
-- ── 수동 발송 (특정 대회의 일정 알림을 다음 예약 실행(08:00·12:17 KST)에 보내게 하기) ─────────────
--   insert into public.race_changes (race_id, field, old_value, new_value)
--   values ('<race_id>', 'race_date', null, '2027-04-04');
--   -- old_value 가 null 이거나 date_confidence 가 예정→확정이면 '일정이 발표됐어요', 아니면 '일정이 바뀌었어요'.
--   -- 같은 대회·같은 칸의 안 보낸 행이 이미 있으면 unique 오류 → 그 행을 update 하면 된다.
--
-- ── 되돌리기 ─────────────────────────────────────────────────────────────────────────────────
-- drop trigger if exists races_log_change on public.races;
-- drop function if exists public.races_log_change(), public.schedule_recipients(text),
--   public.automation_schedule_changes(text, text, integer), public.automation_schedule_mark(text, jsonb, text);
-- delete from public.alert_send_log where kind = 'schedule';
-- alter table public.alert_send_log drop constraint if exists alert_send_log_kind_check;
-- alter table public.alert_send_log add constraint alert_send_log_kind_check check (kind in ('entry_opens', 'entry_closes', 'race_day'));
-- drop table if exists public.race_changes;
