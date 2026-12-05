/**
 * 러너 > 완주 지도
 *  - 내 완주 지도: 내가 완주한 대회를 지도 핀(시·도/나라 가운데, 숫자 = 완주 횟수)으로 + 완주 수·총 거리·시·도 수·나라 수 + 배지
 *  - 많이 뛴 러너: 본인이 공개를 켠 회원만(public_runners) 완주 횟수 / 방문 나라 수 순. 누르면 그 러너의 완주 지도(public_runner_map)
 * 대회 좌표가 없어 핀은 그 대회가 열린 시·도(국내)·나라(해외)의 가운데에 찍는다 — 주소·정확한 위치는 쓰지 않는다.
 */
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle, Medal } from '@phosphor-icons/react';
import { useLang } from '../i18n';
import { provinceName, raceName } from '../i18n/names';
import { useAuth } from '../lib/auth';
import { isMemberNotReady } from '../lib/member';
import { mapStep } from '../lib/mapColor';
import { computeBadges, type Badge, type FinishedRun } from '../lib/badges';
import { fetchPublicRunners, fetchRunnerMap, listMyFinished, myRunStats, peekMyFinished, peekPublicRunners, peekRunnerMap, type RunnerSort, type RunnersTab } from '../lib/runners';
import type { RunnerRow } from '../lib/rankingTypes';
import type { Race } from '../lib/types';
import { Chip, ChipRow, Dim, ListSkeleton, ShapeMap } from './RunnersUi';
import { muted, sectionTitle } from './runnersStyle';
import { Button, Note } from './ui';

type Load<T> = { rows: T | null; error: 'soon' | 'fail' | null };
const errOf = (e: unknown): 'soon' | 'fail' => (isMemberNotReady(e) ? 'soon' : 'fail');

export default function RunnersMap({ races, onLogin, onTab }: { races: Race[]; onLogin: () => void; onTab: (t: RunnersTab) => void }) {
  const { t } = useLang();
  const { session } = useAuth();
  // 고르기 전에는 로그인 상태를 따라간다 (주소로 바로 들어오면 로그인 확인이 늦게 끝난다)
  const [picked, setView] = useState<'mine' | 'runners' | null>(null);
  const view = picked ?? (session ? 'mine' : 'runners');
  const [runner, setRunner] = useState<RunnerRow | null>(null);

  if (runner) return <RunnerDetail runner={runner} races={races} onBack={() => setRunner(null)} />;
  return (
    <div className="space-y-5">
      <ChipRow label={t('runners.map.view')}>
        <Chip on={view === 'mine'} onClick={() => setView('mine')}>{t('runners.map.mine')}</Chip>
        <Chip on={view === 'runners'} onClick={() => setView('runners')}>{t('runners.map.runners')}</Chip>
      </ChipRow>
      {view === 'mine' ? (
        session ? (
          <MyMap key={session.user.id} races={races} onSettings={() => onTab('settings')} />
        ) : (
          <div className="space-y-3">
            <Note>{t('runners.map.loginNeed')}</Note>
            <Button onClick={onLogin}>{t('auth.login')}</Button>
          </div>
        )
      ) : (
        <RunnerList onPick={setRunner} />
      )}
    </div>
  );
}

/* ── 내 완주 지도 ───────────────────────────────────────── */

function MyMap({ races, onSettings }: { races: Race[]; onSettings: () => void }) {
  const { t } = useLang();
  // 캐시에 있으면 바로 그리고 뒤에서 새로 받아 바꾼다 (내 기록은 다른 화면에서도 바뀐다)
  const [st, setSt] = useState<Load<FinishedRun[]>>(() => ({ rows: peekMyFinished() ?? null, error: null }));
  useEffect(() => {
    let alive = true;
    listMyFinished().then(
      (rows) => alive && setSt({ rows, error: null }),
      (e) => alive && setSt({ rows: [], error: errOf(e) }),
    );
    return () => {
      alive = false;
    };
  }, []);
  if (st.error) return <Note tone={st.error === 'fail' ? 'error' : 'info'}>{t(st.error === 'soon' ? 'runners.soon' : 'runners.loadFail')}</Note>;
  if (!st.rows) return <div className="h-72 animate-pulse rounded-box bg-sunken" />;
  return (
    <div className="space-y-5">
      <FinishMap rows={st.rows} races={races} title={t('runners.map.mineTitle')} />
      {st.rows.length === 0 && <Note>{t('runners.map.empty')}</Note>}
      <Badges rows={st.rows} races={races} />
      <div className="rounded-box border border-line px-4 py-3">
        <p className="text-[15px] text-ink-2">{t('runners.map.shareHint')}</p>
        <button type="button" onClick={onSettings} className="mt-2 inline-flex min-h-11 items-center text-[15px] font-semibold text-ink underline underline-offset-4">
          {t('runners.settings.open')}
        </button>
      </div>
    </div>
  );
}

/** 지도(국내/세계) + 숫자 4칸 — 내 지도와 다른 러너 지도가 같이 쓴다 */
function FinishMap({ rows, races, title }: { rows: FinishedRun[]; races: Race[]; title: string }) {
  const { lang, t } = useLang();
  const stats = useMemo(() => myRunStats(rows, races), [rows, races]);
  const krPins = stats.pins.filter((p) => p.scope === 'kr');
  const worldPins = stats.pins.filter((p) => p.scope === 'world');
  const [scope, setScope] = useState<'kr' | 'world'>(krPins.length || !worldPins.length ? 'kr' : 'world');
  const pins = scope === 'kr' ? krPins : worldPins;
  const max = Math.max(1, ...pins.map((p) => p.count));
  const count = new Map(pins.map((p) => [p.id, p.count]));
  const loc = lang === 'en' ? 'en-US' : 'ko-KR';
  const byId = useMemo(() => new Map(races.map((r) => [r.id, r])), [races]);
  const names = (p: (typeof pins)[number]) => p.raceIds.map((id) => (byId.get(id) ? raceName(byId.get(id) as Race, lang) : id)).join(', ');
  return (
    <section className="space-y-4">
      <h3 className={sectionTitle}>{title}</h3>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-box bg-line sm:grid-cols-4">
        <Stat label={t('runners.stat.finishes')} value={t('runners.times', { n: stats.finishes.toLocaleString(loc) })} />
        <Stat label={t('runners.stat.km')} value={`${stats.totalKm.toLocaleString(loc)} km`} />
        <Stat label={t('runners.stat.provinces')} value={`${stats.provinces} / 17`} />
        <Stat label={t('runners.stat.countries')} value={t('runners.countriesN', { n: stats.countries })} />
      </dl>
      <ChipRow label={t('runners.map.scope')}>
        <Chip on={scope === 'kr'} onClick={() => setScope('kr')}>{t('runners.map.kr')}</Chip>
        <Chip on={scope === 'world'} onClick={() => setScope('world')}>{t('runners.map.world')}</Chip>
      </ChipRow>
      <div className={scope === 'kr' ? 'mx-auto w-full max-w-[360px]' : 'w-full'}>
        <ShapeMap
          scope={scope}
          pins={pins}
          // 한 번 뛴 곳도 빈 곳과 구분되게 가장 연한 단계(1)는 건너뛴다
          step={(id) => (count.get(id) ? Math.max(2, mapStep(count.get(id) as number, max)) : 0)}
          label={t('runners.map.label', { list: pins.map((p) => `${placeName(scope, p.id, lang)} ${p.count}`).join(', ') || '-' })}
          className={scope === 'world' ? 'rounded-box bg-sunken/40' : ''}
        />
      </div>
      {pins.length > 0 && (
        <ul className="divide-y divide-line rounded-box border border-line">
          {pins.map((p) => (
            <li key={p.id} className="flex min-h-12 items-center gap-3 px-4 py-2">
              <span className="w-16 shrink-0 truncate text-[15px] font-semibold text-ink sm:w-24">{placeName(scope, p.id, lang)}</span>
              <span className="min-w-0 flex-1 truncate text-[13px] text-ink-3">{names(p)}</span>
              <span className="num shrink-0 text-[15px] font-semibold text-ink">{t('runners.times', { n: p.count })}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

let koRegion: Intl.DisplayNames | null = null;
let enRegion: Intl.DisplayNames | null = null;
function placeName(scope: 'kr' | 'world', id: string, lang: string): string {
  if (scope === 'kr') return provinceName(id, lang === 'en' ? 'en' : 'ko');
  try {
    const d = lang === 'en' ? (enRegion ??= new Intl.DisplayNames(['en'], { type: 'region' })) : (koRegion ??= new Intl.DisplayNames(['ko'], { type: 'region' }));
    return d.of(id.toUpperCase()) ?? id.toUpperCase();
  } catch {
    return id.toUpperCase();
  }
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-surface px-3 py-3">
      <dt className="text-[13px] text-ink-3">{label}</dt>
      <dd className="num mt-1 text-[17px] leading-7 font-semibold text-ink">{value}</dd>
    </div>
  );
}

/* ── 배지 ───────────────────────────────────────────────── */

function Badges({ rows, races }: { rows: FinishedRun[]; races: Race[] }) {
  const { t } = useLang();
  const all = useMemo(() => computeBadges(rows, races), [rows, races]);
  const group = (kind: Badge['kind']) => all.filter((b) => b.kind === kind);
  return (
    <section className="space-y-4 border-t border-line pt-5">
      <h3 className={sectionTitle}>{t('runners.badge.title')}</h3>
      <BadgeRow title={t('runners.badge.kr')} list={group('province')} />
      <BadgeRow title={t('runners.badge.majors')} list={group('major')} />
      <BadgeRow title={t('runners.badge.full')} list={group('full')} />
    </section>
  );
}

/** 배지 한 묶음: 모아 가는 배지(17개 시·도·6대 메이저)는 제목 옆에 'n / 17', 나머지는 칸으로 */
function BadgeRow({ title, list }: { title: string; list: Badge[] }) {
  const { lang, t } = useLang();
  const L = lang === 'en' ? 'en' : 'ko';
  const head = list.find((b) => b.id === 'kr-all' || b.id === 'majors-all');
  const rest = list.filter((b) => b !== head);
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="text-[15px] font-semibold text-ink">{title}</h4>
        {head?.progress && (
          <span className="num text-[13px] text-ink-3">{head.earned ? t('runners.badge.done') : `${head.progress[0]} / ${head.progress[1]}`}</span>
        )}
      </div>
      <ul className="flex flex-wrap gap-2">
        {rest.map((b) => (
          <li
            key={b.id}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-ctl border px-2.5 text-[14px] ${b.earned ? 'border-ink font-semibold text-ink' : 'border-dashed border-line text-ink-3'}`}
          >
            {b.earned ? <CheckCircle size={15} weight="fill" aria-hidden /> : <Medal size={15} aria-hidden />}
            <span>{b.label[L]}</span>
            {b.kind === 'full' && b.progress && !b.earned && <span className="num text-[12px] text-ink-3">{`${b.progress[0]}/${b.progress[1]}`}</span>}
            <span className="sr-only">{b.earned ? t('runners.badge.earned') : t('runners.badge.notYet')}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ── 많이 뛴 러너 ───────────────────────────────────────── */

function RunnerList({ onPick }: { onPick: (r: RunnerRow) => void }) {
  const { lang, t } = useLang();
  const [sort, setSort] = useState<RunnerSort>('count');
  const [st, setSt] = useState<Load<RunnerRow[]> & { sort: RunnerSort | null }>({ rows: null, error: null, sort: null });
  // 캐시에 있으면 그 자리에서 바로. 없으면 이전 목록을 흐리게 둔 채 기다린다
  const cached = st.sort === sort ? undefined : peekPublicRunners(sort);
  const shown = cached ? { rows: cached, error: null, sort } : st;
  useEffect(() => {
    let alive = true;
    fetchPublicRunners(sort).then(
      (rows) => alive && setSt({ rows, error: null, sort }),
      (e) => alive && setSt({ rows: [], error: errOf(e), sort }),
    );
    return () => {
      alive = false;
    };
  }, [sort]);
  const loading = shown.sort !== sort;
  const loc = lang === 'en' ? 'en-US' : 'ko-KR';
  const shownSort = shown.sort ?? sort;
  return (
    <section className="space-y-3">
      <h3 className={sectionTitle}>{t('runners.map.runnersTitle')}</h3>
      <p className={muted}>{t('runners.map.runnersLead')}</p>
      <ChipRow label={t('runners.sort')}>
        <Chip on={sort === 'count'} onClick={() => setSort('count')}>{t('runners.sort.count')}</Chip>
        <Chip on={sort === 'countries'} onClick={() => setSort('countries')}>{t('runners.sort.countries')}</Chip>
      </ChipRow>
      {shown.sort === null ? (
        <ListSkeleton rows={6} />
      ) : (
        <Dim on={loading}>
          {shown.error ? (
            <Note tone={shown.error === 'fail' ? 'error' : 'info'}>{t(shown.error === 'soon' ? 'runners.soon' : 'runners.loadFail')}</Note>
          ) : !shown.rows?.length ? (
            <Note>{t('runners.noneYet')}</Note>
          ) : (
            <ol className="divide-y divide-line rounded-box border border-line">
              {shown.rows.map((r) => (
                <li key={r.runner_id}>
                  <button
                    type="button"
                    onClick={() => onPick(r)}
                    className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left transition hover:bg-sunken"
                    aria-label={t('runners.map.openRunner', { name: r.nickname })}
                  >
                    <span className="num w-6 shrink-0 text-[15px] font-semibold text-ink-3">{r.rank}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold text-ink">{r.nickname}</span>
                      <span className="block truncate text-[13px] text-ink-3">
                        {[r.province ? provinceName(r.province, lang) : null, `${r.total_km.toLocaleString(loc)} km`, t('runners.provincesN', { n: r.province_count })].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className={`num block text-[15px] font-semibold ${shownSort === 'count' ? 'text-ink' : 'text-ink-2'}`}>{t('runners.times', { n: r.finish_count.toLocaleString(loc) })}</span>
                      <span className={`num block text-[13px] ${shownSort === 'countries' ? 'font-semibold text-ink' : 'text-ink-3'}`}>{t('runners.countriesN', { n: r.country_count })}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </Dim>
      )}
    </section>
  );
}

function RunnerDetail({ runner, races, onBack }: { runner: RunnerRow; races: Race[]; onBack: () => void }) {
  const { lang, t } = useLang();
  const [st, setSt] = useState<Load<FinishedRun[]>>(() => ({ rows: peekRunnerMap(runner.runner_id) ?? null, error: null }));
  useEffect(() => {
    let alive = true;
    fetchRunnerMap(runner.runner_id).then(
      (rows) => alive && setSt({ rows, error: null }),
      (e) => alive && setSt({ rows: [], error: errOf(e) }),
    );
    return () => {
      alive = false;
    };
  }, [runner.runner_id]);
  return (
    <div className="space-y-5">
      <button type="button" onClick={onBack} className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-ctl px-2 text-[15px] font-semibold text-ink-2 hover:bg-sunken hover:text-ink">
        <ArrowLeft size={16} aria-hidden />
        {t('runners.map.back')}
      </button>
      <div>
        <h3 className="text-[20px] font-bold tracking-tight text-ink">{runner.nickname}</h3>
        {runner.province && <p className={muted}>{provinceName(runner.province, lang)}</p>}
      </div>
      {st.error ? (
        <Note tone={st.error === 'fail' ? 'error' : 'info'}>{t(st.error === 'soon' ? 'runners.soon' : 'runners.loadFail')}</Note>
      ) : !st.rows ? (
        <div className="h-72 animate-pulse rounded-box bg-sunken" />
      ) : st.rows.length === 0 ? (
        <Note>{t('runners.map.private')}</Note>
      ) : (
        <>
          <FinishMap rows={st.rows} races={races} title={t('runners.map.theirTitle', { name: runner.nickname })} />
          <Badges rows={st.rows} races={races} />
        </>
      )}
    </div>
  );
}
