-- 0029: '러너' — 지역별 이용자 · 완주 지도 · 랭킹 (공개 설정은 본인이 켜야만)
--
-- ※ c-ranking 브랜치에서 쓰기만 했다. 실행은 사용자(Cowork)가 한다(SQL 편집기에서 파일 전체를 한 번에). 아직 DB 에 적용하지 않았다.
-- ※ begin … commit 한 트랜잭션 — 중간에 실패하면 아무것도 안 바뀐다. 두 번 돌려도 같은 결과
--   (add column if not exists / drop constraint·trigger if exists 후 다시 만들기 / create or replace / insert … on conflict).
-- ※ 0013·0014·0019 가 실행된 DB 위에서 돈다([0] 사전 점검). stat_hit 은 건드리지 않는다 — 0024 적용 여부와 순서 무관.
--
-- 만드는 것
--   (1) 지역 방문 집계: stat_region_hit(p_key, p_token, p_client) — Cloudflare worker 가 request.cf 로 정한 지역 키('KR-11' 시·도, 'JP' 나라)를
--       비밀 토큰과 함께 보내면 stat_daily('visit_region', 키) 에 +1. 토큰의 sha256 이 private_settings 에 없으면 아무것도 안 한다
--       (stat_hit 은 요청 IP 별 한도라 worker 가 대신 부르면 전 방문자가 한 버킷에 묶이고, anon 이 직접 부풀릴 수도 있어서 따로 둔다).
--       public_region_share(p_days) = 공개용: 건수 없이 비율(%)만 · admin_region_stats(p_days) = 관리자용: 실제 건수.
--   (2) 공개 설정: profiles 에 show_in_ranking(기본 false) · birth_year · gender · ranking_province · ranking_key(공개용 불투명 키).
--       my_ranking_profile() · set_ranking_profile(...) 로만 다룬다.
--   (3) 기록 인증: user_races 에 result_url(공식 기록 조회 https 링크) · verified_at · verify_note.
--       set_record_result_url(...) 로 본인이 붙이고, admin_pending_records()·admin_verify_record(...) 로 관리자가 확인한다.
--       기록(finish_sec)·종목·링크를 고치면 인증이 자동으로 풀린다(트리거).
--   (4) 공개 읽기(security definer): public_ranking · public_runners · public_runner_map — 공개 칸만, 아래 [공개 조건] 인 사람만.
--       [공개 조건] show_in_ranking = true · birth_year 있음 · (올해(한국 시간) - birth_year) >= 20 · 정지(banned_until) 아님.
--       (출생연도만 알아서 만 19세 미만이 섞이지 않게 보수적으로 20 이상. src/lib/ranking.ts MIN_YEAR_DIFF 와 같다)
--       이상한 기록은 순위 제외: 풀 2:00:00 미만·10:00:00 초과, 하프 0:58:00 미만·5:00:00 초과, 10km 0:26:00 미만·2:30:00 초과.
--   (5) 나이·성별 보정 점수: wma_factors(WMA 도로 연령 계수 2020, 출처는 src/lib/ageGraded.ts) · wma_open_class · age_graded(...).
--       표 값은 src/lib/ageGraded.ts 와 같다(scripts/ranking-sql-test.mjs 가 비교).
--
-- 공개 rpc 가 내보내지 않는 것: 이메일 · 로그인 id(user_id) · birth_year(나이대만) · result_url · verify_note.
--   finish_sec 는 public_ranking(기록 순위라 필요)에만 있고 public_runners · public_runner_map 에는 없다.
--   러너는 로그인 id 가 아니라 profiles.ranking_key(별도 난수)로 가리킨다.
--
-- 실행 뒤 할 일 (사용자):
--   1) 지역 집계를 켜려면 토큰을 직접 만들어(긴 무작위 문자열) DB 에는 해시만 넣는다. 토큰 원문은 이 파일·저장소에 두지 않는다.
--        insert into public.private_settings(name, value_hash)
--        values ('region_stat_token', encode(extensions.digest('<만든 토큰 원문>', 'sha256'), 'hex'))
--        on conflict (name) do update set value_hash = excluded.value_hash;
--      같은 원문을 Cloudflare Pages 비밀값 REGION_STAT_TOKEN 으로 넣고 배포한다. 비밀값이 없으면 worker 는 세지 않을 뿐 사이트는 그대로다.
--   2) 확인:
--        select count(*) from public.wma_factors;                                           -- 576 (3종목 × 2성별 × 96세)
--        select count(*) from public.profiles where show_in_ranking;                        -- 0 (아무도 안 켠 상태)
--        select has_function_privilege('anon', 'public.public_ranking(text,text,integer,boolean,integer)', 'EXECUTE');  -- true
--        select has_function_privilege('anon', 'public.admin_verify_record(uuid,text,boolean,text)', 'EXECUTE');        -- false
--        select has_table_privilege('authenticated', 'public.private_settings', 'SELECT');  -- false
--
-- 되돌리기: 파일 맨 아래 주석.

begin;

-- ── [0] 사전 점검 ─────────────────────────────────────────────────────────────────────────────
do $$
begin
  if to_regclass('public.profiles') is null or to_regclass('public.user_races') is null
     or to_regclass('public.races') is null or to_regclass('public.stat_daily') is null then
    raise exception '0029 중단: profiles / user_races / races / stat_daily 중 없는 것이 있습니다.';
  end if;
  if to_regprocedure('public.is_admin()') is null or to_regprocedure('public.rate_take(text,integer,integer)') is null or to_regclass('public.rate_limits') is null
     or to_regprocedure('public.stat_hit(jsonb)') is null or to_regprocedure('extensions.digest(text,text)') is null then
    raise exception '0029 중단: is_admin() / rate_take / stat_hit / extensions.digest 중 없는 것이 있습니다 (0010·0012).';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'banned_until') then
    raise exception '0029 중단: profiles.banned_until 이 없습니다 (0014 먼저).';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'user_races' and column_name = 'participation_count') then
    raise exception '0029 중단: user_races.participation_count 가 없습니다 (0019 먼저).';
  end if;
end $$;

-- ── [1] 공개 설정 칸 (profiles) ───────────────────────────────────────────────────────────────
alter table public.profiles add column if not exists show_in_ranking boolean not null default false;
alter table public.profiles add column if not exists birth_year smallint;
alter table public.profiles add column if not exists gender text;
alter table public.profiles add column if not exists ranking_province text;
alter table public.profiles add column if not exists ranking_key uuid not null default gen_random_uuid();

alter table public.profiles drop constraint if exists profiles_birth_year_range;
alter table public.profiles add constraint profiles_birth_year_range check (birth_year is null or birth_year between 1900 and 2100);
alter table public.profiles drop constraint if exists profiles_gender_mf;
alter table public.profiles add constraint profiles_gender_mf check (gender is null or gender in ('M', 'F'));
-- 시·도 id: src/lib/places.ts PROVINCES.id (해외 거주면 null)
alter table public.profiles drop constraint if exists profiles_ranking_province_id;
alter table public.profiles add constraint profiles_ranking_province_id check (ranking_province is null or ranking_province in (
  'seoul', 'gyeonggi', 'incheon', 'gangwon', 'north-chungcheong', 'south-chungcheong', 'daejeon', 'sejong', 'north-jeolla',
  'south-jeolla', 'gwangju', 'north-gyeongsang', 'south-gyeongsang', 'daegu', 'ulsan', 'busan', 'jeju'));
create unique index if not exists profiles_ranking_key_uniq on public.profiles (ranking_key);

-- 본인이 직접 UPDATE 해도 공개용 키는 못 바꾼다(관리·함수 경로만). 생년은 올해를 넘을 수 없다.
create or replace function public.profiles_guard_ranking()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('anon', 'authenticated') then
    new.ranking_key := old.ranking_key;
  end if;
  if new.birth_year is not null and new.birth_year > extract(year from (now() at time zone 'Asia/Seoul'))::int then
    raise exception '출생연도가 올해보다 클 수 없습니다.';
  end if;
  return new;
end $$;
revoke execute on function public.profiles_guard_ranking() from public, anon, authenticated;
drop trigger if exists profiles_guard_ranking on public.profiles;
create trigger profiles_guard_ranking before update on public.profiles
  for each row execute function public.profiles_guard_ranking();

-- ── [2] 기록 인증 칸 (user_races) ─────────────────────────────────────────────────────────────
-- 새 칸에는 authenticated 의 insert·update 칸 권한을 주지 않는다(0013·0019 의 칸 단위 grant 그대로) — 링크는 set_record_result_url,
-- 인증은 관리자 rpc 로만 바뀐다. 읽기는 본인 행만(기존 RLS).
alter table public.user_races add column if not exists result_url text;
alter table public.user_races add column if not exists verified_at timestamptz;
alter table public.user_races add column if not exists verify_note text;

alter table public.user_races drop constraint if exists user_races_result_url_https;
alter table public.user_races add constraint user_races_result_url_https check (
  result_url is null or (char_length(result_url) <= 300 and result_url ~* '^https://[^[:space:]<>"''`\\]{4,}$'));
alter table public.user_races drop constraint if exists user_races_verify_note_len;
alter table public.user_races add constraint user_races_verify_note_len check (verify_note is null or char_length(verify_note) <= 200);
alter table public.user_races drop constraint if exists user_races_verified_needs_url;
alter table public.user_races add constraint user_races_verified_needs_url check (verified_at is null or (result_url is not null and finish_sec is not null));

-- 인증된 뒤 기록·종목·링크를 바꾸면 인증이 풀린다. 사용자 경로의 INSERT 로는 인증 칸을 못 넣는다.
create or replace function public.user_races_verify_reset()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if current_user in ('anon', 'authenticated') then
      new.verified_at := null;
      new.verify_note := null;
      new.result_url := null;
    end if;
  elsif new.finish_sec is distinct from old.finish_sec or new.distance_km is distinct from old.distance_km
     or new.distance is distinct from old.distance or new.status is distinct from old.status
     or new.result_url is distinct from old.result_url then
    new.verified_at := null;
  end if;
  return new;
end $$;
revoke execute on function public.user_races_verify_reset() from public, anon, authenticated;
drop trigger if exists user_races_verify_reset on public.user_races;
create trigger user_races_verify_reset before insert or update on public.user_races
  for each row execute function public.user_races_verify_reset();

-- ── [3] 지역 방문 집계 ────────────────────────────────────────────────────────────────────────
-- 비밀 토큰 해시를 두는 표. 아무도(anon·authenticated) 읽지 못한다 — 아래 함수(security definer)만 읽는다.
create table if not exists public.private_settings (
  name       text primary key,
  value_hash text not null
);
alter table public.private_settings enable row level security;
revoke all on public.private_settings from public, anon, authenticated;

-- worker(request.cf)가 정한 지역 키만 센다. 키 모양: 'KR-11' 같은 한국 시·도 17개 · 'KR'(시·도를 모를 때) · 두 글자 나라 코드.
-- p_client: worker 가 요청 IP 로 만든 해시(64자 16진). 주면 같은 사람이 하루에 20번 넘게 세지 못하게 rate_limits 에 센다
-- (rate_take 와 같은 표·같은 하루 보관 — 원본 IP 는 DB 에 오지 않는다). 안 주면(로컬 확인) 건너뛴다.
create or replace function public.stat_region_hit(p_key text, p_token text, p_client text default null)
returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare
  h text;
  today date := (now() at time zone 'Asia/Seoul')::date;
  total bigint;
  used int;
begin
  if p_key is null or p_token is null or char_length(p_token) < 16 or char_length(p_token) > 200
     or p_key !~ '^(KR-(11|26|27|28|29|30|31|36|41|42|43|44|45|46|47|48|50)|KR|[A-Z]{2})$' then
    return false;
  end if;
  select s.value_hash into h from public.private_settings s where s.name = 'region_stat_token';
  if h is null or h <> encode(extensions.digest(p_token, 'sha256'), 'hex') then return false; end if;
  -- 폭주 대비: 하루 전체 상한
  select coalesce(sum(n), 0) into total from public.stat_daily where day = today and event = 'visit_region';
  if total >= 200000 then return false; end if;
  if p_client is not null and p_client ~ '^[0-9a-f]{64}$' then
    insert into public.rate_limits(bucket, ip_hash, n) values ('region', p_client, 1)
    on conflict (bucket, ip_hash, day) do update set n = public.rate_limits.n + 1
    returning n into used;
    if used > 20 then return false; end if;
  end if;
  insert into public.stat_daily(day, event, key, n) values (today, 'visit_region', p_key, 1)
  on conflict (day, event, key) do update set n = public.stat_daily.n + 1;
  return true;
end $$;
revoke execute on function public.stat_region_hit(text, text, text) from public;
grant execute on function public.stat_region_hit(text, text, text) to anon, authenticated;

-- 공개용: 건수 없이 비율(%)만. scope 'kr' = 한국 시·도 키 합계 대비, 'world' = 나라별('KR' 과 'KR-xx' 는 'KR' 하나로) 전체 대비.
-- 그 기간 scope 합계가 50 미만이면 그 scope 는 0행, 직전 같은 기간 합계가 50 미만이면 prev_pct 는 null.
create or replace function public.public_region_share(p_days integer default 30)
returns table (scope text, region text, pct numeric, prev_pct numeric)
language sql stable security definer set search_path = public as $$
  with p as (
    select case when p_days in (7, 30) then p_days else 30 end as d, (now() at time zone 'Asia/Seoul')::date as today
  ), w as (
    select case when s.day > p.today - p.d then 'cur' else 'prev' end as per, s.key, s.n
      from public.stat_daily s, p
     where s.event = 'visit_region' and s.day > p.today - 2 * p.d
  ), k as (
    select per, scope, region, sum(n) as n from (
      select per, 'kr'::text as scope, key as region, n from w where key like 'KR-%'
      union all
      select per, 'world'::text, case when key like 'KR-%' then 'KR' else key end, n from w
    ) x group by per, scope, region
  ), t as (
    select per, scope, sum(n) as tot from k group by per, scope
  )
  select c.scope, c.region,
         round(c.n * 100.0 / tc.tot, 1),
         case when tp.tot >= 50 then round(coalesce(pv.n, 0) * 100.0 / tp.tot, 1) end
    from k c
    join t tc on tc.per = 'cur' and tc.scope = c.scope and tc.tot >= 50
    left join t tp on tp.per = 'prev' and tp.scope = c.scope
    left join k pv on pv.per = 'prev' and pv.scope = c.scope and pv.region = c.region
   where c.per = 'cur'
   order by c.scope, c.n desc, c.region
$$;
revoke execute on function public.public_region_share(integer) from public;
grant execute on function public.public_region_share(integer) to anon, authenticated;

-- 관리자용: 실제 건수 (최근 p_days 일 / 그 직전 p_days 일)
create or replace function public.admin_region_stats(p_days integer default 30)
returns table (region text, n_cur bigint, n_prev bigint)
language plpgsql stable security definer set search_path = public as $$
declare
  d int := greatest(least(coalesce(p_days, 30), 366), 1);
  today date := (now() at time zone 'Asia/Seoul')::date;
begin
  if not public.is_admin() then raise exception '관리자만 볼 수 있습니다.'; end if;
  return query
    select s.key,
           coalesce(sum(s.n) filter (where s.day > today - d), 0)::bigint,
           coalesce(sum(s.n) filter (where s.day <= today - d), 0)::bigint
      from public.stat_daily s
     where s.event = 'visit_region' and s.day > today - 2 * d
     group by s.key
     order by 2 desc, 1;
end $$;
revoke execute on function public.admin_region_stats(integer) from public, anon, authenticated;
grant execute on function public.admin_region_stats(integer) to authenticated;

-- ── [4] 나이·성별 보정 계수 (WMA 도로 연령 계수 2020 — 출처 src/lib/ageGraded.ts) ────────────────
create table if not exists public.wma_factors (
  distance text not null check (distance in ('full', 'half', '10k')),
  gender   text not null check (gender in ('M', 'F')),
  age      smallint not null check (age between 5 and 100),
  factor   numeric(6,4) not null check (factor > 0 and factor <= 1),
  primary key (distance, gender, age)
);
create table if not exists public.wma_open_class (
  distance text not null check (distance in ('full', 'half', '10k')),
  gender   text not null check (gender in ('M', 'F')),
  sec      integer not null check (sec > 0),
  primary key (distance, gender)
);
alter table public.wma_factors enable row level security;
alter table public.wma_open_class enable row level security;
revoke all on public.wma_factors, public.wma_open_class from public, anon, authenticated;

insert into public.wma_open_class(distance, gender, sec) values
  ('full', 'M', 7299), ('full', 'F', 8044), ('half', 'M', 3481), ('half', 'F', 3898), ('10k', 'M', 1584), ('10k', 'F', 1783)
on conflict (distance, gender) do update set sec = excluded.sec;

insert into public.wma_factors(distance, gender, age, factor) values
  ('full','M',5,0.6056), ('full','M',6,0.6596), ('full','M',7,0.7096), ('full','M',8,0.7556), ('full','M',9,0.7976), ('full','M',10,0.8356),
  ('full','M',11,0.8696), ('full','M',12,0.8996), ('full','M',13,0.9256), ('full','M',14,0.9476), ('full','M',15,0.9656), ('full','M',16,0.9796),
  ('full','M',17,0.9916), ('full','M',18,0.9993), ('full','M',19,1.0000), ('full','M',20,1.0000), ('full','M',21,1.0000), ('full','M',22,1.0000),
  ('full','M',23,1.0000), ('full','M',24,1.0000), ('full','M',25,1.0000), ('full','M',26,1.0000), ('full','M',27,1.0000), ('full','M',28,1.0000),
  ('full','M',29,1.0000), ('full','M',30,1.0000), ('full','M',31,1.0000), ('full','M',32,0.9998), ('full','M',33,0.9988), ('full','M',34,0.9971),
  ('full','M',35,0.9945), ('full','M',36,0.9911), ('full','M',37,0.9870), ('full','M',38,0.9820), ('full','M',39,0.9762), ('full','M',40,0.9696),
  ('full','M',41,0.9623), ('full','M',42,0.9545), ('full','M',43,0.9467), ('full','M',44,0.9389), ('full','M',45,0.9311), ('full','M',46,0.9234),
  ('full','M',47,0.9156), ('full','M',48,0.9078), ('full','M',49,0.9000), ('full','M',50,0.8922), ('full','M',51,0.8845), ('full','M',52,0.8767),
  ('full','M',53,0.8689), ('full','M',54,0.8611), ('full','M',55,0.8533), ('full','M',56,0.8456), ('full','M',57,0.8378), ('full','M',58,0.8300),
  ('full','M',59,0.8222), ('full','M',60,0.8144), ('full','M',61,0.8067), ('full','M',62,0.7989), ('full','M',63,0.7911), ('full','M',64,0.7833),
  ('full','M',65,0.7755), ('full','M',66,0.7678), ('full','M',67,0.7600), ('full','M',68,0.7522), ('full','M',69,0.7444), ('full','M',70,0.7366),
  ('full','M',71,0.7286), ('full','M',72,0.7198), ('full','M',73,0.7104), ('full','M',74,0.7002), ('full','M',75,0.6893), ('full','M',76,0.6778),
  ('full','M',77,0.6655), ('full','M',78,0.6526), ('full','M',79,0.6389), ('full','M',80,0.6245), ('full','M',81,0.6095), ('full','M',82,0.5937),
  ('full','M',83,0.5773), ('full','M',84,0.5601), ('full','M',85,0.5422), ('full','M',86,0.5237), ('full','M',87,0.5044), ('full','M',88,0.4845),
  ('full','M',89,0.4638), ('full','M',90,0.4424), ('full','M',91,0.4204), ('full','M',92,0.3976), ('full','M',93,0.3742), ('full','M',94,0.3500),
  ('full','M',95,0.3251), ('full','M',96,0.2996), ('full','M',97,0.2733), ('full','M',98,0.2464), ('full','M',99,0.2187), ('full','M',100,0.1903),
  ('full','F',5,0.6770), ('full','F',6,0.7103), ('full','F',7,0.7418), ('full','F',8,0.7714), ('full','F',9,0.7992), ('full','F',10,0.8253),
  ('full','F',11,0.8494), ('full','F',12,0.8718), ('full','F',13,0.8924), ('full','F',14,0.9111), ('full','F',15,0.9280), ('full','F',16,0.9440),
  ('full','F',17,0.9600), ('full','F',18,0.9744), ('full','F',19,0.9856), ('full','F',20,0.9936), ('full','F',21,0.9984), ('full','F',22,1.0000),
  ('full','F',23,1.0000), ('full','F',24,1.0000), ('full','F',25,1.0000), ('full','F',26,1.0000), ('full','F',27,1.0000), ('full','F',28,1.0000),
  ('full','F',29,1.0000), ('full','F',30,1.0000), ('full','F',31,1.0000), ('full','F',32,0.9999), ('full','F',33,0.9993), ('full','F',34,0.9981),
  ('full','F',35,0.9961), ('full','F',36,0.9935), ('full','F',37,0.9902), ('full','F',38,0.9862), ('full','F',39,0.9815), ('full','F',40,0.9762),
  ('full','F',41,0.9702), ('full','F',42,0.9635), ('full','F',43,0.9562), ('full','F',44,0.9482), ('full','F',45,0.9395), ('full','F',46,0.9301),
  ('full','F',47,0.9200), ('full','F',48,0.9093), ('full','F',49,0.8982), ('full','F',50,0.8872), ('full','F',51,0.8761), ('full','F',52,0.8651),
  ('full','F',53,0.8540), ('full','F',54,0.8429), ('full','F',55,0.8319), ('full','F',56,0.8208), ('full','F',57,0.8098), ('full','F',58,0.7987),
  ('full','F',59,0.7876), ('full','F',60,0.7766), ('full','F',61,0.7655), ('full','F',62,0.7545), ('full','F',63,0.7434), ('full','F',64,0.7323),
  ('full','F',65,0.7213), ('full','F',66,0.7102), ('full','F',67,0.6992), ('full','F',68,0.6881), ('full','F',69,0.6770), ('full','F',70,0.6660),
  ('full','F',71,0.6549), ('full','F',72,0.6439), ('full','F',73,0.6328), ('full','F',74,0.6217), ('full','F',75,0.6103), ('full','F',76,0.5980),
  ('full','F',77,0.5850), ('full','F',78,0.5711), ('full','F',79,0.5564), ('full','F',80,0.5410), ('full','F',81,0.5247), ('full','F',82,0.5077),
  ('full','F',83,0.4898), ('full','F',84,0.4711), ('full','F',85,0.4517), ('full','F',86,0.4314), ('full','F',87,0.4104), ('full','F',88,0.3885),
  ('full','F',89,0.3658), ('full','F',90,0.3424), ('full','F',91,0.3181), ('full','F',92,0.2931), ('full','F',93,0.2672), ('full','F',94,0.2405),
  ('full','F',95,0.2131), ('full','F',96,0.1848), ('full','F',97,0.1558), ('full','F',98,0.1259), ('full','F',99,0.0952), ('full','F',100,0.0638),
  ('half','M',5,0.6056), ('half','M',6,0.6596), ('half','M',7,0.7096), ('half','M',8,0.7556), ('half','M',9,0.7976), ('half','M',10,0.8356),
  ('half','M',11,0.8696), ('half','M',12,0.8996), ('half','M',13,0.9256), ('half','M',14,0.9476), ('half','M',15,0.9656), ('half','M',16,0.9796),
  ('half','M',17,0.9916), ('half','M',18,0.9993), ('half','M',19,1.0000), ('half','M',20,1.0000), ('half','M',21,1.0000), ('half','M',22,1.0000),
  ('half','M',23,1.0000), ('half','M',24,1.0000), ('half','M',25,1.0000), ('half','M',26,1.0000), ('half','M',27,1.0000), ('half','M',28,1.0000),
  ('half','M',29,1.0000), ('half','M',30,1.0000), ('half','M',31,1.0000), ('half','M',32,0.9998), ('half','M',33,0.9988), ('half','M',34,0.9971),
  ('half','M',35,0.9945), ('half','M',36,0.9911), ('half','M',37,0.9870), ('half','M',38,0.9820), ('half','M',39,0.9762), ('half','M',40,0.9696),
  ('half','M',41,0.9623), ('half','M',42,0.9545), ('half','M',43,0.9467), ('half','M',44,0.9389), ('half','M',45,0.9311), ('half','M',46,0.9234),
  ('half','M',47,0.9156), ('half','M',48,0.9078), ('half','M',49,0.9000), ('half','M',50,0.8922), ('half','M',51,0.8845), ('half','M',52,0.8767),
  ('half','M',53,0.8689), ('half','M',54,0.8611), ('half','M',55,0.8533), ('half','M',56,0.8456), ('half','M',57,0.8378), ('half','M',58,0.8300),
  ('half','M',59,0.8222), ('half','M',60,0.8144), ('half','M',61,0.8067), ('half','M',62,0.7989), ('half','M',63,0.7911), ('half','M',64,0.7833),
  ('half','M',65,0.7755), ('half','M',66,0.7678), ('half','M',67,0.7600), ('half','M',68,0.7522), ('half','M',69,0.7444), ('half','M',70,0.7366),
  ('half','M',71,0.7285), ('half','M',72,0.7197), ('half','M',73,0.7102), ('half','M',74,0.7001), ('half','M',75,0.6892), ('half','M',76,0.6777),
  ('half','M',77,0.6655), ('half','M',78,0.6526), ('half','M',79,0.6390), ('half','M',80,0.6247), ('half','M',81,0.6098), ('half','M',82,0.5942),
  ('half','M',83,0.5779), ('half','M',84,0.5609), ('half','M',85,0.5432), ('half','M',86,0.5249), ('half','M',87,0.5058), ('half','M',88,0.4861),
  ('half','M',89,0.4657), ('half','M',90,0.4446), ('half','M',91,0.4229), ('half','M',92,0.4004), ('half','M',93,0.3773), ('half','M',94,0.3535),
  ('half','M',95,0.3290), ('half','M',96,0.3039), ('half','M',97,0.2780), ('half','M',98,0.2515), ('half','M',99,0.2242), ('half','M',100,0.1963),
  ('half','F',5,0.6335), ('half','F',6,0.6698), ('half','F',7,0.7043), ('half','F',8,0.7369), ('half','F',9,0.7677), ('half','F',10,0.7968),
  ('half','F',11,0.8239), ('half','F',12,0.8493), ('half','F',13,0.8729), ('half','F',14,0.8946), ('half','F',15,0.9145), ('half','F',16,0.9335),
  ('half','F',17,0.9525), ('half','F',18,0.9696), ('half','F',19,0.9829), ('half','F',20,0.9924), ('half','F',21,0.9981), ('half','F',22,1.0000),
  ('half','F',23,1.0000), ('half','F',24,1.0000), ('half','F',25,1.0000), ('half','F',26,1.0000), ('half','F',27,1.0000), ('half','F',28,1.0000),
  ('half','F',29,1.0000), ('half','F',30,0.9997), ('half','F',31,0.9989), ('half','F',32,0.9976), ('half','F',33,0.9958), ('half','F',34,0.9934),
  ('half','F',35,0.9904), ('half','F',36,0.9870), ('half','F',37,0.9830), ('half','F',38,0.9785), ('half','F',39,0.9735), ('half','F',40,0.9679),
  ('half','F',41,0.9618), ('half','F',42,0.9552), ('half','F',43,0.9480), ('half','F',44,0.9403), ('half','F',45,0.9321), ('half','F',46,0.9233),
  ('half','F',47,0.9140), ('half','F',48,0.9042), ('half','F',49,0.8939), ('half','F',50,0.8835), ('half','F',51,0.8731), ('half','F',52,0.8627),
  ('half','F',53,0.8523), ('half','F',54,0.8419), ('half','F',55,0.8315), ('half','F',56,0.8211), ('half','F',57,0.8107), ('half','F',58,0.8003),
  ('half','F',59,0.7899), ('half','F',60,0.7795), ('half','F',61,0.7691), ('half','F',62,0.7587), ('half','F',63,0.7483), ('half','F',64,0.7379),
  ('half','F',65,0.7275), ('half','F',66,0.7171), ('half','F',67,0.7067), ('half','F',68,0.6963), ('half','F',69,0.6859), ('half','F',70,0.6755),
  ('half','F',71,0.6651), ('half','F',72,0.6547), ('half','F',73,0.6443), ('half','F',74,0.6339), ('half','F',75,0.6235), ('half','F',76,0.6131),
  ('half','F',77,0.6022), ('half','F',78,0.5906), ('half','F',79,0.5781), ('half','F',80,0.5648), ('half','F',81,0.5507), ('half','F',82,0.5359),
  ('half','F',83,0.5202), ('half','F',84,0.5037), ('half','F',85,0.4865), ('half','F',86,0.4684), ('half','F',87,0.4496), ('half','F',88,0.4299),
  ('half','F',89,0.4094), ('half','F',90,0.3882), ('half','F',91,0.3661), ('half','F',92,0.3433), ('half','F',93,0.3196), ('half','F',94,0.2952),
  ('half','F',95,0.2700), ('half','F',96,0.2439), ('half','F',97,0.2171), ('half','F',98,0.1894), ('half','F',99,0.1610), ('half','F',100,0.1318),
  ('10k','M',5,0.6080), ('10k','M',6,0.6620), ('10k','M',7,0.7120), ('10k','M',8,0.7580), ('10k','M',9,0.8000), ('10k','M',10,0.8380),
  ('10k','M',11,0.8720), ('10k','M',12,0.9020), ('10k','M',13,0.9280), ('10k','M',14,0.9500), ('10k','M',15,0.9680), ('10k','M',16,0.9820),
  ('10k','M',17,0.9920), ('10k','M',18,0.9980), ('10k','M',19,1.0000), ('10k','M',20,1.0000), ('10k','M',21,1.0000), ('10k','M',22,1.0000),
  ('10k','M',23,1.0000), ('10k','M',24,1.0000), ('10k','M',25,1.0000), ('10k','M',26,1.0000), ('10k','M',27,1.0000), ('10k','M',28,1.0000),
  ('10k','M',29,1.0000), ('10k','M',30,1.0000), ('10k','M',31,0.9996), ('10k','M',32,0.9985), ('10k','M',33,0.9967), ('10k','M',34,0.9942),
  ('10k','M',35,0.9909), ('10k','M',36,0.9869), ('10k','M',37,0.9822), ('10k','M',38,0.9767), ('10k','M',39,0.9705), ('10k','M',40,0.9636),
  ('10k','M',41,0.9561), ('10k','M',42,0.9486), ('10k','M',43,0.9411), ('10k','M',44,0.9336), ('10k','M',45,0.9261), ('10k','M',46,0.9186),
  ('10k','M',47,0.9111), ('10k','M',48,0.9036), ('10k','M',49,0.8961), ('10k','M',50,0.8886), ('10k','M',51,0.8811), ('10k','M',52,0.8736),
  ('10k','M',53,0.8661), ('10k','M',54,0.8586), ('10k','M',55,0.8511), ('10k','M',56,0.8436), ('10k','M',57,0.8361), ('10k','M',58,0.8286),
  ('10k','M',59,0.8211), ('10k','M',60,0.8136), ('10k','M',61,0.8061), ('10k','M',62,0.7986), ('10k','M',63,0.7911), ('10k','M',64,0.7836),
  ('10k','M',65,0.7761), ('10k','M',66,0.7686), ('10k','M',67,0.7611), ('10k','M',68,0.7536), ('10k','M',69,0.7461), ('10k','M',70,0.7386),
  ('10k','M',71,0.7308), ('10k','M',72,0.7223), ('10k','M',73,0.7131), ('10k','M',74,0.7033), ('10k','M',75,0.6928), ('10k','M',76,0.6816),
  ('10k','M',77,0.6697), ('10k','M',78,0.6572), ('10k','M',79,0.6440), ('10k','M',80,0.6301), ('10k','M',81,0.6156), ('10k','M',82,0.6004),
  ('10k','M',83,0.5845), ('10k','M',84,0.5680), ('10k','M',85,0.5508), ('10k','M',86,0.5329), ('10k','M',87,0.5143), ('10k','M',88,0.4951),
  ('10k','M',89,0.4752), ('10k','M',90,0.4546), ('10k','M',91,0.4334), ('10k','M',92,0.4115), ('10k','M',93,0.3889), ('10k','M',94,0.3657),
  ('10k','M',95,0.3418), ('10k','M',96,0.3172), ('10k','M',97,0.2919), ('10k','M',98,0.2660), ('10k','M',99,0.2394), ('10k','M',100,0.2121),
  ('10k','F',5,0.6850), ('10k','F',6,0.7183), ('10k','F',7,0.7498), ('10k','F',8,0.7794), ('10k','F',9,0.8072), ('10k','F',10,0.8333),
  ('10k','F',11,0.8574), ('10k','F',12,0.8798), ('10k','F',13,0.9004), ('10k','F',14,0.9191), ('10k','F',15,0.9360), ('10k','F',16,0.9520),
  ('10k','F',17,0.9680), ('10k','F',18,0.9820), ('10k','F',19,0.9920), ('10k','F',20,0.9980), ('10k','F',21,1.0000), ('10k','F',22,1.0000),
  ('10k','F',23,1.0000), ('10k','F',24,1.0000), ('10k','F',25,1.0000), ('10k','F',26,1.0000), ('10k','F',27,1.0000), ('10k','F',28,0.9998),
  ('10k','F',29,0.9991), ('10k','F',30,0.9980), ('10k','F',31,0.9964), ('10k','F',32,0.9944), ('10k','F',33,0.9920), ('10k','F',34,0.9891),
  ('10k','F',35,0.9857), ('10k','F',36,0.9819), ('10k','F',37,0.9777), ('10k','F',38,0.9730), ('10k','F',39,0.9679), ('10k','F',40,0.9623),
  ('10k','F',41,0.9563), ('10k','F',42,0.9499), ('10k','F',43,0.9429), ('10k','F',44,0.9356), ('10k','F',45,0.9278), ('10k','F',46,0.9195),
  ('10k','F',47,0.9109), ('10k','F',48,0.9017), ('10k','F',49,0.8921), ('10k','F',50,0.8822), ('10k','F',51,0.8723), ('10k','F',52,0.8623),
  ('10k','F',53,0.8524), ('10k','F',54,0.8425), ('10k','F',55,0.8325), ('10k','F',56,0.8226), ('10k','F',57,0.8126), ('10k','F',58,0.8027),
  ('10k','F',59,0.7928), ('10k','F',60,0.7828), ('10k','F',61,0.7729), ('10k','F',62,0.7629), ('10k','F',63,0.7530), ('10k','F',64,0.7431),
  ('10k','F',65,0.7331), ('10k','F',66,0.7232), ('10k','F',67,0.7132), ('10k','F',68,0.7033), ('10k','F',69,0.6934), ('10k','F',70,0.6834),
  ('10k','F',71,0.6735), ('10k','F',72,0.6635), ('10k','F',73,0.6536), ('10k','F',74,0.6437), ('10k','F',75,0.6337), ('10k','F',76,0.6234),
  ('10k','F',77,0.6123), ('10k','F',78,0.6005), ('10k','F',79,0.5879), ('10k','F',80,0.5745), ('10k','F',81,0.5604), ('10k','F',82,0.5455),
  ('10k','F',83,0.5299), ('10k','F',84,0.5135), ('10k','F',85,0.4963), ('10k','F',86,0.4784), ('10k','F',87,0.4597), ('10k','F',88,0.4403),
  ('10k','F',89,0.4201), ('10k','F',90,0.3991), ('10k','F',91,0.3774), ('10k','F',92,0.3549), ('10k','F',93,0.3317), ('10k','F',94,0.3077),
  ('10k','F',95,0.2829), ('10k','F',96,0.2574), ('10k','F',97,0.2311), ('10k','F',98,0.2041), ('10k','F',99,0.1763), ('10k','F',100,0.1477)
on conflict (distance, gender, age) do update set factor = excluded.factor;

-- 점수(%) = 오픈 클래스 기록 ÷ (계수 × 내 기록) × 100, 소수 둘째 자리 (src/lib/ageGraded.ts ageGraded 와 같다)
create or replace function public.age_graded(p_distance text, p_gender text, p_age integer, p_sec integer)
returns numeric
language sql stable set search_path = public as $$
  select round(oc.sec::numeric / (f.factor * p_sec) * 100, 2)
    from public.wma_factors f
    join public.wma_open_class oc on oc.distance = f.distance and oc.gender = f.gender
   where f.distance = p_distance and f.gender = p_gender and f.age = p_age and p_sec > 0
$$;
revoke execute on function public.age_graded(text, text, integer, integer) from public, anon, authenticated;

-- ── [5] 순위 규칙 함수 (src/lib/ranking.ts 와 같은 규칙) ──────────────────────────────────────
create or replace function public.ranking_kst_year()
returns integer language sql stable as $$ select extract(year from (now() at time zone 'Asia/Seoul'))::int $$;

-- 종목 분류: 거리(km)가 있으면 거리로, 없을 때만 종목 이름('풀'·'하프'·'10km')으로. 순위 대상이 아니면 null
create or replace function public.ranking_dist(p_km numeric, p_label text)
returns text language sql immutable as $$
  select case
    when p_km is not null then
      case when p_km between 41.895 and 42.495 then 'full'
           when p_km between 20.8975 and 21.2975 then 'half'
           when p_km between 9.85 and 10.15 then '10k' end
    when btrim(coalesce(p_label, '')) = '풀' or lower(btrim(coalesce(p_label, ''))) in ('full', 'marathon') then 'full'
    when btrim(coalesce(p_label, '')) = '하프' or lower(btrim(coalesce(p_label, ''))) = 'half' then 'half'
    when lower(btrim(coalesce(p_label, ''))) ~ '^10[[:space:]]*(km|k)$' then '10k'
  end
$$;

-- 이상한 기록 제외 범위 (SANITY)
create or replace function public.ranking_sane(p_dist text, p_sec integer)
returns boolean language sql immutable as $$
  select case p_dist
    when 'full' then p_sec between 7200 and 36000
    when 'half' then p_sec between 3480 and 18000
    when '10k'  then p_sec between 1560 and 9000
    else false end
$$;

-- city_ko('경남 김해' …) → 시·도 id (src/lib/places.ts provinceOf 와 같은 규칙: 첫 낱말이 이름으로 시작하는 첫 시·도)
create or replace function public.kr_province_id(p_city text)
returns text language sql immutable as $$
  select v.id
    from (values
      (1, 'seoul', '서울'), (2, 'gyeonggi', '경기'), (3, 'incheon', '인천'), (4, 'gangwon', '강원'),
      (5, 'north-chungcheong', '충북'), (5, 'north-chungcheong', '충청북'),
      (6, 'south-chungcheong', '충남'), (6, 'south-chungcheong', '충청남'),
      (7, 'daejeon', '대전'), (8, 'sejong', '세종'),
      (9, 'north-jeolla', '전북'), (9, 'north-jeolla', '전라북'),
      (10, 'south-jeolla', '전남'), (10, 'south-jeolla', '전라남'),
      (11, 'gwangju', '광주'),
      (12, 'north-gyeongsang', '경북'), (12, 'north-gyeongsang', '경상북'),
      (13, 'south-gyeongsang', '경남'), (13, 'south-gyeongsang', '경상남'),
      (14, 'daegu', '대구'), (15, 'ulsan', '울산'), (16, 'busan', '부산'),
      (17, 'jeju', '제주'), (17, 'jeju', '서귀포')
    ) v(ord, id, k)
   where (regexp_split_to_array(btrim(coalesce(p_city, '')), '[[:space:]·]'))[1] like v.k || '%'
   order by v.ord
   limit 1
$$;

-- 공개해도 되는 러너 (내부용 — 공개 rpc 들이 부른다). [공개 조건] 은 이 한 곳에서만 정한다.
create or replace function public._ranking_pool()
returns table (user_id uuid, runner_key uuid, nickname text, province text, birth_year integer, gender text)
language sql stable security definer set search_path = public as $$
  select p.id, p.ranking_key, p.nickname, p.ranking_province, p.birth_year::int, p.gender
    from public.profiles p
   where p.show_in_ranking
     and p.birth_year is not null
     and public.ranking_kst_year() - p.birth_year >= 20
     and (p.banned_until is null or p.banned_until <= now())
$$;
revoke execute on function public._ranking_pool() from public, anon, authenticated;
revoke execute on function public.ranking_kst_year() from public, anon, authenticated;
revoke execute on function public.ranking_dist(numeric, text) from public, anon, authenticated;
revoke execute on function public.ranking_sane(text, integer) from public, anon, authenticated;
revoke execute on function public.kr_province_id(text) from public, anon, authenticated;

-- ── [6] 공개 읽기 rpc (security definer · 공개 칸만) ─────────────────────────────────────────
-- 부문별 최고 기록 순위. p_distance: 'full'|'half'|'10k'|'all'(종목 무관 나이·성별 보정 점수 종합).
--  · 러너당 1행(그 부문 최고 기록). 종목별은 기록(초) 짧은 순, 종합은 점수 높은 순. 같은 값은 같은 순위.
--  · 기록 연도(year) = last_year → 대회 날짜의 해 → 올해. 점수 계산은 그 해의 나이, 나이대(decade)·p_decade 필터는 지금 나이.
--  · 성별을 안 적은 러너는 종목별에는 나오되 age_graded 가 null, 종합(all)에서는 빠진다. p_gender 가 null 이면 성별 무관.
--  · 하루 IP 당 600회까지(rate_take) — 넘으면 빈 결과.
create or replace function public.public_ranking(
  p_distance text default 'full', p_gender text default null, p_decade integer default null,
  p_verified_only boolean default true, p_limit integer default 50)
returns table (rank integer, runner_id uuid, nickname text, province text, decade integer, gender text,
               finish_sec integer, age_graded numeric, verified boolean, race_id text, distance text, year integer)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  want text := coalesce(p_distance, 'full');
  lim int := least(greatest(coalesce(p_limit, 50), 1), 100);
  ky int := public.ranking_kst_year();
  vonly boolean := coalesce(p_verified_only, true);
begin
  if want not in ('full', 'half', '10k', 'all') then return; end if;
  if p_gender is not null and p_gender not in ('M', 'F') then return; end if;
  if not public.rate_take('ranking', 1, 600) then return; end if;
  return query
  with c as (
    select pl.runner_key, pl.nickname, pl.province, pl.gender, pl.birth_year,
           ((ky - pl.birth_year) / 10 * 10) as decade,
           u.race_id, public.ranking_dist(u.distance_km, u.distance) as dist, u.finish_sec,
           coalesce(u.last_year::int, extract(year from r.race_date)::int, ky) as yr,
           (u.verified_at is not null) as verified
      from public._ranking_pool() pl
      join public.user_races u on u.user_id = pl.user_id and u.status = 'finished' and u.finish_sec is not null
      join public.races r on r.id = u.race_id
  ), f as (
    select c.*, case when c.gender is not null then public.age_graded(c.dist, c.gender, c.yr - c.birth_year, c.finish_sec) end as ag
      from c
     where c.dist is not null and public.ranking_sane(c.dist, c.finish_sec)
       and (want = 'all' or c.dist = want)
       and (not vonly or c.verified)
       and (p_gender is null or c.gender = p_gender)
       and (p_decade is null or c.decade = p_decade)
  ), g as (
    select f.*, case when want = 'all' then -f.ag else f.finish_sec::numeric end as k from f
     where want <> 'all' or f.ag is not null
  ), b as (
    select distinct on (g.runner_key) g.* from g order by g.runner_key, g.k, g.finish_sec
  )
  select (rank() over (order by b.k))::int, b.runner_key, b.nickname, b.province, b.decade, b.gender,
         b.finish_sec, b.ag, b.verified, b.race_id, b.dist, b.yr
    from b
   order by 1, b.finish_sec, b.nickname
   limit lim;
end $$;
revoke execute on function public.public_ranking(text, text, integer, boolean, integer) from public;
grant execute on function public.public_ranking(text, text, integer, boolean, integer) to anon, authenticated;

-- '많이 뛴 러너'. p_sort: 'count'(완주 횟수 순) | 'countries'(방문 나라 수 순). 완주 횟수 = 완주 대회별 참가 횟수의 합.
-- 총 거리 = Σ(distance_km × 참가 횟수), 나라 수 = 완주한 대회의 나라 코드 가짓수, 시·도 수 = 국내 대회의 시·도 가짓수. 기록(초)은 내보내지 않는다.
create or replace function public.public_runners(p_sort text default 'count', p_limit integer default 50)
returns table (rank integer, runner_id uuid, nickname text, province text,
               finish_count integer, total_km numeric, country_count integer, province_count integer)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  by_countries boolean := coalesce(p_sort, 'count') = 'countries';
  lim int := least(greatest(coalesce(p_limit, 50), 1), 100);
begin
  if not public.rate_take('ranking', 1, 600) then return; end if;
  return query
  with a as (
    select pl.runner_key, pl.nickname, pl.province,
           sum(u.participation_count)::int as fc,
           round(sum(coalesce(u.distance_km, 0) * u.participation_count), 1) as tk,
           count(distinct r.country_code)::int as cc,
           count(distinct case when r.country_code = 'KR' then public.kr_province_id(r.city_ko) end)::int as pc
      from public._ranking_pool() pl
      join public.user_races u on u.user_id = pl.user_id and u.status = 'finished'
      join public.races r on r.id = u.race_id
     group by pl.runner_key, pl.nickname, pl.province
  )
  select (rank() over (order by case when by_countries then a.cc else a.fc end desc))::int,
         a.runner_key, a.nickname, a.province, a.fc, a.tk, a.cc, a.pc
    from a
   order by 1, case when by_countries then a.fc else a.cc end desc, a.nickname
   limit lim;
end $$;
revoke execute on function public.public_runners(text, integer) from public;
grant execute on function public.public_runners(text, integer) to anon, authenticated;

-- 한 러너의 완주 지도: 완주한 대회 목록(좌표는 화면이 대회 목록에서 붙인다). 켜지 않은·정지·만 19세 미만(공개 조건 밖)이면 0행. 기록(초) 없음.
create or replace function public.public_runner_map(p_runner_id uuid)
returns table (race_id text, distance text, distance_km numeric, participation_count integer, last_year integer, verified boolean)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  if p_runner_id is null or not public.rate_take('ranking', 1, 600) then return; end if;
  return query
  select u.race_id, u.distance, u.distance_km, u.participation_count::int, u.last_year::int, (u.verified_at is not null)
    from public._ranking_pool() pl
    join public.user_races u on u.user_id = pl.user_id and u.status = 'finished'
   where pl.runner_key = p_runner_id
   order by u.last_year desc nulls last, u.race_id
   limit 1000;
end $$;
revoke execute on function public.public_runner_map(uuid) from public;
grant execute on function public.public_runner_map(uuid) to anon, authenticated;

-- ── [7] 회원 본인용 rpc ──────────────────────────────────────────────────────────────────────
create or replace function public.my_ranking_profile()
returns table (show_in_ranking boolean, birth_year integer, gender text, province text)
language sql stable security definer set search_path = public as $$
  select p.show_in_ranking, p.birth_year::int, p.gender, p.ranking_province
    from public.profiles p where p.id = (select auth.uid())
$$;
revoke execute on function public.my_ranking_profile() from public, anon, authenticated;
grant execute on function public.my_ranking_profile() to authenticated;

create or replace function public.set_ranking_profile(p_show boolean, p_birth_year integer, p_gender text, p_province text)
returns table (show_in_ranking boolean, birth_year integer, gender text, province text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare uid uuid := (select auth.uid());
begin
  if uid is null then raise exception '로그인이 필요합니다.'; end if;
  if not public.rate_take('ranking_set', 1, 60) then raise exception '잠시 뒤 다시 시도해 주세요.'; end if;
  if p_birth_year is not null and (p_birth_year < 1900 or p_birth_year > public.ranking_kst_year()) then
    raise exception '출생연도를 확인해 주세요.';
  end if;
  if p_gender is not null and p_gender not in ('M', 'F') then raise exception '성별 값이 올바르지 않습니다.'; end if;
  update public.profiles
     set show_in_ranking = coalesce(p_show, false), birth_year = p_birth_year, gender = p_gender,
         ranking_province = nullif(btrim(coalesce(p_province, '')), '')
   where id = uid;
  if not found then raise exception '프로필이 없습니다.'; end if;
  return query select p.show_in_ranking, p.birth_year::int, p.gender, p.ranking_province from public.profiles p where p.id = uid;
end $$;
revoke execute on function public.set_ranking_profile(boolean, integer, text, text) from public, anon, authenticated;
grant execute on function public.set_ranking_profile(boolean, integer, text, text) to authenticated;

-- 완주 기록에 공식 기록 조회 링크(https)를 붙이거나(빈 값이면 지움) 바꾼다. 바꾸면 인증은 풀린다.
create or replace function public.set_record_result_url(p_race_id text, p_url text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := (select auth.uid());
  u text := nullif(btrim(coalesce(p_url, '')), '');
begin
  if uid is null then raise exception '로그인이 필요합니다.'; end if;
  if not public.rate_take('result_url', 1, 60) then raise exception '잠시 뒤 다시 시도해 주세요.'; end if;
  if u is not null and (char_length(u) > 300 or u !~* '^https://[^[:space:]<>"''`\\]{4,}$') then
    raise exception '기록 조회 링크는 https:// 로 시작하는 주소여야 합니다.';
  end if;
  update public.user_races
     set result_url = u, verified_at = null, verify_note = null
   where user_id = uid and race_id = p_race_id and status = 'finished';
  if not found then raise exception '완주로 적은 대회가 아닙니다.'; end if;
end $$;
revoke execute on function public.set_record_result_url(text, text) from public, anon, authenticated;
grant execute on function public.set_record_result_url(text, text) to authenticated;

-- 내 기록의 인증 상태 (링크·인증 여부·관리자 메모) — 본인 행만
create or replace function public.my_record_proof()
returns table (race_id text, result_url text, verified boolean, verify_note text)
language sql stable security definer set search_path = public as $$
  select u.race_id, u.result_url, (u.verified_at is not null), u.verify_note
    from public.user_races u
   where u.user_id = (select auth.uid()) and (u.result_url is not null or u.verify_note is not null)
$$;
revoke execute on function public.my_record_proof() from public, anon, authenticated;
grant execute on function public.my_record_proof() to authenticated;

-- ── [8] 관리자 rpc (is_admin 아니면 예외) ────────────────────────────────────────────────────
create or replace function public.admin_pending_records(p_limit integer default 100)
returns table (user_id uuid, nickname text, race_id text, distance text, distance_km numeric, finish_sec integer,
               result_url text, updated_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.is_admin() then raise exception '관리자만 볼 수 있습니다.'; end if;
  return query
    select u.user_id, p.nickname, u.race_id, u.distance, u.distance_km, u.finish_sec, u.result_url, u.updated_at
      from public.user_races u
      left join public.profiles p on p.id = u.user_id
     where u.status = 'finished' and u.result_url is not null and u.verified_at is null and u.finish_sec is not null
     order by u.updated_at, u.race_id
     limit least(greatest(coalesce(p_limit, 100), 1), 500);
end $$;
revoke execute on function public.admin_pending_records(integer) from public, anon, authenticated;
grant execute on function public.admin_pending_records(integer) to authenticated;

-- p_ok = true: 확인함(verified). false: 반려 — 링크를 비우고 사유(p_note, 200자)만 남긴다(본인이 my_record_proof 로 본다).
create or replace function public.admin_verify_record(p_user_id uuid, p_race_id text, p_ok boolean, p_note text default null)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception '관리자만 할 수 있습니다.'; end if;
  update public.user_races u
     set verified_at = case when p_ok then now() end,
         verify_note = left(nullif(btrim(coalesce(p_note, '')), ''), 200),
         result_url = case when p_ok then u.result_url end
   where u.user_id = p_user_id and u.race_id = p_race_id and u.status = 'finished'
     and u.result_url is not null and u.finish_sec is not null;
  if not found then raise exception '확인할 기록이 없습니다(링크가 없거나 이미 바뀜).'; end if;
end $$;
revoke execute on function public.admin_verify_record(uuid, text, boolean, text) from public, anon, authenticated;
grant execute on function public.admin_verify_record(uuid, text, boolean, text) to authenticated;

-- ── [9] 사후 점검 ─────────────────────────────────────────────────────────────────────────────
do $$
declare bad text[] := '{}';
begin
  if (select count(*) from public.wma_factors) <> 576 or (select count(*) from public.wma_open_class) <> 6 then
    bad := bad || 'wma 표 행 수(576·6)가 아님'::text;
  end if;
  -- 처음 돌릴 때는 아무도 켜지 않은 상태여야 한다. 다시 돌릴 때는 이미 켠 사람이 있을 수 있으니 알리기만 한다.
  if exists (select 1 from public.profiles where show_in_ranking) then
    raise notice '0029: show_in_ranking = true 인 회원이 있습니다 (다시 실행한 경우라면 정상).';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'show_in_ranking' and column_default is distinct from 'false') then
    bad := bad || 'show_in_ranking 기본값이 false 가 아님'::text;
  end if;
  if has_table_privilege('anon', 'public.private_settings', 'SELECT') or has_table_privilege('authenticated', 'public.private_settings', 'SELECT')
     or has_table_privilege('anon', 'public.wma_factors', 'SELECT') or has_table_privilege('authenticated', 'public.wma_factors', 'SELECT') then
    bad := bad || 'private_settings / wma 표에 읽기 권한이 열려 있음'::text;
  end if;
  if has_column_privilege('authenticated', 'public.user_races', 'result_url', 'UPDATE')
     or has_column_privilege('authenticated', 'public.user_races', 'verified_at', 'UPDATE')
     or has_column_privilege('authenticated', 'public.user_races', 'verify_note', 'UPDATE')
     or has_column_privilege('authenticated', 'public.user_races', 'verified_at', 'INSERT')
     or has_column_privilege('authenticated', 'public.user_races', 'result_url', 'INSERT') then
    bad := bad || 'user_races 인증 칸에 사용자 쓰기 권한이 있음'::text;
  end if;
  if has_column_privilege('anon', 'public.user_races', 'result_url', 'SELECT') or has_table_privilege('anon', 'public.user_races', 'SELECT') then
    bad := bad || 'user_races 에 anon 읽기 권한이 있음'::text;
  end if;
  -- 공개 rpc 는 anon 실행 가능, 그 밖(관리·본인·내부)은 anon 실행 불가
  if not (has_function_privilege('anon', 'public.public_ranking(text,text,integer,boolean,integer)', 'EXECUTE')
          and has_function_privilege('anon', 'public.public_runners(text,integer)', 'EXECUTE')
          and has_function_privilege('anon', 'public.public_runner_map(uuid)', 'EXECUTE')
          and has_function_privilege('anon', 'public.public_region_share(integer)', 'EXECUTE')
          and has_function_privilege('anon', 'public.stat_region_hit(text,text,text)', 'EXECUTE')) then
    bad := bad || '공개 rpc 에 anon 실행 권한이 없음'::text;
  end if;
  if has_function_privilege('anon', 'public.admin_verify_record(uuid,text,boolean,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.admin_pending_records(integer)', 'EXECUTE')
     or has_function_privilege('anon', 'public.admin_region_stats(integer)', 'EXECUTE')
     or has_function_privilege('anon', 'public.set_ranking_profile(boolean,integer,text,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.set_record_result_url(text,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.my_ranking_profile()', 'EXECUTE')
     or has_function_privilege('anon', 'public.my_record_proof()', 'EXECUTE')
     or has_function_privilege('anon', 'public._ranking_pool()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public._ranking_pool()', 'EXECUTE')
     or has_function_privilege('anon', 'public.age_graded(text,text,integer,integer)', 'EXECUTE') then
    bad := bad || '관리·본인·내부 함수에 anon(또는 내부 함수에 authenticated) 실행 권한이 있음'::text;
  end if;
  -- 프로필을 모두에게 읽게 여는 정책이 없어야 한다 (생년·성별이 들어 있다 — 0012 L1)
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'profiles'
              and cmd in ('SELECT', 'ALL') and coalesce(qual, '') in ('true', '')) then
    bad := bad || 'profiles 에 모두에게 열린 SELECT 정책이 있음'::text;
  end if;
  if cardinality(bad) > 0 then
    raise exception '0029 중단: %', array_to_string(bad, ', ');
  end if;
end $$;

commit;

-- ═══ 되돌리기 (필요할 때만, 직접 실행) ═══
--   begin;
--   drop function if exists public.admin_verify_record(uuid, text, boolean, text);
--   drop function if exists public.admin_pending_records(integer);
--   drop function if exists public.my_record_proof();
--   drop function if exists public.set_record_result_url(text, text);
--   drop function if exists public.set_ranking_profile(boolean, integer, text, text);
--   drop function if exists public.my_ranking_profile();
--   drop function if exists public.public_runner_map(uuid);
--   drop function if exists public.public_runners(text, integer);
--   drop function if exists public.public_ranking(text, text, integer, boolean, integer);
--   drop function if exists public._ranking_pool();
--   drop function if exists public.kr_province_id(text);
--   drop function if exists public.ranking_sane(text, integer);
--   drop function if exists public.ranking_dist(numeric, text);
--   drop function if exists public.ranking_kst_year();
--   drop function if exists public.age_graded(text, text, integer, integer);
--   drop table if exists public.wma_factors, public.wma_open_class;
--   drop function if exists public.admin_region_stats(integer);
--   drop function if exists public.public_region_share(integer);
--   drop function if exists public.stat_region_hit(text, text, text);
--   drop table if exists public.private_settings;
--   drop trigger if exists user_races_verify_reset on public.user_races;
--   drop function if exists public.user_races_verify_reset();
--   alter table public.user_races drop constraint if exists user_races_verified_needs_url, drop constraint if exists user_races_verify_note_len,
--     drop constraint if exists user_races_result_url_https;
--   alter table public.user_races drop column if exists result_url, drop column if exists verified_at, drop column if exists verify_note;
--   drop trigger if exists profiles_guard_ranking on public.profiles;
--   drop function if exists public.profiles_guard_ranking();
--   alter table public.profiles drop constraint if exists profiles_ranking_province_id, drop constraint if exists profiles_gender_mf,
--     drop constraint if exists profiles_birth_year_range;
--   drop index if exists public.profiles_ranking_key_uniq;
--   alter table public.profiles drop column if exists show_in_ranking, drop column if exists birth_year, drop column if exists gender,
--     drop column if exists ranking_province, drop column if exists ranking_key;
--   commit;
--   (stat_daily 의 'visit_region' 줄은 남는다 — 지우려면: delete from public.stat_daily where event = 'visit_region';)
