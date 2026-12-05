/**
 * 러너 > 지역: 어느 지역에서 많이 쓰는지. 공개 화면이라 건수 없이 비율(%)만 (public_region_share).
 * 한국은 시·도 진하기 지도 또는 막대, 해외는 나라 막대. 기간 7일/30일, 직전 같은 기간 대비 변화(%p).
 * 지역은 서버(worker)가 접속 지역(시·도·나라)으로만 센다 — IP·도시는 남기지 않는다.
 */
import { useEffect, useState } from 'react';
import { useLang } from '../i18n';
import { provinceName } from '../i18n/names';
import { isMemberNotReady } from '../lib/member';
import { mapStep } from '../lib/mapColor';
import { countryLabel, fetchPublicRegionShare, peekPublicRegionShare, provinceOfRegionKey } from '../lib/runners';
import type { RegionShare } from '../lib/rankingTypes';
import { Chip, ChipRow, Dim, ShapeMap, StepLegend } from './RunnersUi';
import { muted, sectionTitle } from './runnersStyle';
import { Note } from './ui';

type State = { days: 7 | 30; rows: RegionShare[] | null; error: 'soon' | 'fail' | null };

export default function RunnersRegion() {
  const { lang, t } = useLang();
  const [days, setDays] = useState<7 | 30>(30);
  const [view, setView] = useState<'map' | 'bars'>('map');
  const [st, setSt] = useState<State>({ days: 30, rows: null, error: null });
  useEffect(() => {
    let alive = true;
    fetchPublicRegionShare(days).then(
      (rows) => alive && setSt({ days, rows, error: null }),
      (e) => alive && setSt({ days, rows: [], error: isMemberNotReady(e) ? 'soon' : 'fail' }),
    );
    return () => {
      alive = false;
    };
  }, [days]);
  // 캐시에 있으면 그 자리에서 바로. 없으면 이전 기간 결과를 흐리게 둔 채 기다린다 (처음만 빈 모양)
  const cached = st.rows !== null && st.days === days ? undefined : peekPublicRegionShare(days);
  const shown: State = cached ? { days, rows: cached, error: null } : st;
  const loading = shown.rows === null || shown.days !== days;
  // 처음이거나 지난 결과가 오류였으면(보여 줄 목록이 없음) 빈 모양
  const first = shown.rows === null || (loading && shown.error !== null);
  // filter 가 새 배열을 만들어 정렬해도 캐시된 배열은 그대로다
  const kr = (shown.rows ?? []).filter((r) => r.scope === 'kr').sort((a, b) => b.pct - a.pct);
  const world = (shown.rows ?? []).filter((r) => r.scope === 'world').sort((a, b) => b.pct - a.pct);
  const max = Math.max(0, ...kr.map((r) => r.pct));
  const byProvince = new Map(kr.map((r) => [provinceOfRegionKey(r.region), r.pct]));
  const krName = (key: string) => {
    const p = provinceOfRegionKey(key);
    return p ? provinceName(p, lang) : key;
  };

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <p className={muted}>{t('runners.region.lead')}</p>
        <ChipRow label={t('runners.period')}>
          <Chip on={days === 7} onClick={() => setDays(7)}>{t('runners.days', { n: 7 })}</Chip>
          <Chip on={days === 30} onClick={() => setDays(30)}>{t('runners.days', { n: 30 })}</Chip>
        </ChipRow>
      </div>

      {shown.error === 'soon' && !loading ? (
        <Note>{t('runners.soon')}</Note>
      ) : shown.error === 'fail' && !loading ? (
        <Note tone="error">{t('runners.loadFail')}</Note>
      ) : (
        <>
          <section className="space-y-3" aria-busy={loading}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className={sectionTitle}>{t('runners.region.kr')}</h3>
              <ChipRow label={t('runners.region.view')}>
                <Chip on={view === 'map'} onClick={() => setView('map')}>{t('runners.region.viewMap')}</Chip>
                <Chip on={view === 'bars'} onClick={() => setView('bars')}>{t('runners.region.viewBars')}</Chip>
              </ChipRow>
            </div>
            {first ? (
              <div className="h-64 animate-pulse rounded-box bg-sunken" />
            ) : (
              <Dim on={loading}>
                {kr.length === 0 ? (
                  <Note>{t('runners.region.few')}</Note>
                ) : view === 'map' ? (
                  <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)] sm:items-start">
                    <div className="mx-auto w-full max-w-[360px]">
                      <ShapeMap
                        scope="kr"
                        label={t('runners.region.mapLabel', { list: kr.slice(0, 5).map((r) => `${krName(r.region)} ${fmtPct(r.pct, lang)}`).join(', ') })}
                        step={(id) => mapStep(Math.round((byProvince.get(id) ?? 0) * 10), Math.round(max * 10))}
                      />
                      <div className="mt-2 flex justify-center">
                        <StepLegend less={t('runners.less')} more={t('runners.more')} />
                      </div>
                    </div>
                    <ShareList rows={kr.slice(0, 6)} name={krName} />
                  </div>
                ) : (
                  <ShareList rows={kr} name={krName} />
                )}
              </Dim>
            )}
          </section>

          <section className="space-y-3 border-t border-line pt-5" aria-busy={loading}>
            <h3 className={sectionTitle}>{t('runners.region.world')}</h3>
            <p className={muted}>{t('runners.region.worldLead')}</p>
            {first ? (
              <div className="h-40 animate-pulse rounded-box bg-sunken" />
            ) : (
              <Dim on={loading}>
                {world.length === 0 ? (
                  <Note>{t('runners.region.few')}</Note>
                ) : (
                  <ShareList rows={world.slice(0, 12)} name={(c) => countryLabel(c, lang)} />
                )}
              </Dim>
            )}
          </section>
          <p className={muted}>{t('runners.region.note')}</p>
        </>
      )}
    </div>
  );
}

const fmtPct = (v: number, lang: string) => `${v.toLocaleString(lang === 'en' ? 'en-US' : 'ko-KR', { maximumFractionDigits: 1 })}%`;

/** 막대 목록: 이름 · 막대 · % · 직전 기간 대비 %p */
function ShareList({ rows, name }: { rows: RegionShare[]; name: (region: string) => string }) {
  const { lang, t } = useLang();
  const top = Math.max(1, ...rows.map((r) => r.pct));
  return (
    <ol className="space-y-2">
      {rows.map((r) => {
        const d = r.prev_pct == null ? null : Math.round((r.pct - r.prev_pct) * 10) / 10;
        return (
          <li key={r.region} className="grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)_auto] items-center gap-3 sm:grid-cols-[minmax(0,7rem)_minmax(0,1fr)_auto]">
            <span className="truncate text-[15px] font-semibold text-ink">{name(r.region)}</span>
            <span className="h-2.5 overflow-hidden rounded-full bg-sunken" aria-hidden>
              <span className="block h-full rounded-full" style={{ width: `${Math.max(2, (r.pct / top) * 100)}%`, background: 'var(--map-4)' }} />
            </span>
            <span className="num w-[6.5rem] text-right text-[15px] whitespace-nowrap">
              <span className="font-semibold text-ink">{fmtPct(r.pct, lang)}</span>{' '}
              <span className="text-[13px] text-ink-3" title={t('runners.region.deltaTitle')}>
                {d == null ? '–' : d === 0 ? '±0' : `${d > 0 ? '▲' : '▼'}${Math.abs(d).toLocaleString(lang === 'en' ? 'en-US' : 'ko-KR', { maximumFractionDigits: 1 })}`}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
