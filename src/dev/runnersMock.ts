/**
 * 개발 서버 전용 '러너' 가짜 데이터 (?rmock). lib/runners.ts 와 lib/adminRanking.ts 가 import.meta.env.DEV 안에서만 동적으로 불러온다
 * — 배포 빌드에 들어가지 않는다 (빌드 뒤 dist 에 '러너1' 이 없어야 한다).
 * 0029 를 DB 에 적용하기 전에 화면(지역 % · 많이 뛴 러너 · 랭킹 · 공개 설정 · 관리자 인증/지역 숫자)을 보려고 둔다.
 * 닉네임은 일부러 티 나게 '러너1'…'러너40'. 값은 번호로 정해지는 고정 값이라 새로 고쳐도 같다.
 * 공개 규칙(켬·생년·만 19세·정지·이상 기록)은 lib/ranking.ts 의 rankEntries/eligible 로 서버와 같게 거른다.
 */
import { eligible, kstYear, rankEntries, type RankInput } from '../lib/ranking';
import { myRunStats, type MyResultRecord, type RankQuery, type RunnerSort } from '../lib/runners';
import type { Gender, MyRankingProfile, RankRow, RegionShare, RunnerMapRow, RunnerRow } from '../lib/rankingTypes';
import type { AdminPendingRecord } from '../lib/adminRanking';

const wait = () => new Promise((r) => setTimeout(r, 150));

/** 흉내에 쓰는 실제 대회 id (public/data.json 에 있는 것) — 지도 핀 위치용 시·도/나라 */
const RACES: { id: string; city_ko: string; country_code: string; km: number; label: string }[] = [
  { id: 'fire-safety-seoul', city_ko: '서울', country_code: 'KR', km: 42.195, label: '풀' },
  { id: 'seoul-sunshine-run', city_ko: '서울', country_code: 'KR', km: 21.0975, label: '하프' },
  { id: 'seoul-orange-run', city_ko: '서울', country_code: 'KR', km: 10, label: '10km' },
  { id: 'gimpo-hangang', city_ko: '경기 김포', country_code: 'KR', km: 42.195, label: '풀' },
  { id: 'incheon-marathon', city_ko: '인천', country_code: 'KR', km: 42.195, label: '풀' },
  { id: 'cheorwon-dmz', city_ko: '강원 철원', country_code: 'KR', km: 42.195, label: '풀' },
  { id: 'cheongju-musimcheon', city_ko: '충북 청주', country_code: 'KR', km: 42.195, label: '풀' },
  { id: 'asan-yisunsin', city_ko: '충남 아산', country_code: 'KR', km: 42.195, label: '풀' },
  { id: 'daejeon-kma-korea-masters', city_ko: '대전', country_code: 'KR', km: 21.0975, label: '하프' },
  { id: 'sejong-peach-blossom', city_ko: '세종', country_code: 'KR', km: 10, label: '10km' },
  { id: 'jeongeup-donghak', city_ko: '전북 정읍', country_code: 'KR', km: 42.195, label: '풀' },
  { id: 'yeosu-marine', city_ko: '전남 여수', country_code: 'KR', km: 42.195, label: '풀' },
  { id: 'gwangju-youth-marathon', city_ko: '광주', country_code: 'KR', km: 10, label: '10km' },
  { id: 'gyeongju-kolon-relay', city_ko: '경북 경주', country_code: 'KR', km: 42.195, label: '풀' },
  { id: 'jinju-marathon', city_ko: '경남 진주', country_code: 'KR', km: 42.195, label: '풀' },
  { id: 'daegu', city_ko: '대구', country_code: 'KR', km: 42.195, label: '풀' },
  { id: 'ulsan-taehwagang', city_ko: '울산', country_code: 'KR', km: 42.195, label: '풀' },
  { id: 'busan-bridge', city_ko: '부산', country_code: 'KR', km: 21.0975, label: '하프' },
  { id: 'jeju', city_ko: '제주', country_code: 'KR', km: 42.195, label: '풀' },
  { id: 'tokyo', city_ko: '도쿄', country_code: 'JP', km: 42.195, label: '풀' },
  { id: 'boston', city_ko: '보스턴', country_code: 'US', km: 42.195, label: '풀' },
  { id: 'london', city_ko: '런던', country_code: 'GB', km: 42.195, label: '풀' },
  { id: 'berlin', city_ko: '베를린', country_code: 'DE', km: 42.195, label: '풀' },
  { id: 'chicago', city_ko: '시카고', country_code: 'US', km: 42.195, label: '풀' },
  { id: 'nyc', city_ko: '뉴욕', country_code: 'US', km: 42.195, label: '풀' },
  { id: 'yokohama-seaside-marathon', city_ko: '요코하마', country_code: 'JP', km: 42.195, label: '풀' },
  { id: 'la-rochelle', city_ko: '라로셸', country_code: 'FR', km: 42.195, label: '풀' },
  { id: 'vnexpress-can-gio', city_ko: '호찌민', country_code: 'VN', km: 42.195, label: '풀' },
  { id: 'amazing-thailand-marathon-bangkok', city_ko: '방콕', country_code: 'TH', km: 42.195, label: '풀' },
  { id: 'minxiong-damao-marathon', city_ko: '자이', country_code: 'TW', km: 42.195, label: '풀' },
];
const RACE = new Map(RACES.map((r) => [r.id, r]));

const PROVINCE_IDS = ['seoul', 'gyeonggi', 'incheon', 'busan', 'daegu', 'gwangju', 'daejeon', 'ulsan', 'jeju', 'gangwon', 'north-chungcheong', 'south-gyeongsang'];

/** 0~1 고정 난수 (번호·자리로 정해진다) */
const rnd = (i: number, k: number) => {
  const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

interface MockRunner {
  key: string;
  nickname: string;
  province: string | null;
  gender: Gender | null;
  birthYear: number | null;
  show: boolean;
  bannedUntil: string | null;
  runs: { race_id: string; finish_sec: number; pc: number; year: number; verified: boolean }[];
}

/** 기준 기록(초) — 종목별로 러너 실력(0~1)에 따라 늘린다 */
const BASE: Record<string, [number, number]> = { 풀: [2 * 3600 + 25 * 60, 3 * 3600], 하프: [68 * 60, 80 * 60], '10km': [31 * 60, 36 * 60] };

const RUNNERS: MockRunner[] = Array.from({ length: 40 }, (_, k) => {
  const i = k + 1;
  const level = rnd(i, 1); // 0 = 빠름
  const gender: Gender | null = i % 9 === 0 ? null : i % 3 === 0 ? 'F' : 'M';
  // 러너38·39: 만 19세 미만 / 생년 없음(공개 순위에서 빠져야 한다). 러너40: 정지. 5의 배수: 공개 안 함
  const birthYear = i === 39 ? null : i === 38 ? kstYear() - 18 : 1958 + Math.floor(rnd(i, 2) * 44);
  const n = 1 + Math.floor(rnd(i, 3) * (i <= 6 ? 14 : 7));
  const runs: MockRunner['runs'] = [];
  for (let j = 0; j < n; j++) {
    const race = RACES[Math.floor(rnd(i, 10 + j) * RACES.length)];
    if (runs.some((r) => r.race_id === race.id)) continue;
    const [a, b] = BASE[race.label];
    const g = gender === 'F' ? 1.11 : 1;
    let sec = Math.round((a + (b - a) * level + rnd(i, 30 + j) * 15 * 60) * g * (1 + rnd(i, 4) * 0.6));
    if (i === 7 && j === 0) sec = 100 * 60; // 이상 기록(풀 1:40) — 순위에서 빠져야 한다
    runs.push({ race_id: race.id, finish_sec: sec, pc: 1 + Math.floor(rnd(i, 50 + j) * (i <= 3 ? 6 : 2)), year: 2019 + Math.floor(rnd(i, 60 + j) * 7), verified: rnd(i, 70 + j) < 0.55 });
  }
  return {
    key: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    nickname: `러너${i}`,
    province: i % 11 === 0 ? null : PROVINCE_IDS[i % PROVINCE_IDS.length],
    gender,
    birthYear,
    show: i % 5 !== 0,
    bannedUntil: i === 40 ? '2999-01-01T00:00:00Z' : null,
    runs,
  };
});

const visible = () => RUNNERS.filter((r) => eligible({ birthYear: r.birthYear, showInRanking: r.show, bannedUntil: r.bannedUntil }));

export async function mockPublicRanking(q: RankQuery, limit: number): Promise<RankRow[]> {
  await wait();
  const rows: RankInput[] = RUNNERS.flatMap((r) =>
    r.runs.map((x) => ({
      birthYear: r.birthYear,
      showInRanking: r.show,
      bannedUntil: r.bannedUntil,
      runner_id: r.key,
      nickname: r.nickname,
      province: r.province,
      gender: r.gender,
      race_id: x.race_id,
      distance_km: RACE.get(x.race_id)?.km ?? null,
      distance_label: RACE.get(x.race_id)?.label ?? null,
      finish_sec: x.finish_sec,
      year: x.year,
      verified: x.verified,
    })),
  );
  return rankEntries(rows, { distance: q.distance, gender: q.gender, decade: q.decade, verifiedOnly: q.verifiedOnly, limit });
}

const asRuns = (r: MockRunner) =>
  r.runs.map((x) => ({ race_id: x.race_id, distance: RACE.get(x.race_id)?.label ?? null, distance_km: RACE.get(x.race_id)?.km ?? null, participation_count: x.pc }));

export async function mockPublicRunners(sort: RunnerSort, limit: number): Promise<RunnerRow[]> {
  await wait();
  const list = visible().map((r) => {
    const s = myRunStats(asRuns(r), RACES);
    return { runner_id: r.key, nickname: r.nickname, province: r.province, finish_count: s.finishes, total_km: s.totalKm, country_count: s.countries, province_count: s.provinces };
  });
  const key = (x: (typeof list)[number]) => (sort === 'countries' ? [x.country_count, x.finish_count] : [x.finish_count, x.country_count]);
  list.sort((a, b) => key(b)[0] - key(a)[0] || key(b)[1] - key(a)[1] || a.nickname.localeCompare(b.nickname));
  const out: RunnerRow[] = [];
  list.forEach((x, i) => {
    const same = i > 0 && key(list[i - 1])[0] === key(x)[0] && key(list[i - 1])[1] === key(x)[1];
    out.push({ rank: same ? out[i - 1].rank : i + 1, ...x });
  });
  return out.slice(0, limit);
}

export async function mockRunnerMap(key: string): Promise<RunnerMapRow[]> {
  await wait();
  const r = visible().find((x) => x.key === key);
  if (!r) return [];
  return r.runs.map((x) => ({
    race_id: x.race_id,
    distance: RACE.get(x.race_id)?.label ?? null,
    distance_km: RACE.get(x.race_id)?.km ?? null,
    participation_count: x.pc,
    last_year: x.year,
    verified: x.verified,
  }));
}

/* ── 지역 (관리자 숫자 · 공개 %) ─────────────────────────── */

const KR_WEIGHT: [string, number][] = [
  ['KR-11', 31], ['KR-41', 27], ['KR-28', 6], ['KR-26', 7], ['KR-27', 4.5], ['KR-29', 2.6], ['KR-30', 3], ['KR-31', 2],
  ['KR-36', 0.9], ['KR-42', 2.4], ['KR-43', 2.2], ['KR-44', 3.1], ['KR-45', 2.3], ['KR-46', 2.1], ['KR-47', 3.4], ['KR-48', 4.4], ['KR-50', 1.6],
  ['KR', 1.2],
];
const WORLD_WEIGHT: [string, number][] = [['JP', 3.2], ['US', 2.6], ['VN', 0.7], ['CN', 0.5], ['TW', 0.4], ['DE', 0.3], ['AU', 0.3], ['TH', 0.25], ['GB', 0.2], ['CA', 0.15]];

/** admin_region_stats 흉내: 최근 days 일·직전 days 일 방문 수 */
export function mockAdminRegionStats(days: 7 | 30): { region: string; n_cur: number; n_prev: number }[] {
  const perDay = 260;
  return [...KR_WEIGHT, ...WORLD_WEIGHT].map(([region, w], i) => {
    const cur = Math.round((perDay * days * w) / 100);
    return { region, n_cur: cur, n_prev: Math.max(0, Math.round(cur * (0.75 + rnd(i, days) * 0.45))) };
  });
}

/** public_region_share 흉내 — 0029 와 같은 규칙: kr 은 시·도 키 합 대비, world 는 나라별(KR-xx·KR → KR) 전체 대비, 합 < 50 이면 빼고, 소수 1자리 */
export async function mockRegionShare(days: 7 | 30): Promise<RegionShare[]> {
  await wait();
  const rows = mockAdminRegionStats(days);
  const pct = (n: number, t: number) => Math.round((n / t) * 1000) / 10;
  const out: RegionShare[] = [];
  const kr = rows.filter((r) => /^KR-\d{2}$/.test(r.region));
  const krCur = kr.reduce((a, r) => a + r.n_cur, 0);
  const krPrev = kr.reduce((a, r) => a + r.n_prev, 0);
  if (krCur >= 50) for (const r of kr) out.push({ scope: 'kr', region: r.region, pct: pct(r.n_cur, krCur), prev_pct: krPrev >= 50 ? pct(r.n_prev, krPrev) : null });
  const byCountry = new Map<string, { cur: number; prev: number }>();
  for (const r of rows) {
    const c = r.region.startsWith('KR') ? 'KR' : r.region;
    const v = byCountry.get(c) ?? { cur: 0, prev: 0 };
    v.cur += r.n_cur;
    v.prev += r.n_prev;
    byCountry.set(c, v);
  }
  const wCur = [...byCountry.values()].reduce((a, v) => a + v.cur, 0);
  const wPrev = [...byCountry.values()].reduce((a, v) => a + v.prev, 0);
  if (wCur >= 50) for (const [c, v] of byCountry) out.push({ scope: 'world', region: c, pct: pct(v.cur, wCur), prev_pct: wPrev >= 50 ? pct(v.prev, wPrev) : null });
  return out.sort((a, b) => b.pct - a.pct);
}

/** admin_pending_records 흉내 — 공식 기록 링크를 붙였지만 아직 확인 안 한 기록 */
export function mockPendingRecords(): AdminPendingRecord[] {
  return RUNNERS.slice(0, 6).flatMap((r, i) =>
    r.runs
      .filter((x) => !x.verified)
      .slice(0, 1)
      .map((x) => ({
        user_id: `11111111-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
        nickname: r.nickname,
        race_id: x.race_id,
        distance: RACE.get(x.race_id)?.label ?? null,
        distance_km: RACE.get(x.race_id)?.km ?? null,
        finish_sec: x.finish_sec,
        result_url: `https://example.com/results/${x.race_id}/${1000 + i}`,
        updated_at: new Date(Date.UTC(2026, 10, 20 + i)).toISOString(),
      })),
  );
}

/* ── 내 설정 · 내 기록 (이 브라우저에만 저장) ───────────── */

const PROFILE_KEY = 'marathon-cal:dev-runners-profile';
const URL_KEY = 'marathon-cal:dev-runners-urls';
const read = <T,>(k: string, d: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(k) ?? 'null') as T) ?? d;
  } catch {
    return d;
  }
};
const write = (k: string, v: unknown) => localStorage.setItem(k, JSON.stringify(v));

if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('rmock') === 'reset') {
  localStorage.removeItem(PROFILE_KEY);
  localStorage.removeItem(URL_KEY);
}

export async function mockMyProfile(): Promise<MyRankingProfile> {
  await wait();
  return read<MyRankingProfile>(PROFILE_KEY, { show_in_ranking: false, birth_year: null, gender: null, province: null });
}

export async function mockSaveMyProfile(p: MyRankingProfile): Promise<MyRankingProfile> {
  await wait();
  write(PROFILE_KEY, p);
  return p;
}

/** 내 완주 기록 (고정) — 국내 11개 시·도 · 해외 4나라 · 메이저 2개 · 풀코스 12회 */
const MINE: { race_id: string; sec: number; pc: number; year: number; url?: string; verified?: boolean; note?: string }[] = [
  { race_id: 'fire-safety-seoul', sec: 3 * 3600 + 41 * 60 + 12, pc: 3, year: 2025, url: 'https://example.com/r/seoul-2025', verified: true },
  { race_id: 'seoul-sunshine-run', sec: 1 * 3600 + 44 * 60 + 5, pc: 2, year: 2024 },
  { race_id: 'seoul-orange-run', sec: 48 * 60 + 30, pc: 1, year: 2025, url: 'https://example.com/r/orange-2025' },
  { race_id: 'gimpo-hangang', sec: 3 * 3600 + 52 * 60, pc: 1, year: 2023 },
  { race_id: 'incheon-marathon', sec: 3 * 3600 + 49 * 60 + 40, pc: 1, year: 2024 },
  { race_id: 'cheongju-musimcheon', sec: 3 * 3600 + 58 * 60, pc: 1, year: 2022 },
  { race_id: 'daejeon-kma-korea-masters', sec: 1 * 3600 + 47 * 60, pc: 1, year: 2023, url: 'https://example.com/r/daejeon', note: '기록 조회 화면에서 이름을 찾지 못했어요' },
  { race_id: 'gyeongju-kolon-relay', sec: 3 * 3600 + 45 * 60, pc: 1, year: 2024 },
  { race_id: 'daegu', sec: 3 * 3600 + 39 * 60, pc: 2, year: 2025 },
  { race_id: 'busan-bridge', sec: 1 * 3600 + 49 * 60, pc: 1, year: 2023 },
  { race_id: 'jeju', sec: 4 * 3600 + 2 * 60, pc: 1, year: 2021 },
  { race_id: 'gwangju-youth-marathon', sec: 50 * 60 + 2, pc: 1, year: 2022 },
  { race_id: 'tokyo', sec: 3 * 3600 + 47 * 60, pc: 1, year: 2024, url: 'https://example.com/r/tokyo-2024', verified: true },
  { race_id: 'berlin', sec: 3 * 3600 + 36 * 60 + 50, pc: 1, year: 2025 },
  { race_id: 'la-rochelle', sec: 3 * 3600 + 55 * 60, pc: 1, year: 2019 },
  { race_id: 'vnexpress-can-gio', sec: 4 * 3600 + 10 * 60, pc: 1, year: 2023 },
];

export async function mockMyRecords(): Promise<MyResultRecord[]> {
  await wait();
  const urls = read<Record<string, string | null>>(URL_KEY, {});
  return MINE.map((m) => {
    const race = RACE.get(m.race_id);
    const changed = m.race_id in urls;
    const url = changed ? urls[m.race_id] : (m.url ?? null);
    return {
      race_id: m.race_id,
      distance: race?.label ?? null,
      distance_km: race?.km ?? null,
      finish_sec: m.sec,
      participation_count: m.pc,
      last_year: m.year,
      result_url: url,
      // 링크를 바꾸면 인증이 풀린다 (0029 트리거와 같게)
      verified: !changed && !!m.verified,
      verify_note: changed ? null : (m.note ?? null),
    };
  });
}

export async function mockSetResultUrl(raceId: string, url: string): Promise<void> {
  await wait();
  write(URL_KEY, { ...read<Record<string, string | null>>(URL_KEY, {}), [raceId]: url.trim() || null });
}
