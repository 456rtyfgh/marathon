/**
 * 관리 화면 '러너' 탭 (한국어 전용 — 관리 화면은 i18n 을 쓰지 않는다)
 *  1) 지역별 방문 — 실제 건수(공개 화면은 비율만): 한국 시·도 막대 + 해외 나라 막대, 7일/30일, 직전 같은 기간 대비.
 *  2) 기록 인증 대기 — 회원이 붙인 공식 기록 조회 링크를 열어 보고 '인증' 하거나 '반려'(사유가 본인에게 보인다).
 * 데이터: lib/adminRanking.ts (rpc 0029). 개발 서버에서 ?rmock 이면 가짜 값.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Note, inputCls } from './ui';
import type { Race } from '../lib/types';
import type { AdminRegionRow } from '../lib/rankingTypes';
import { safeUrl } from '../lib/util';
import { fmtFinish } from '../lib/member';
import { mapFill } from '../lib/mapColor';
import {
  adminPendingRecords, adminRankingError, adminRegionStats, adminVerifyRecord, groupRegions, regionDelta, regionLabel,
  type AdminPendingRecord,
} from '../lib/adminRanking';

const PERIODS: [7 | 30, string][] = [
  [7, '7일'],
  [30, '30일'],
];

export default function AdminRanking({ races }: { races: Race[] }) {
  return (
    <div className="space-y-10">
      <RegionStats />
      <PendingRecords races={races} />
    </div>
  );
}

/* ── 지역별 방문 ─────────────────────────────────────────── */

const nf = new Intl.NumberFormat('ko-KR');

function Delta({ cur, prev }: { cur: number; prev: number }) {
  const d = regionDelta(cur, prev);
  if (d == null) return <span className="text-[13px] text-ink-3">{cur > 0 ? '신규' : '-'}</span>;
  const sign = d > 0 ? '+' : d < 0 ? '−' : '';
  return (
    <span className={`num text-[13px] ${d === 0 ? 'text-ink-3' : 'font-semibold text-ink'}`}>
      {sign}
      {Math.abs(d).toFixed(1)}%
    </span>
  );
}

function BarList({ rows, total, prevTotal, label = regionLabel }: { rows: AdminRegionRow[]; total: number; prevTotal: number; label?: (key: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.n_cur));
  if (rows.length === 0) return <p className="text-[14px] text-ink-3">아직 없습니다.</p>;
  return (
    <ul className="divide-y divide-line rounded-box border border-line bg-surface">
      {rows.map((r) => (
        <li key={r.region} className="px-4 py-2.5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-[15px] font-semibold">{label(r.region)}</span>
            <span className="flex shrink-0 items-baseline gap-3 text-right">
              <span className="num text-[15px] font-semibold">{nf.format(r.n_cur)}</span>
              <span className="num w-12 text-[13px] text-ink-3">{total > 0 ? ((r.n_cur / total) * 100).toFixed(1) : '0.0'}%</span>
              <span className="w-14">
                <Delta cur={r.n_cur} prev={r.n_prev} />
              </span>
            </span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-sunken" aria-hidden>
            <div className="h-full rounded-full" style={{ width: `${(r.n_cur / max) * 100}%`, background: mapFill(4) }} />
          </div>
        </li>
      ))}
      <li className="flex justify-between px-4 py-2 text-[13px] text-ink-3">
        <span>합계</span>
        <span className="num">
          {nf.format(total)} <span className="px-1">·</span> 직전 {nf.format(prevTotal)}
        </span>
      </li>
    </ul>
  );
}

function RegionStats() {
  const [days, setDays] = useState<7 | 30>(30);
  const [rows, setRows] = useState<AdminRegionRow[] | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    adminRegionStats(days)
      .then((r) => {
        if (!alive) return;
        setErr('');
        setRows(r);
      })
      .catch((e) => {
        if (!alive) return;
        setRows(null);
        setErr(adminRankingError(e));
      });
    return () => {
      alive = false;
    };
  }, [days]);

  const g = useMemo(() => (rows ? groupRegions(rows) : null), [rows]);

  return (
    <section aria-labelledby="region-stats-title" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 id="region-stats-title" className="text-[19px] font-bold">
            지역별 방문 <span className="text-[14px] font-normal text-ink-3">실제 건수 (공개 화면에는 비율만 나갑니다)</span>
          </h3>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-3">
            한 탭(세션)당 1회, 서버가 접속 정보로 정한 시·도·나라 단위 합계입니다. IP·도시는 저장하지 않습니다. 직전 대비는 바로 앞 같은 기간과 비교한 %입니다.
          </p>
        </div>
        <div role="group" aria-label="기간" className="flex gap-1.5">
          {PERIODS.map(([d, label]) => (
            <button
              key={d}
              type="button"
              aria-pressed={days === d}
              onClick={() => setDays(d)}
              className={`h-9 rounded-ctl border px-3 text-[14px] font-semibold transition ${
                days === d ? 'border-ink text-ink' : 'border-line text-ink-3 hover:text-ink-2'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {err && <Note tone="error">{err}</Note>}
      {!err && !g && <p className="text-[15px] text-ink-3">불러오는 중</p>}
      {g && g.world.length === 0 && (
        <Note>아직 집계가 없습니다. 0029 를 적용하고 REGION_STAT_TOKEN 을 넣어 배포하면 그날부터 쌓입니다.</Note>
      )}
      {g && g.world.length > 0 && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-2">
            <h4 className="text-[15px] font-bold">한국 시·도</h4>
            <BarList rows={g.kr} total={g.krTotal.cur} prevTotal={g.krTotal.prev} />
          </div>
          <div className="space-y-2">
            <h4 className="text-[15px] font-bold">나라별</h4>
            <BarList rows={g.world} total={g.worldTotal.cur} prevTotal={g.worldTotal.prev} label={(k) => (k === 'KR' ? '한국' : regionLabel(k))} />
          </div>
        </div>
      )}
    </section>
  );
}

/* ── 기록 인증 대기 ──────────────────────────────────────── */

const dt = (iso: string) => iso.slice(0, 10);

function PendingRecords({ races }: { races: Race[] }) {
  const [rows, setRows] = useState<AdminPendingRecord[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  /** 반려 사유를 입력 중인 줄 (user_id:race_id) */
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const name = useMemo(() => new Map(races.map((r) => [r.id, r.name_ko])), [races]);

  const load = useCallback(() => {
    adminPendingRecords()
      .then((r) => {
        setErr('');
        setRows(r);
      })
      .catch((e) => {
        setRows(null);
        setErr(adminRankingError(e));
      });
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function act(r: AdminPendingRecord, ok: boolean) {
    const id = `${r.user_id}:${r.race_id}`;
    setBusy(id);
    setErr('');
    try {
      await adminVerifyRecord(r.user_id, r.race_id, ok, ok ? undefined : note);
      // 처리한 줄만 목록에서 뺀다 (서버도 같은 조건으로 거른다). 다시 불러오면 흉내 데이터(?rmock)에서는 뺀 줄이 되살아난다
      setRows((cur) => (cur ? cur.filter((x) => x !== r) : cur));
      setRejecting(null);
      setNote('');
    } catch (e) {
      setErr(adminRankingError(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="pending-title" className="space-y-4 border-t border-line pt-8">
      <div>
        <h3 id="pending-title" className="text-[19px] font-bold">
          기록 인증 대기 {rows && <span className="num text-[15px] font-normal text-ink-3">{rows.length}건</span>}
        </h3>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-3">
          회원이 붙인 공식 기록 조회 링크를 열어 이름·대회·기록이 같은지 확인한 뒤 '인증'을 누르세요. 다르면 '반려'(사유는 본인에게 보입니다). 회원이 기록이나 링크를 고치면 인증은 자동으로 풀립니다.
        </p>
      </div>
      {err && <Note tone="error">{err}</Note>}
      {!err && !rows && <p className="text-[15px] text-ink-3">불러오는 중</p>}
      {rows && rows.length === 0 && <Note>확인할 기록이 없습니다.</Note>}
      {rows && rows.length > 0 && (
        <ul className="divide-y divide-line rounded-box border border-line bg-surface">
          {rows.map((r) => {
            const id = `${r.user_id}:${r.race_id}`;
            const url = safeUrl(r.result_url);
            return (
              <li key={id} className="space-y-2 px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-semibold">{name.get(r.race_id) ?? r.race_id}</p>
                    <p className="text-[13px] text-ink-3">
                      {r.nickname ?? '닉네임 없음'} · {r.distance ?? '종목 모름'} · <span className="num font-semibold text-ink">{fmtFinish(r.finish_sec)}</span> · 수정 {dt(r.updated_at)}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button tone="primary" size="sm" disabled={busy === id || !url} onClick={() => act(r, true)}>
                      {busy === id ? '처리 중' : '인증'}
                    </Button>
                    <Button
                      tone="quiet"
                      size="sm"
                      disabled={busy === id}
                      onClick={() => {
                        setRejecting(rejecting === id ? null : id);
                        setNote('');
                      }}
                    >
                      반려
                    </Button>
                  </div>
                </div>
                {url ? (
                  <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="block truncate text-[13px] text-ink-2 underline underline-offset-2">
                    {url}
                  </a>
                ) : (
                  <p className="text-[13px] text-ink-3">열 수 없는 링크입니다 — 반려해 주세요.</p>
                )}
                {rejecting === id && (
                  <div className="flex flex-wrap gap-2">
                    <input
                      className={`${inputCls} min-w-0 flex-1`}
                      placeholder="반려 사유 (200자까지, 본인에게 보입니다)"
                      maxLength={200}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      aria-label="반려 사유"
                    />
                    <Button tone="primary" size="sm" disabled={busy === id} onClick={() => act(r, false)}>
                      반려 확정
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
