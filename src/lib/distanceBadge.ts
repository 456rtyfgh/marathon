/**
 * 대회 목록 줄의 '종목 뱃지' (풀·하프·10K·5K·울트라). 분류는 첫 화면 거리 필터와 같은
 * distanceFilter.ts 의 distanceBucket 을 그대로 쓴다 — 필터에 걸리는 대회는 뱃지도 나온다.
 * node 테스트(scripts/distance-badge-test.mjs)에서도 import 되게 런타임 import 는 distanceFilter 뿐.
 */
import { distanceBucket, type DistanceBucket } from './distanceFilter.ts';
import type { Race } from './types.ts';

/** 표시 순서: 울트라 맨 앞, 그다음 풀 → 하프 → 10K → 5K */
export const BADGE_ORDER: readonly DistanceBucket[] = ['ultra', 'full', 'half', '10k', '5k'];

/** race.distances 를 뱃지 종류로. 중복 없이 BADGE_ORDER 순. 5개에 안 드는 거리(3km·15K 등)는 빠진다. 없으면 [] */
export function distanceBadges(r: Pick<Race, 'distances'>): DistanceBucket[] {
  const found = new Set<DistanceBucket>();
  for (const d of r.distances ?? []) {
    if (typeof d !== 'string') continue;
    const b = distanceBucket(d);
    if (b) found.add(b);
  }
  return BADGE_ORDER.filter((b) => found.has(b));
}

/** 앞 max 개(기본 3)만 보이고 나머지 개수는 more — more > 0 이면 '+n' */
export function limitBadges(kinds: DistanceBucket[], max = 3): { shown: DistanceBucket[]; more: number } {
  const n = Math.max(0, Math.floor(max));
  return { shown: kinds.slice(0, n), more: Math.max(0, kinds.length - n) };
}
