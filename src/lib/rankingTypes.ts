/**
 * '러너' 화면(랭킹·완주 지도·지역)과 0029_ranking.sql 의 rpc 가 주고받는 모양. 칸 이름은 rpc 반환 칸과 1:1 이라 바꾸지 말 것
 * (바꾸면 0029 의 returns table 과 PLAN.md 2-1 도 같이).
 */

/** 순위 종목. 'all' 은 종목 무관 나이·성별 보정 점수 종합 */
export type RankDistance = 'full' | 'half' | '10k';
export type RankDistanceOrAll = RankDistance | 'all';
export type Gender = 'M' | 'F';

/** public_ranking 한 줄 (러너당 1행). 공개 칸만: 생년·이메일·사용자 id·인증 링크는 없다 */
export interface RankRow {
  rank: number;
  /** profiles.ranking_key — 로그인 id 와 다른 공개용 키 */
  runner_id: string;
  nickname: string;
  /** 거주 시·도 id (places.ts PROVINCES.id) — 안 적었으면 null */
  province: string | null;
  /** 지금 나이대 (40 = 40대) */
  decade: number;
  gender: Gender | null;
  finish_sec: number;
  /** 나이·성별 보정 점수(%). 성별을 안 적었으면 null */
  age_graded: number | null;
  /** 관리자가 공식 기록 링크를 확인했나 */
  verified: boolean;
  race_id: string;
  /** 이 기록의 종목 (종합 순위에서 어느 종목 기록인지 보이려고) */
  distance: RankDistance;
  /** 기록 연도 (last_year → 대회 날짜 해 → 올해 순) */
  year: number;
}

/** public_runners 한 줄 ('많이 뛴 러너') */
export interface RunnerRow {
  rank: number;
  runner_id: string;
  nickname: string;
  province: string | null;
  /** 완주 횟수 = 완주 대회별 참가 횟수의 합 */
  finish_count: number;
  total_km: number;
  country_count: number;
  province_count: number;
}

/** public_runner_map 한 줄 — 그 러너가 완주한 대회 (좌표는 화면이 대회 목록에서 붙인다). 기록(초)은 없다 */
export interface RunnerMapRow {
  race_id: string;
  distance: string | null;
  distance_km: number | null;
  participation_count: number;
  last_year: number | null;
  verified: boolean;
}

/** 내 공개 설정 (my_ranking_profile) */
export interface MyRankingProfile {
  show_in_ranking: boolean;
  birth_year: number | null;
  gender: Gender | null;
  /** 거주 시·도 id */
  province: string | null;
}

/** public_region_share 한 줄 — 건수는 없고 비율(%)만 */
export interface RegionShare {
  scope: 'kr' | 'world';
  /** scope 'kr' 이면 'KR-11' 같은 시·도 키, 'world' 면 두 글자 나라 코드('JP') */
  region: string;
  pct: number;
  /** 직전 같은 기간의 비율. 표본이 모자라면 null */
  prev_pct: number | null;
}

/** admin_region_stats 한 줄 (관리자만: 실제 건수) */
export interface AdminRegionRow {
  region: string;
  n_cur: number;
  n_prev: number;
}
