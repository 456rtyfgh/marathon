/**
 * 랭킹 규칙 (순수 함수) — supabase/migrations/0029_ranking.sql 의 public_ranking 과 같은 규칙이다.
 * 화면은 서버(rpc)가 이미 거른 결과를 쓰지만, 개발 미리보기(mock)와 '내 화면'의 미리 계산이 같은 규칙을 쓰려고 여기에 둔다.
 * 상수(SANITY·종목 범위·만 19세 규칙)를 바꾸면 0029 도 같이 바꿀 것 (scripts/ranking-sql-test.mjs 가 비교한다).
 */
import { ageAt, ageGraded, decadeOf } from './ageGraded';
import type { Gender, RankDistance, RankDistanceOrAll, RankRow } from './rankingTypes';

/** 순위에 넣을 수 있는 기록 범위(초). 이 밖은 '이상한 기록'으로 보고 순위에서 뺀다 */
export const SANITY: Record<RankDistance, { minSec: number; maxSec: number }> = {
  full: { minSec: 2 * 3600, maxSec: 10 * 3600 },
  half: { minSec: 58 * 60, maxSec: 5 * 3600 },
  '10k': { minSec: 26 * 60, maxSec: 2.5 * 3600 },
};

/** 종목을 가르는 거리 범위(km, 양끝 포함) */
export const DISTANCE_RANGE: Record<RankDistance, { min: number; max: number }> = {
  full: { min: 41.895, max: 42.495 }, // 42.195 ± 0.3
  half: { min: 20.8975, max: 21.2975 }, // 21.0975 ± 0.2
  '10k': { min: 9.85, max: 10.15 }, // 10 ± 0.15
};

/** 공개 순위는 올해(한국 시간) - 출생연도 ≥ 20 일 때만 (생일을 모르므로 만 19세 미만이 섞이지 않게 보수적으로) */
export const MIN_YEAR_DIFF = 20;

/** 거리(km)와 종목 이름으로 종목 분류. km 가 없을 때만 이름('풀'·'하프'·'10km'…)을 본다. 순위 대상이 아니면 null */
export function classifyDistance(km: number | null, label?: string | null): RankDistance | null {
  if (km != null) {
    for (const d of ['full', 'half', '10k'] as const) if (km >= DISTANCE_RANGE[d].min && km <= DISTANCE_RANGE[d].max) return d;
    return null;
  }
  const s = (label ?? '').trim();
  if (s === '풀' || /^(full|marathon)$/i.test(s)) return 'full';
  if (s === '하프' || /^half$/i.test(s)) return 'half';
  if (/^10\s*(km|k)$/i.test(s)) return '10k';
  return null;
}

/** 기록(초)이 순위에 넣을 수 있는 범위인가 */
export const sane = (d: RankDistance, sec: number): boolean => sec >= SANITY[d].minSec && sec <= SANITY[d].maxSec;

/** 한국 시간 기준 올해 */
export const kstYear = (now: Date = new Date()): number => new Date(now.getTime() + 9 * 3600e3).getUTCFullYear();

export interface EligibleInput {
  birthYear: number | null;
  showInRanking: boolean;
  /** ISO 시각 또는 null. 지금보다 뒤면 정지 중 */
  bannedUntil: string | null;
}
/** 공개 순위·공개 완주 지도에 넣어도 되는 사람인가 (켬 · 생년 있음 · 만 19세 이상 · 정지 아님) */
export function eligible(p: EligibleInput, now: Date = new Date()): boolean {
  if (!p.showInRanking || p.birthYear == null) return false;
  if (kstYear(now) - p.birthYear < MIN_YEAR_DIFF) return false;
  if (p.bannedUntil != null && new Date(p.bannedUntil).getTime() > now.getTime()) return false;
  return true;
}

/** rankEntries 에 넣는 기록 한 줄 (러너 + 완주 기록) */
export interface RankInput extends EligibleInput {
  runner_id: string;
  nickname: string;
  province: string | null;
  gender: Gender | null;
  race_id: string;
  distance_km: number | null;
  /** 종목 이름 (distance_km 가 없을 때만 씀) */
  distance_label?: string | null;
  finish_sec: number;
  /** 기록 연도 */
  year: number;
  verified: boolean;
}

export interface RankOpts {
  distance: RankDistanceOrAll;
  gender?: Gender | null;
  /** 지금 나이대 (40 = 40대) */
  decade?: number | null;
  verifiedOnly: boolean;
  limit?: number;
  now?: Date;
}

/**
 * 순위 계산 — public_ranking 과 같은 규칙.
 *  · 공개 조건(eligible)·종목 분류·이상 기록 제외를 먼저 적용, verifiedOnly 면 인증 기록만
 *  · 종목별: 기록(초) 짧은 순, 같으면 닉네임. 'all'(종합): 나이·성별 보정 점수 높은 순 — 성별을 안 적은 러너는 종합에서 빠진다
 *  · 러너당 1행(그 부문의 최고 기록). 같은 값은 같은 순위
 */
export function rankEntries(rows: readonly RankInput[], opts: RankOpts): RankRow[] {
  const now = opts.now ?? new Date();
  const thisYear = kstYear(now);
  type Cand = RankRow & { _key: number };
  const best = new Map<string, Cand>();
  for (const r of rows) {
    if (!eligible(r, now)) continue;
    const dist = classifyDistance(r.distance_km, r.distance_label);
    if (!dist || !sane(dist, r.finish_sec)) continue;
    if (opts.distance !== 'all' && dist !== opts.distance) continue;
    if (opts.verifiedOnly && !r.verified) continue;
    if (opts.gender && r.gender !== opts.gender) continue;
    const decade = decadeOf(thisYear - (r.birthYear as number));
    if (opts.decade != null && decade !== opts.decade) continue;
    const ag = r.gender ? ageGraded(dist, r.gender, ageAt(r.birthYear as number, r.year), r.finish_sec) : null;
    if (opts.distance === 'all' && ag == null) continue;
    // 종목별은 초가 짧을수록, 종합은 점수가 높을수록 좋다 → 작을수록 좋게 맞춘다
    const key = opts.distance === 'all' ? -(ag as number) : r.finish_sec;
    const cand: Cand = {
      rank: 0,
      runner_id: r.runner_id,
      nickname: r.nickname,
      province: r.province,
      decade,
      gender: r.gender,
      finish_sec: r.finish_sec,
      age_graded: ag,
      verified: r.verified,
      race_id: r.race_id,
      distance: dist,
      year: r.year,
      _key: key,
    };
    const prev = best.get(r.runner_id);
    if (!prev || key < prev._key || (key === prev._key && r.finish_sec < prev.finish_sec)) best.set(r.runner_id, cand);
  }
  const list = [...best.values()].sort((a, b) => a._key - b._key || a.finish_sec - b.finish_sec || a.nickname.localeCompare(b.nickname));
  const out: RankRow[] = [];
  list.forEach((c, i) => {
    const { _key, ...row } = c;
    row.rank = i > 0 && _key === list[i - 1]._key ? out[i - 1].rank : i + 1;
    out.push(row);
  });
  return opts.limit != null ? out.slice(0, opts.limit) : out;
}
