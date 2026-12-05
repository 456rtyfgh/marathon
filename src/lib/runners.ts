/**
 * '러너' 메뉴(지역 · 완주 지도 · 랭킹)의 DB 호출과 계산. 표·함수는 supabase/migrations/0029_ranking.sql (아직 미적용일 수 있다).
 *  - 공개 화면은 security definer 읽기 함수(public_*)만 부른다 — 본인이 켠(show_in_ranking) 회원의 공개 칸만 돌려준다.
 *  - 내 설정·내 기록 인증 링크는 로그인 세션으로(본인 행만).
 *  - 0029 전 DB(함수·칸 없음)나 Supabase 미연결이면 MemberNotReady 를 던진다 → 화면은 '곧 열립니다'.
 *  - 개발 서버에서 주소에 ?rmock 이 있으면 서버 대신 가짜 데이터(src/dev/runnersMock.ts)를 쓴다. 그 파일은 import.meta.env.DEV
 *    안에서만 동적으로 불러와 배포 빌드에는 들어가지 않는다 (빌드 뒤 dist 에 '러너1' 이 없어야 한다).
 */
import type { PostgrestError } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { MemberNotReady, distanceKm, listRecords } from './member';
import { provinceOf } from './places';
import { RunnersCache } from './runnersCache';
import type { Race } from './types';
import type { Lang } from '../i18n/lang';
import type { FinishedRun } from './badges';
import type { Gender, MyRankingProfile, RankDistanceOrAll, RankRow, RegionShare, RunnerMapRow, RunnerRow } from './rankingTypes';

/* ── 주소 · 열기 ─────────────────────────────────────────── */

export const RUNNERS_PATH = '/runners';
const RE = /^(?:\/en)?\/runners\/?$/;
export const isRunnersPath = (path: string): boolean => RE.test(path);

export type RunnersTab = 'region' | 'map' | 'rank' | 'settings';
export const RUNNERS_TABS: readonly RunnersTab[] = ['region', 'map', 'rank', 'settings'];
export function tabFromSearch(search: string): RunnersTab {
  const v = new URLSearchParams(search).get('tab');
  return (RUNNERS_TABS as readonly string[]).includes(v ?? '') ? (v as RunnersTab) : 'region';
}

/** 앱 어디서든 러너 창을 연다 (App 이 듣는다 — 내 정보의 '내 완주 지도'·'공개 설정' 바로가기) */
export const RUNNERS_OPEN_EVENT = 'marathon:open-runners';
export function openRunners(tab: RunnersTab): void {
  window.dispatchEvent(new CustomEvent<RunnersTab>(RUNNERS_OPEN_EVENT, { detail: tab }));
}

/* ── 개발 미리보기 ───────────────────────────────────────── */

/** 개발 서버 + 주소에 ?rmock(값 아무거나) */
export const runnersMockOn = (): boolean => import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('rmock');
// 빌드에서는 DEV 가 false 로 바뀌어 import 자체가 빠진다 (흉내 파일 조각이 dist 에 생기지 않게)
const mock = (): Promise<typeof import('../dev/runnersMock')> =>
  import.meta.env.DEV ? import('../dev/runnersMock') : Promise.reject(new Error('runners mock is dev only'));

/* ── DB ─────────────────────────────────────────────────── */

// PGRST202: 함수 없음, PGRST205: 표 없음, 42P01: 표 없음, 42883: 함수 없음, 42703: 칸 없음
const MISSING = new Set(['PGRST202', 'PGRST205', '42P01', '42883', '42703', 'PGRST204']);
function sb() {
  if (!supabase) throw new MemberNotReady('no supabase');
  return supabase;
}
function check(error: PostgrestError | null): void {
  if (!error) return;
  if (MISSING.has(error.code) || /could not find the (function|table)|does not exist/i.test(error.message)) throw new MemberNotReady(error.message);
  throw new Error(error.message);
}
async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T[]> {
  const { data, error } = await sb().rpc(name, args);
  check(error);
  return (data ?? []) as T[];
}
const num = (v: unknown): number => Number(v ?? 0);
const numOrNull = (v: unknown): number | null => (v == null ? null : Number(v));

export interface RankQuery {
  distance: RankDistanceOrAll;
  gender: Gender | null;
  decade: number | null;
  verifiedOnly: boolean;
}

/* ── 캐시 (lib/runnersCache.ts) ───────────────────────────────
 * 공개 데이터(rank: runners: map: region:)는 5분간 재사용. 내 기록(me:<사용자 id>:…)은 화면이 peek 으로 바로 그리고
 * get/list 는 언제나 뒤에서 다시 불러 온다(force). 흉내(?rmock) 갈래는 별도 캐시라 진짜 값과 섞이지 않는다. */
const realCache = new RunnersCache();
const mockCache = new RunnersCache();
const cache = (): RunnersCache => (runnersMockOn() ? mockCache : realCache);
const invalidateAll = (prefix: string): void => {
  realCache.invalidate(prefix);
  mockCache.invalidate(prefix);
};

/** 개발 전용: 주소에 ?rmock&rdelay=<ms> 면 흉내 호출 앞에 그만큼 기다린다 (서버 지연 흉내). 배포 빌드에는 남지 않는다 */
async function devDelay(): Promise<void> {
  if (import.meta.env.DEV && runnersMockOn()) {
    const ms = Number(new URLSearchParams(location.search).get('rdelay'));
    if (ms > 0) await new Promise((r) => setTimeout(r, Math.min(ms, 10_000)));
  }
}

/** 지금 로그인한 사용자 (undefined: 아직 모름 → 내 기록은 캐시를 거치지 않는다, null: 로그아웃) */
let curUser: string | null | undefined;
/** 로그인 상태가 바뀌면 내 기록 캐시만 비운다 (공개 캐시는 그대로). 렌더 중에 불러도 되는 단순 대입 */
export function setRunnersUser(userId: string | null): void {
  const prev = curUser;
  curUser = userId;
  if (prev !== undefined && prev !== userId) invalidateAll('me:');
}
const meKey = (what: 'profile' | 'records' | 'finished'): string | null => (curUser ? `me:${curUser}:${what}` : null);
function meGet<T>(what: 'profile' | 'records' | 'finished', loader: () => Promise<T>): Promise<T> {
  const k = meKey(what);
  return k ? cache().get(k, loader, { force: true }) : loader();
}
function mePeek<T>(what: 'profile' | 'records' | 'finished'): T | undefined {
  const k = meKey(what);
  return k ? cache().peek<T>(k) : undefined;
}

const rankKey = (q: RankQuery, limit: number): string => `rank:${q.distance}|${q.gender ?? ''}|${q.decade ?? ''}|${q.verifiedOnly ? 1 : 0}|${limit}`;
const runnersKey = (sort: RunnerSort, limit: number): string => `runners:${sort}|${limit}`;
const mapKey = (id: string): string => `map:${id}`;
const regionKey = (days: 7 | 30): string => `region:${days}`;

export const peekPublicRanking = (q: RankQuery, limit = 50): RankRow[] | undefined => cache().peek<RankRow[]>(rankKey(q, limit));
export const peekPublicRunners = (sort: RunnerSort, limit = 50): RunnerRow[] | undefined => cache().peek<RunnerRow[]>(runnersKey(sort, limit));
export const peekRunnerMap = (runnerId: string): RunnerMapRow[] | undefined => cache().peek<RunnerMapRow[]>(mapKey(runnerId));
export const peekPublicRegionShare = (days: 7 | 30): RegionShare[] | undefined => cache().peek<RegionShare[]>(regionKey(days));
export const peekMyRankingProfile = (): MyRankingProfile | undefined => mePeek<MyRankingProfile>('profile');
export const peekMyResultRecords = (): MyResultRecord[] | undefined => mePeek<MyResultRecord[]>('records');
export const peekMyFinished = (): FinishedRun[] | undefined => mePeek<FinishedRun[]>('finished');

/* ── 공개 읽기 ───────────────────────────────────────────── */

async function loadRanking(q: RankQuery, limit: number): Promise<RankRow[]> {
  if (runnersMockOn()) {
    await devDelay();
    return (await mock()).mockPublicRanking(q, limit);
  }
  const rows = await rpc<RankRow>('public_ranking', {
    p_distance: q.distance,
    p_gender: q.gender,
    p_decade: q.decade,
    p_verified_only: q.verifiedOnly,
    p_limit: limit,
  });
  return rows.map((r) => ({ ...r, rank: num(r.rank), decade: num(r.decade), finish_sec: num(r.finish_sec), age_graded: numOrNull(r.age_graded), year: num(r.year) }));
}
export const fetchPublicRanking = (q: RankQuery, limit = 50): Promise<RankRow[]> => cache().get(rankKey(q, limit), () => loadRanking(q, limit));

/** 랭킹 탭이 열린 뒤 자주 누를 조건(종목 4 × 인증/전체 2, 성별·나이대 없음)을 뒤에서 미리 불러 둔다. 지금 조건은 건너뜀 · 한 페이지 로드에 최대 8번 */
export function prefetchRankingDefaults(current: RankQuery): void {
  if (typeof navigator !== 'undefined' && (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const c = cache();
  for (const verifiedOnly of [current.verifiedOnly, !current.verifiedOnly]) {
    for (const distance of ['full', 'half', '10k', 'all'] as const) {
      const q: RankQuery = { distance, gender: null, decade: null, verifiedOnly };
      if (rankKey(q, 50) === rankKey(current, 50)) continue;
      c.prefetch(rankKey(q, 50), () => loadRanking(q, 50));
    }
  }
}

export type RunnerSort = 'count' | 'countries';
async function loadRunners(sort: RunnerSort, limit: number): Promise<RunnerRow[]> {
  if (runnersMockOn()) {
    await devDelay();
    return (await mock()).mockPublicRunners(sort, limit);
  }
  const rows = await rpc<RunnerRow>('public_runners', { p_sort: sort, p_limit: limit });
  return rows.map((r) => ({
    ...r,
    rank: num(r.rank),
    finish_count: num(r.finish_count),
    total_km: num(r.total_km),
    country_count: num(r.country_count),
    province_count: num(r.province_count),
  }));
}
export const fetchPublicRunners = (sort: RunnerSort, limit = 50): Promise<RunnerRow[]> => cache().get(runnersKey(sort, limit), () => loadRunners(sort, limit));

export const fetchRunnerMap = (runnerId: string): Promise<RunnerMapRow[]> =>
  cache().get(mapKey(runnerId), async () => {
    if (runnersMockOn()) {
      await devDelay();
      return (await mock()).mockRunnerMap(runnerId);
    }
    const rows = await rpc<RunnerMapRow>('public_runner_map', { p_runner_id: runnerId });
    return rows.map((r) => ({ ...r, distance_km: numOrNull(r.distance_km), participation_count: Math.max(1, num(r.participation_count)), last_year: numOrNull(r.last_year) }));
  });

export const fetchPublicRegionShare = (days: 7 | 30): Promise<RegionShare[]> =>
  cache().get(regionKey(days), async () => {
    if (runnersMockOn()) {
      await devDelay();
      return (await mock()).mockRegionShare(days);
    }
    const rows = await rpc<RegionShare>('public_region_share', { p_days: days });
    return rows.map((r) => ({ ...r, pct: num(r.pct), prev_pct: numOrNull(r.prev_pct) }));
  });

/* ── 내 설정·내 기록 (본인 행만) ─────────────────────────── */

const EMPTY_PROFILE: MyRankingProfile = { show_in_ranking: false, birth_year: null, gender: null, province: null };

export const getMyRankingProfile = (): Promise<MyRankingProfile> =>
  meGet('profile', async () => {
    if (runnersMockOn()) {
      await devDelay();
      return (await mock()).mockMyProfile();
    }
    const rows = await rpc<MyRankingProfile>('my_ranking_profile', {});
    const r = rows[0];
    if (!r) return EMPTY_PROFILE;
    return { show_in_ranking: !!r.show_in_ranking, birth_year: numOrNull(r.birth_year), gender: r.gender ?? null, province: r.province ?? null };
  });

export async function saveMyRankingProfile(p: MyRankingProfile): Promise<MyRankingProfile> {
  if (runnersMockOn()) await (await mock()).mockSaveMyProfile(p);
  else await rpc('set_ranking_profile', { p_show: p.show_in_ranking, p_birth_year: p.birth_year, p_gender: p.gender, p_province: p.province });
  // 다시 읽기 전에 비운다 — 뒤에 비우면 옛 값이 돌아온다. 공개 여부가 바뀌면 순위·러너 목록도 달라진다
  for (const prefix of ['me:', 'rank:', 'runners:', 'map:']) invalidateAll(prefix);
  return getMyRankingProfile();
}

/** 내 완주 기록 + 인증 상태 (본인 행만) */
export interface MyResultRecord extends FinishedRun {
  finish_sec: number | null;
  last_year: number | null;
  result_url: string | null;
  verified: boolean;
  /** 관리자가 반려하며 남긴 메모 */
  verify_note: string | null;
}

export const listMyResultRecords = (): Promise<MyResultRecord[]> =>
  meGet('records', async () => {
    if (runnersMockOn()) {
      await devDelay();
      return (await mock()).mockMyRecords();
    }
    const { data, error } = await sb()
      .from('user_races')
      .select('race_id, distance, distance_km, finish_sec, participation_count, last_year, result_url, verified_at, verify_note')
      .eq('status', 'finished')
      .order('created_at')
      .order('race_id');
    check(error);
    return ((data ?? []) as (Omit<MyResultRecord, 'verified'> & { verified_at: string | null })[]).map(({ verified_at, ...r }) => ({
      ...r,
      distance_km: numOrNull(r.distance_km),
      finish_sec: numOrNull(r.finish_sec),
      participation_count: Math.max(1, num(r.participation_count)),
      last_year: numOrNull(r.last_year),
      verified: verified_at != null,
    }));
  });

/** 0029 전 DB 에서도 '내 완주 지도'는 보이게: 인증 칸 없이 기존 내 기록만 */
export const listMyFinished = (): Promise<FinishedRun[]> =>
  meGet('finished', async () => {
    if (runnersMockOn()) {
      await devDelay();
      return (await mock()).mockMyRecords();
    }
    // 개발 서버 로그인 흉내(?amock)만 켠 경우: 내 기록은 회원 흉내 DB(memberMock)에 있다
    if (import.meta.env.DEV && new URLSearchParams(location.search).has('amock')) return (await listRecords()).filter((r) => r.status === 'finished');
    try {
      return await listMyResultRecords();
    } catch (e) {
      if (!(e instanceof MemberNotReady)) throw e;
      return (await listRecords()).filter((r) => r.status === 'finished');
    }
  });

/** 공식 기록 조회 링크 붙이기·지우기(빈 값). 바꾸면 인증이 풀린다 (0029 의 set_record_result_url) */
export async function setResultUrl(raceId: string, url: string): Promise<void> {
  if (runnersMockOn()) await (await mock()).mockSetResultUrl(raceId, url);
  else await rpc('set_record_result_url', { p_race_id: raceId, p_url: url.trim() || null });
  // 인증이 풀리므로 내 기록·순위 캐시를 비운다
  for (const prefix of ['me:', 'rank:', 'runners:', 'map:']) invalidateAll(prefix);
}

/** 링크 모양 검사 (DB 와 같은 규칙: https 만, 300자 이하). 빈 값은 '지우기'라 통과 */
export function validResultUrl(url: string): boolean {
  const s = url.trim();
  if (!s) return true;
  // DB(0029 user_races_result_url_https)가 막는 글자: 공백·< > " ' ` \
  if (s.length > 300 || /[\s<>"'`\\]/.test(s)) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !!u.hostname && u.hostname.includes('.');
  } catch {
    return false;
  }
}

/* ── 완주 지도 계산 ─────────────────────────────────────── */

export type StatRace = Pick<Race, 'id' | 'city_ko' | 'country_code'>;

/** 지도 핀 하나: 시·도(국내 지도) 또는 나라(세계 지도) 중심에 그 곳 완주 횟수 */
export interface RunPin {
  scope: 'kr' | 'world';
  /** kr: 시·도 id (PROVINCES) · world: 소문자 나라 코드 (world.json id) */
  id: string;
  /** 그 곳 완주 횟수 (participation_count 합) */
  count: number;
  raceIds: string[];
}

export interface RunStats {
  /** 완주 횟수 (participation_count 합) */
  finishes: number;
  /** 완주한 대회 수 */
  races: number;
  /** 총 거리 km (대회별 거리 × 참가 횟수, 거리를 모르는 종목은 0) */
  totalKm: number;
  provinces: number;
  /** 나라 수 (한국 포함) */
  countries: number;
  pins: RunPin[];
}

const runKm = (r: FinishedRun): number => {
  if (r.distance_km != null && Number.isFinite(Number(r.distance_km))) return Number(r.distance_km);
  return r.distance ? (distanceKm(r.distance) ?? 0) : 0;
};

/** 완주 기록 → 완주 수·총 거리·시·도 수·나라 수·핀. 대회 목록에 없는 id 는 거리·횟수만 세고 지도에서는 뺀다 */
export function myRunStats(records: readonly FinishedRun[], races: readonly StatRace[]): RunStats {
  const byId = new Map(races.map((r) => [r.id, r]));
  const pins = new Map<string, RunPin>();
  const add = (scope: 'kr' | 'world', id: string, n: number, raceId: string) => {
    const k = `${scope}:${id}`;
    const p = pins.get(k) ?? { scope, id, count: 0, raceIds: [] };
    p.count += n;
    if (!p.raceIds.includes(raceId)) p.raceIds.push(raceId);
    pins.set(k, p);
  };
  let finishes = 0;
  let km = 0;
  const seen = new Set<string>();
  for (const r of records) {
    if (seen.has(r.race_id)) continue;
    seen.add(r.race_id);
    const n = Math.max(1, Math.round(Number(r.participation_count) || 1));
    finishes += n;
    km += runKm(r) * n;
    const race = byId.get(r.race_id);
    if (!race?.country_code) continue;
    const cc = race.country_code.toLowerCase();
    add('world', cc, n, r.race_id);
    if (cc === 'kr') {
      const p = provinceOf(race);
      if (p) add('kr', p, n, r.race_id);
    }
  }
  const list = [...pins.values()].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
  return {
    finishes,
    races: seen.size,
    totalKm: Math.round(km * 10) / 10,
    provinces: list.filter((p) => p.scope === 'kr').length,
    countries: list.filter((p) => p.scope === 'world').length,
    pins: list,
  };
}

/* ── 지역 이름 ───────────────────────────────────────────── */

/** ISO 3166-2:KR 두 자리 → 시·도 id (places.ts PROVINCES) — worker/region.ts 가 세는 키 'KR-11' 과 같은 번호 */
export const ISO_PROVINCE: Record<string, string> = {
  '11': 'seoul', '26': 'busan', '27': 'daegu', '28': 'incheon', '29': 'gwangju', '30': 'daejeon', '31': 'ulsan', '36': 'sejong',
  '41': 'gyeonggi', '42': 'gangwon', '43': 'north-chungcheong', '44': 'south-chungcheong', '45': 'north-jeolla', '46': 'south-jeolla',
  '47': 'north-gyeongsang', '48': 'south-gyeongsang', '50': 'jeju',
};
/** 'KR-11' → 'seoul', 그 밖 null */
export const provinceOfRegionKey = (key: string): string | null => {
  const m = /^KR-(\d{2})$/.exec(key);
  return m ? (ISO_PROVINCE[m[1]] ?? null) : null;
};

const displayNames = new Map<Lang, Intl.DisplayNames | null>();
/** 'JP' → '일본' | 'Japan' */
export function countryLabel(code: string, lang: Lang): string {
  let d = displayNames.get(lang);
  if (d === undefined) {
    try {
      d = new Intl.DisplayNames([lang === 'en' ? 'en' : 'ko'], { type: 'region' });
    } catch {
      d = null;
    }
    displayNames.set(lang, d);
  }
  const c = code.toUpperCase();
  try {
    return d?.of(c) ?? c;
  } catch {
    return c;
  }
}
