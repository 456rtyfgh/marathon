/**
 * 완주 배지 (러너 > 완주 지도). 순수 함수 — 화면(RunnersMap)·흉내 데이터(dev/runnersMock)·테스트(scripts/badges-test.mjs)가 같이 쓴다.
 *  - 국내 17개 시·도: 그 시·도에서 열린 대회를 하나라도 완주하면 그 시·도 배지. 17개 모두면 '17개 시·도 완주'.
 *  - 세계 6대 메이저(도쿄·보스턴·런던·베를린·시카고·뉴욕): 대회마다 배지, 6개 모두면 '6대 메이저 완주'.
 *  - 풀코스 10·50·100회: 풀코스 완주 횟수(대회마다 participation_count 를 더한다).
 */
import type { Race } from './types';
import { PROVINCES, provinceOf } from './places';

/** 완주 한 줄 (user_races 의 status='finished' 행에서 배지에 필요한 칸만) */
export interface FinishedRun {
  race_id: string;
  distance: string | null;
  distance_km: number | null;
  /** 이 대회를 완주한 횟수 (0019 전 DB 는 1) */
  participation_count: number;
}

export type BadgeRace = Pick<Race, 'id' | 'city_ko' | 'country_code'>;

export interface Badge {
  id: string;
  kind: 'province' | 'major' | 'full';
  earned: boolean;
  /** [지금, 목표] — 모아 가는 배지(17개 시·도·6대 메이저·풀코스 n회)만 */
  progress?: [number, number];
  label: { ko: string; en: string };
}

/**
 * 세계 6대 메이저 (Abbott World Marathon Majors) — 대회 id 는 public/data.json 에서 찾았다 (2026-11-30, 스냅샷 기준):
 *   tokyo   = '도쿄 마라톤' / 'Tokyo Marathon' (JP, 도쿄, 풀)
 *   boston  = '보스턴 마라톤' / 'Boston Marathon' (US, 보스턴, 풀)
 *   london  = '런던 마라톤' / 'TCS London Marathon' (GB, 런던, 풀)
 *   berlin  = '베를린 마라톤' / 'Generali Berlin Marathon' (DE, 베를린, 풀)
 *   chicago = '시카고 마라톤' / 'Bank of America Chicago Marathon' (US, 시카고, 풀)
 *   nyc     = '뉴욕 마라톤' / 'TCS New York City Marathon' (US, 뉴욕, 풀)
 * 이름이 비슷한 다른 대회(london-oh-marathon·berlin-half·tokyo-legacy-half·boston-half·seoul-boston-hero-marathon 등)는 메이저가 아니다.
 * scripts/badges-test.mjs 가 이 id 들이 data.json 에 있고 이름·나라가 맞는지 확인한다.
 */
export const MAJORS: { id: string; country: string; name: { ko: string; en: string } }[] = [
  { id: 'tokyo', country: 'JP', name: { ko: '도쿄', en: 'Tokyo' } },
  { id: 'boston', country: 'US', name: { ko: '보스턴', en: 'Boston' } },
  { id: 'london', country: 'GB', name: { ko: '런던', en: 'London' } },
  { id: 'berlin', country: 'DE', name: { ko: '베를린', en: 'Berlin' } },
  { id: 'chicago', country: 'US', name: { ko: '시카고', en: 'Chicago' } },
  { id: 'nyc', country: 'US', name: { ko: '뉴욕', en: 'New York' } },
];

export const FULL_MILESTONES = [10, 50, 100] as const;

const PROVINCE_EN: Record<string, string> = {
  seoul: 'Seoul', gyeonggi: 'Gyeonggi', incheon: 'Incheon', gangwon: 'Gangwon', 'north-chungcheong': 'Chungbuk',
  'south-chungcheong': 'Chungnam', daejeon: 'Daejeon', sejong: 'Sejong', 'north-jeolla': 'Jeonbuk', 'south-jeolla': 'Jeonnam',
  gwangju: 'Gwangju', 'north-gyeongsang': 'Gyeongbuk', 'south-gyeongsang': 'Gyeongnam', daegu: 'Daegu', ulsan: 'Ulsan',
  busan: 'Busan', jeju: 'Jeju',
};

/** 풀코스인가: distance_km 가 42.195±0.3 이거나(없으면) 종목 이름이 '풀'/'full'/'marathon' */
export function isFullRun(r: Pick<FinishedRun, 'distance' | 'distance_km'>): boolean {
  if (r.distance_km != null && Number.isFinite(r.distance_km)) return Math.abs(r.distance_km - 42.195) <= 0.3;
  const d = (r.distance ?? '').trim();
  return d === '풀' || /^(full|marathon)$/i.test(d);
}

const times = (r: FinishedRun) => Math.max(1, Math.round(Number(r.participation_count) || 1));

/** 풀코스 완주 횟수 (participation_count 합) */
export function fullCount(finished: FinishedRun[]): number {
  return finished.reduce((n, r) => n + (isFullRun(r) ? times(r) : 0), 0);
}

/** 완주한 국내 시·도 id (PROVINCES 순서) */
export function finishedProvinces(finished: FinishedRun[], races: BadgeRace[]): string[] {
  const byId = new Map(races.map((r) => [r.id, r]));
  const got = new Set<string>();
  for (const f of finished) {
    const r = byId.get(f.race_id);
    if (!r || r.country_code !== 'KR') continue;
    const p = provinceOf(r);
    if (p) got.add(p);
  }
  return PROVINCES.map((p) => p.id).filter((id) => got.has(id));
}

/**
 * 배지 전부 (받은 것·못 받은 것 모두, 화면이 순서대로 그린다):
 *   province: 'kr-all'(17개 시·도 모두, progress) + 'kr-<시·도 id>' 17개
 *   major:    'majors-all'(6개 모두, progress) + 'major-<id>' 6개
 *   full:     'full-10' · 'full-50' · 'full-100' (progress)
 */
export function computeBadges(finished: FinishedRun[], races: BadgeRace[]): Badge[] {
  const prov = new Set(finishedProvinces(finished, races));
  const done = new Set(finished.map((f) => f.race_id));
  const majorsDone = MAJORS.filter((m) => done.has(m.id)).length;
  const full = fullCount(finished);
  const out: Badge[] = [
    {
      id: 'kr-all',
      kind: 'province',
      earned: prov.size === PROVINCES.length,
      progress: [prov.size, PROVINCES.length],
      label: { ko: '17개 시·도 완주', en: 'All 17 provinces' },
    },
    ...PROVINCES.map(
      (p): Badge => ({ id: `kr-${p.id}`, kind: 'province', earned: prov.has(p.id), label: { ko: p.name, en: PROVINCE_EN[p.id] ?? p.id } }),
    ),
    {
      id: 'majors-all',
      kind: 'major',
      earned: majorsDone === MAJORS.length,
      progress: [majorsDone, MAJORS.length],
      label: { ko: '6대 메이저 완주', en: 'Six Star (all 6 majors)' },
    },
    ...MAJORS.map((m): Badge => ({ id: `major-${m.id}`, kind: 'major', earned: done.has(m.id), label: m.name })),
    ...FULL_MILESTONES.map(
      (n): Badge => ({
        id: `full-${n}`,
        kind: 'full',
        earned: full >= n,
        progress: [Math.min(full, n), n],
        label: { ko: `풀코스 ${n}회`, en: `${n} marathons` },
      }),
    ),
  ];
  return out;
}
