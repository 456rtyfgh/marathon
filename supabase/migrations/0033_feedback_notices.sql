-- 0033: (1) 관리 '회원' 탭 회원 수가 500에서 멈춘 문제 — 목록은 최근 500명만 돌려주므로 수는 따로 센다
--       (2) 사용자 제보 모으기 — 감시(watch)·재확인이 커뮤니티 글·댓글·후기·제보를 같이 읽는다 (automation 'weekly' 키)
--       (3) 회원 한 사람에게 보내는 안내(user_notices) — 다음에 사이트에 들어오면 한 번 뜬다

-- ── (1) 회원 수 ─────────────────────────────────────────────────────────────────────────────
create or replace function public.admin_member_counts()
returns jsonb language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception '관리자만 볼 수 있습니다.'; end if;
  return jsonb_build_object(
    'total', (select count(*) from auth.users),
    'unconfirmed', (select count(*) from auth.users where email_confirmed_at is null),
    'new7d', (select count(*) from auth.users where created_at > now() - interval '7 days')
  );
end $$;
revoke execute on function public.admin_member_counts() from public, anon;
grant execute on function public.admin_member_counts() to authenticated;

-- ── (2) 사용자 제보 모으기 ─────────────────────────────────────────────────────────────────────
-- p_since 이후의 커뮤니티 글·댓글(대회 게시판), 대회 후기, 대회 추가 요청·마감 제보를 대회별로 돌려준다.
-- 개인정보(이메일·user_id)는 넣지 않는다. 닉네임과 글만.
create or replace function public.automation_user_feedback(p_key text, p_since timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  if not public.automation_ok('weekly', p_key) then
    raise exception using message = 'automation key rejected', errcode = '28000';
  end if;
  select jsonb_build_object(
    'since', p_since,
    'posts', coalesce((select jsonb_agg(jsonb_build_object('race_id', p.race_id, 'kind', 'post', 'category', p.category,
               'title', p.title, 'body', left(p.body, 1500), 'nickname', p.nickname, 'at', p.created_at) order by p.created_at)
             from public.posts p where p.created_at >= p_since and p.status = 'visible'), '[]'::jsonb),
    'comments', coalesce((select jsonb_agg(jsonb_build_object('race_id', p.race_id, 'kind', 'comment', 'post_title', p.title,
               'body', left(c.body, 1000), 'nickname', c.nickname, 'at', c.created_at) order by c.created_at)
             from public.comments c join public.posts p on p.id = c.post_id
             where c.created_at >= p_since and c.status = 'visible'), '[]'::jsonb),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('race_id', r.race_id, 'kind', 'review', 'rating', r.rating,
               'body', left(r.body, 1000), 'nickname', r.nickname, 'at', greatest(r.created_at, r.updated_at)) order by r.created_at)
             from public.reviews r where greatest(r.created_at, r.updated_at) >= p_since), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('kind', 'request', 'race_name', q.race_name, 'country', q.country,
               'url', q.url, 'note', left(q.note, 1000), 'nickname', q.nickname, 'status', q.status, 'at', q.created_at) order by q.created_at)
             from public.race_requests q where q.created_at >= p_since), '[]'::jsonb)
  ) into res;
  return res;
end $$;
revoke execute on function public.automation_user_feedback(text, timestamptz) from public, anon, authenticated;
grant execute on function public.automation_user_feedback(text, timestamptz) to anon;  -- 키 검사로 막힌다 (upsert 와 같은 호출 경로)

-- ── (3) 회원 한 사람에게 보내는 안내 ────────────────────────────────────────────────────────────
create table if not exists public.user_notices (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  body text not null check (char_length(body) between 1 and 2000),
  link text check (link is null or link ~ '^(/|https?://)'),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists user_notices_user_unread on public.user_notices (user_id) where read_at is null;
alter table public.user_notices enable row level security;
revoke all on public.user_notices from public, anon, authenticated;

-- 내 안 읽은 안내
create or replace function public.my_notices()
returns setof public.user_notices language sql stable security definer set search_path = public as $$
  select * from public.user_notices where user_id = auth.uid() and read_at is null order by created_at limit 10;
$$;
revoke execute on function public.my_notices() from public, anon;
grant execute on function public.my_notices() to authenticated;

-- 읽음 표시 (내 것만)
create or replace function public.read_notice(p_id bigint)
returns void language sql security definer set search_path = public as $$
  update public.user_notices set read_at = now() where id = p_id and user_id = auth.uid() and read_at is null;
$$;
revoke execute on function public.read_notice(bigint) from public, anon;
grant execute on function public.read_notice(bigint) to authenticated;

-- 관리자: 안내 보내기 (닉네임 또는 user_id)
create or replace function public.admin_send_notice(p_user uuid, p_title text, p_body text, p_link text default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare nid bigint;
begin
  if not public.is_admin() then raise exception '관리자만 보낼 수 있습니다.'; end if;
  insert into public.user_notices (user_id, title, body, link) values (p_user, p_title, p_body, p_link) returning id into nid;
  return nid;
end $$;
revoke execute on function public.admin_send_notice(uuid, text, text, text) from public, anon;
grant execute on function public.admin_send_notice(uuid, text, text, text) to authenticated;

-- 되돌리기:
-- drop function if exists public.admin_member_counts(), public.automation_user_feedback(text, timestamptz),
--   public.my_notices(), public.read_notice(bigint), public.admin_send_notice(uuid, text, text, text);
-- drop table if exists public.user_notices;
