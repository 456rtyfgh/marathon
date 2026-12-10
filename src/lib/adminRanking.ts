/**
 * 관리 화면 '러너' 탭이 쓰는 rpc 래퍼 (0029): 기록 인증 대기·확인·반려, 지역별 방문 실제 건수.
 * 개발 서버에서 주소에 ?rmock 이 있으면 서버 대신 src/dev/runnersMock.ts 의 가짜 값 (import.meta.env.DEV 가 아니면 이 갈래는 빌드에서 빠진다).
 */
import { supabase } from './supabase';
import type { AdminRegionRow } from './rankingTypes';

/** admin_pending_records 한 줄 — 공식 기록 링크를 붙였지만 아직 확인하지 않은 완주 기록 */
export interface AdminPendingRecord {
  user_id: string;
  nickname: string | null;
  race_id: string;
  distance: string | null;
  distance_km: number | null;
  finish_sec: number;
  result_url: string;
  updated_at: string;
}

const mockOn = (): boolean => import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('rmock');
// 가짜 데이터 갈래는 모두 'import.meta.env.DEV && …' 안에서만 import 한다 — 빌드에서는 DEV 가 false 로 바뀌어 호출·import 가 통째로 빠진다

/** 0029 가 아직 DB 에 없을 때(함수 없음) 사람이 알아볼 문구로 */
export function adminRankingError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/could not find the function|does not exist|schema cache|PGRST202|42883/i.test(msg)) return '아직 DB 에 0029(러너 기능)가 적용되지 않았습니다.';
  return msg;
}

function sb() {
  if (!supabase) throw new Error('Supabase가 연결되지 않았습니다.');
  return supabase;
}

export async function adminPendingRecords(limit = 100): Promise<AdminPendingRecord[]> {
  if (import.meta.env.DEV && mockOn()) return (await import('../dev/runnersMock')).mockPendingRecords();
  const { data, error } = await sb().rpc('admin_pending_records', { p_limit: limit });
  if (error) throw new Error(error.message);
  return ((data ?? []) as AdminPendingRecord[]).map((r) => ({ ...r, distance_km: r.distance_km == null ? null : Number(r.distance_km) }));
}

/** ok=true 인증 / false 반려(링크를 비우고 사유만 남김) */
export async function adminVerifyRecord(userId: string, raceId: string, ok: boolean, note?: string): Promise<void> {
  if (import.meta.env.DEV && mockOn()) return; // 가짜 데이터는 바뀌지 않는다 (목록은 화면이 로컬에서 빼 준다)
  const { error } = await sb().rpc('admin_verify_record', { p_user_id: userId, p_race_id: raceId, p_ok: ok, p_note: note?.trim() || null });
  if (error) throw new Error(error.message);
}

/** 최근 days 일 / 직전 days 일 방문 건수 (지역 키별, 실제 숫자 — 관리자만) */
export async function adminRegionStats(days: 7 | 30): Promise<AdminRegionRow[]> {
  if (import.meta.env.DEV && mockOn()) return (await import('../dev/runnersMock')).mockAdminRegionStats(days);
  const { data, error } = await sb().rpc('admin_region_stats', { p_days: days });
  if (error) throw new Error(error.message);
  return ((data ?? []) as AdminRegionRow[]).map((r) => ({ region: r.region, n_cur: Number(r.n_cur), n_prev: Number(r.n_prev) }));
}

/* ── 지역 이름 ─────────────────────────────────────────── */

/** 'KR-11' → '서울' (시·도 키 17개) */
export const KR_REGION_NAME: Record<string, string> = {
  'KR-11': '서울', 'KR-26': '부산', 'KR-27': '대구', 'KR-28': '인천', 'KR-29': '광주', 'KR-30': '대전', 'KR-31': '울산', 'KR-36': '세종',
  'KR-41': '경기', 'KR-42': '강원', 'KR-43': '충북', 'KR-44': '충남', 'KR-45': '전북', 'KR-46': '전남', 'KR-47': '경북', 'KR-48': '경남', 'KR-50': '제주',
};

let names: Intl.DisplayNames | null | undefined;
/** 지역 키 → 한국어 이름. 'KR-11' 서울 · 'KR' 한국(시·도 모름) · 'JP' 일본 … (모르는 코드는 그대로) */
export function regionLabel(key: string): string {
  if (KR_REGION_NAME[key]) return KR_REGION_NAME[key];
  if (key === 'KR') return '한국(시·도 모름)';
  if (names === undefined) {
    try {
      names = new Intl.DisplayNames(['ko'], { type: 'region' });
    } catch {
      names = null;
    }
  }
  try {
    return names?.of(key) ?? key;
  } catch {
    return key;
  }
}

/** 직전 기간 대비 증감(%). 직전이 0 이면 null(비교 불가 — 화면은 '신규' 로) */
export function regionDelta(cur: number, prev: number): number | null {
  if (!(prev > 0)) return null;
  return Math.round(((cur - prev) / prev) * 1000) / 10;
}

export interface RegionGroup {
  /** 한국 시·도 줄 (KR-xx 와 'KR') */
  kr: AdminRegionRow[];
  /** 나라별 줄 — 한국은 'KR' 하나로 합쳐 들어간다 */
  world: AdminRegionRow[];
  /** 한국 시·도 합계 / 전체(나라) 합계 */
  krTotal: { cur: number; prev: number };
  worldTotal: { cur: number; prev: number };
}

/** admin_region_stats 줄을 한국 시·도 / 나라별로 나눈다 (건수 큰 순) */
export function groupRegions(rows: readonly AdminRegionRow[]): RegionGroup {
  const kr = rows.filter((r) => r.region === 'KR' || /^KR-\d{2}$/.test(r.region)).slice().sort((a, b) => b.n_cur - a.n_cur || a.region.localeCompare(b.region));
  const byCountry = new Map<string, AdminRegionRow>();
  for (const r of rows) {
    const c = r.region.startsWith('KR') ? 'KR' : r.region;
    const v = byCountry.get(c) ?? { region: c, n_cur: 0, n_prev: 0 };
    v.n_cur += r.n_cur;
    v.n_prev += r.n_prev;
    byCountry.set(c, v);
  }
  const world = [...byCountry.values()].sort((a, b) => b.n_cur - a.n_cur || a.region.localeCompare(b.region));
  const sum = (xs: readonly AdminRegionRow[]) => ({ cur: xs.reduce((a, r) => a + r.n_cur, 0), prev: xs.reduce((a, r) => a + r.n_prev, 0) });
  return { kr, world, krTotal: sum(kr), worldTotal: sum(world) };
}
