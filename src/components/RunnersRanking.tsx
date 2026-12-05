/**
 * 러너 > 랭킹 ('누가 가장 뛰어난가')
 *  - 부문별 최고 기록: 종목(풀/하프/10km) · 성별 · 나이대. 러너당 1행(그 부문 최고 기록)
 *  - 종합: 나이·성별 보정 점수(age-graded %, lib/ageGraded 의 WMA 계수) 높은 순 — 성별을 안 적은 러너는 종합에서 빠진다
 *  - 기본 탭 '인증 기록'(관리자가 공식 기록 링크를 확인한 것만), 옆 탭 '전체(미인증 표시)'
 *  - 공개 순위엔 본인이 켠 회원만(public_ranking): 닉네임 · 시·도 · 나이대만. 생년·이메일은 나오지 않는다
 *  - 로그인했으면 위에 '내 기록' — 공개를 안 켰거나 만 19세 미만이어도 본인 화면에는 보인다
 */
import { useEffect, useState } from 'react';
import { CheckCircle } from '@phosphor-icons/react';
import { useLang } from '../i18n';
import { provinceName, raceName } from '../i18n/names';
import { useAuth } from '../lib/auth';
import { fmtFinish, isMemberNotReady } from '../lib/member';
import { WMA_SOURCE, ageAt, ageGraded, decadeOf } from '../lib/ageGraded';
import { classifyDistance, eligible, kstYear, sane } from '../lib/ranking';
import {
  fetchPublicRanking,
  getMyRankingProfile,
  listMyResultRecords,
  peekMyRankingProfile,
  peekMyResultRecords,
  peekPublicRanking,
  prefetchRankingDefaults,
  type MyResultRecord,
  type RankQuery,
  type RunnersTab,
} from '../lib/runners';
import type { Gender, MyRankingProfile, RankDistance, RankDistanceOrAll, RankRow } from '../lib/rankingTypes';
import type { Race } from '../lib/types';
import type { Key } from '../i18n/ko';
import { Chip, ChipRow, Dim, ListSkeleton } from './RunnersUi';
import { muted, sectionTitle } from './runnersStyle';
import { Note, Tabs } from './ui';

const DECADES = [20, 30, 40, 50, 60, 70];
const DIST_KEY: Record<RankDistanceOrAll, Key> = { all: 'runners.rank.all', full: 'runners.rank.full', half: 'runners.rank.half', '10k': 'runners.rank.10k' };

export default function RunnersRanking({ races, onTab }: { races: Race[]; onTab: (t: RunnersTab) => void }) {
  const { t } = useLang();
  const { session } = useAuth();
  const [verifiedOnly, setVerifiedOnly] = useState(true);
  const [distance, setDistance] = useState<RankDistanceOrAll>('full');
  const [gender, setGender] = useState<Gender | null>(null);
  const [decade, setDecade] = useState<number | null>(null);
  const q: RankQuery = { distance, gender, decade, verifiedOnly };
  const qKey = JSON.stringify(q);
  const [st, setSt] = useState<{ key: string; rows: RankRow[]; error: 'soon' | 'fail' | null; distance: RankDistanceOrAll } | null>(null);
  // 캐시에 있으면 그 자리에서 바로 (rpc 없이). 없으면 이전 결과를 흐리게 둔 채 기다린다
  const cached = st?.key === qKey ? undefined : peekPublicRanking(q);
  useEffect(() => {
    let alive = true;
    const query = JSON.parse(qKey) as RankQuery;
    fetchPublicRanking(query).then(
      (rows) => {
        if (!alive) return;
        setSt({ key: qKey, rows, error: null, distance: query.distance });
        // 지금 조건이 보인 뒤에 자주 누르는 조건을 뒤에서 미리 (한 페이지 로드에 최대 8번)
        prefetchRankingDefaults(query);
      },
      (e) => alive && setSt({ key: qKey, rows: [], error: isMemberNotReady(e) ? 'soon' : 'fail', distance: query.distance }),
    );
    return () => {
      alive = false;
    };
  }, [qKey]);
  const shown = cached ? { key: qKey, rows: cached, error: null, distance } : st;
  const loading = shown?.key !== qKey;

  return (
    <div className="space-y-5">
      {session && <MyRecords key={session.user.id} races={races} onSettings={() => onTab('settings')} />}

      <section className="space-y-4">
        <h3 className={sectionTitle}>{t('runners.rank.title')}</h3>
        <div className="-mx-4 sm:-mx-7">
          <Tabs<'v' | 'all'>
            value={verifiedOnly ? 'v' : 'all'}
            onChange={(v) => setVerifiedOnly(v === 'v')}
            items={[
              ['v', t('runners.rank.verified')],
              ['all', t('runners.rank.everyone')],
            ]}
          />
        </div>
        <div className="space-y-2">
          <ChipRow label={t('runners.rank.distance')}>
            {(['full', 'half', '10k', 'all'] as const).map((d) => (
              <Chip key={d} on={distance === d} onClick={() => setDistance(d)}>{t(DIST_KEY[d])}</Chip>
            ))}
          </ChipRow>
          <ChipRow label={t('runners.rank.gender')}>
            <Chip on={gender === null} onClick={() => setGender(null)}>{t('runners.rank.anyGender')}</Chip>
            <Chip on={gender === 'M'} onClick={() => setGender('M')}>{t('runners.gender.M')}</Chip>
            <Chip on={gender === 'F'} onClick={() => setGender('F')}>{t('runners.gender.F')}</Chip>
          </ChipRow>
          <ChipRow label={t('runners.rank.decade')}>
            <Chip on={decade === null} onClick={() => setDecade(null)}>{t('runners.rank.anyAge')}</Chip>
            {DECADES.map((d) => (
              <Chip key={d} on={decade === d} onClick={() => setDecade(d)}>{t('runners.decade', { n: d })}</Chip>
            ))}
          </ChipRow>
        </div>
        <p className={muted}>{distance === 'all' ? t('runners.rank.allLead') : verifiedOnly ? t('runners.rank.verifiedLead') : t('runners.rank.everyoneLead')}</p>

        {!shown ? (
          <ListSkeleton rows={8} />
        ) : (
          <Dim on={loading}>
            {shown.error ? (
              <Note tone={shown.error === 'fail' ? 'error' : 'info'}>{t(shown.error === 'soon' ? 'runners.soon' : 'runners.loadFail')}</Note>
            ) : shown.rows.length === 0 ? (
              <Note>{t('runners.rank.none')}</Note>
            ) : (
              <RankList rows={shown.rows} races={races} distance={shown.distance} />
            )}
          </Dim>
        )}
      </section>

      <details className="rounded-box border border-line px-4 py-3">
        <summary className="min-h-11 cursor-pointer content-center text-[15px] font-semibold text-ink">{t('runners.rank.howTitle')}</summary>
        <div className="mt-2 space-y-2 text-[15px] leading-relaxed text-ink-2 sm:text-[14px]">
          <p>{t('runners.rank.how1')}</p>
          <p>{t('runners.rank.how2')}</p>
          <p>{t('runners.rank.how3')}</p>
          <p className="text-[13px] break-words text-ink-3">{t('runners.rank.source', { src: WMA_SOURCE })}</p>
        </div>
      </details>
    </div>
  );
}

function RankList({ rows, races, distance }: { rows: RankRow[]; races: Race[]; distance: RankDistanceOrAll }) {
  const { lang, t } = useLang();
  const byId = new Map(races.map((r) => [r.id, r]));
  return (
    <ol className="divide-y divide-line rounded-box border border-line">
      {rows.map((r) => {
        const race = byId.get(r.race_id);
        const meta = [
          t('runners.decade', { n: r.decade }),
          r.gender ? t(`runners.gender.${r.gender}`) : null,
          r.province ? provinceName(r.province, lang) : null,
        ].filter(Boolean);
        const where = [race ? raceName(race, lang) : null, String(r.year)].filter(Boolean).join(' ');
        return (
          <li key={r.runner_id} className="flex min-h-14 items-center gap-3 px-4 py-2">
            <span className="num w-6 shrink-0 text-[15px] font-semibold text-ink-3">{r.rank}</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className="truncate text-[15px] font-semibold text-ink">{r.nickname}</span>
                {r.verified ? (
                  <CheckCircle size={15} weight="fill" className="shrink-0 text-ink" aria-label={t('runners.rank.isVerified')} />
                ) : (
                  <span className="shrink-0 rounded-tag border border-line px-1.5 text-[12px] leading-5 text-ink-3">{t('runners.rank.unverified')}</span>
                )}
              </span>
              <span className="block truncate text-[13px] text-ink-3">{[meta.join(' · '), where].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="shrink-0 text-right">
              {distance === 'all' ? (
                <>
                  <span className="num block text-[15px] font-semibold text-ink">{r.age_graded != null ? `${r.age_graded.toFixed(1)}%` : '-'}</span>
                  <span className="num block text-[13px] text-ink-3">{`${t(DIST_KEY[r.distance])} ${fmtFinish(r.finish_sec)}`}</span>
                </>
              ) : (
                <>
                  <span className="num block text-[15px] font-semibold text-ink">{fmtFinish(r.finish_sec)}</span>
                  {r.age_graded != null && <span className="num block text-[13px] text-ink-3">{`${r.age_graded.toFixed(1)}%`}</span>}
                </>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/* ── 내 기록 (본인 화면) ────────────────────────────────── */

function MyRecords({ races, onSettings }: { races: Race[]; onSettings: () => void }) {
  const { lang, t } = useLang();
  // 캐시에 있으면 바로 그리고, 뒤에서 새로 받아 바꾼다 (내 기록은 다른 화면에서도 바뀐다)
  const [data, setData] = useState<{ prof: MyRankingProfile; recs: MyResultRecord[] } | 'soon' | null>(() => {
    const prof = peekMyRankingProfile();
    const recs = peekMyResultRecords();
    return prof && recs ? { prof, recs } : null;
  });
  useEffect(() => {
    let alive = true;
    Promise.all([getMyRankingProfile(), listMyResultRecords()]).then(
      ([prof, recs]) => alive && setData({ prof, recs }),
      () => alive && setData('soon'),
    );
    return () => {
      alive = false;
    };
  }, []);
  if (data === null) return <div className="h-32 animate-pulse rounded-box bg-sunken" />;
  if (data === 'soon') return null; // 0029 전: 내 기록 요약은 내 정보에 이미 있다
  const { prof, recs } = data;
  const byId = new Map(races.map((r) => [r.id, r]));
  const thisYear = kstYear();
  const best = new Map<RankDistance, { rec: MyResultRecord; dist: RankDistance; ag: number | null }>();
  for (const rec of recs) {
    const dist = classifyDistance(rec.distance_km, rec.distance);
    if (!dist || rec.finish_sec == null || !sane(dist, rec.finish_sec)) continue;
    const year = rec.last_year ?? Number(byId.get(rec.race_id)?.race_date.slice(0, 4) ?? thisYear);
    const ag = prof.birth_year != null && prof.gender ? ageGraded(dist, prof.gender, ageAt(prof.birth_year, year), rec.finish_sec) : null;
    const prev = best.get(dist);
    if (!prev || rec.finish_sec < (prev.rec.finish_sec as number)) best.set(dist, { rec, dist, ag });
  }
  const isPublic = eligible({ birthYear: prof.birth_year, showInRanking: prof.show_in_ranking, bannedUntil: null });
  const why: Key = !prof.show_in_ranking ? 'runners.mine.whyOff' : prof.birth_year == null ? 'runners.mine.whyNoYear' : 'runners.mine.whyYoung';
  const order: RankDistance[] = ['full', 'half', '10k'];
  return (
    <section className="space-y-3 rounded-box border border-line px-4 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[15px] font-semibold text-ink">{t('runners.mine.title')}</h3>
        <span className="text-[13px] text-ink-3">
          {prof.birth_year != null ? t('runners.decade', { n: decadeOf(thisYear - prof.birth_year) }) : ''}
          {prof.gender ? ` · ${t(`runners.gender.${prof.gender}`)}` : ''}
        </span>
      </div>
      {best.size === 0 ? (
        <p className={muted}>{t('runners.mine.none')}</p>
      ) : (
        <ul className="grid gap-px overflow-hidden rounded-box bg-line sm:grid-cols-3">
          {order
            .filter((d) => best.has(d))
            .map((d) => {
              const b = best.get(d)!;
              const race = byId.get(b.rec.race_id);
              return (
                <li key={d} className="bg-surface px-3 py-3">
                  <span className="block text-[13px] text-ink-3">{t(DIST_KEY[d])}</span>
                  <span className="num block text-[17px] leading-7 font-semibold text-ink">
                    {fmtFinish(b.rec.finish_sec as number)}
                    {b.ag != null && <span className="ml-2 text-[13px] font-normal text-ink-3">{`${b.ag.toFixed(1)}%`}</span>}
                  </span>
                  <span className="block truncate text-[13px] text-ink-3">
                    {race ? raceName(race, lang) : b.rec.race_id} · {b.rec.verified ? t('runners.rank.isVerified') : t('runners.rank.unverified')}
                  </span>
                </li>
              );
            })}
        </ul>
      )}
      <p className="text-[15px] text-ink-2 sm:text-[14px]">{isPublic ? t('runners.mine.public') : t(why)}</p>
      <button type="button" onClick={onSettings} className="inline-flex min-h-11 items-center text-[15px] font-semibold text-ink underline underline-offset-4">
        {t('runners.settings.open')}
      </button>
    </section>
  );
}
