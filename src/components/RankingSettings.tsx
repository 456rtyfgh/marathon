/**
 * 러너 > 공개 설정 (내 정보 '공개 설정' 바로가기도 여기로)
 *  - 공개 순위·공개 완주 지도에 나오기(show_in_ranking, 처음엔 꺼짐). 끄면 바로 빠진다
 *  - 출생연도·성별(선택): 나이·성별 보정 점수용. 공개 순위엔 나이대(40대)만. 만 19세 미만이거나 출생연도가 없으면 공개 순위에 안 나온다
 *  - 거주 시·도(선택): 공개 순위에 시·도까지만
 *  - 내 기록 인증(ResultUrlList): 완주 기록마다 공식 기록 조회 링크(https)를 붙이면 관리자가 확인해 '인증' 으로 바꾼다
 */
import { useEffect, useState } from 'react';
import { CheckCircle } from '@phosphor-icons/react';
import { useLang } from '../i18n';
import { provinceName, raceName } from '../i18n/names';
import { useAuth } from '../lib/auth';
import { fmtFinish, isMemberNotReady } from '../lib/member';
import { PROVINCES } from '../lib/places';
import { MIN_YEAR_DIFF, kstYear } from '../lib/ranking';
import { getMyRankingProfile, listMyResultRecords, saveMyRankingProfile, setResultUrl, validResultUrl, type MyResultRecord } from '../lib/runners';
import type { Gender, MyRankingProfile } from '../lib/rankingTypes';
import type { Race } from '../lib/types';
import { muted, sectionTitle } from './runnersStyle';
import { Button, Field, Input, Note, inputCls } from './ui';

export default function RankingSettings({ races, onLogin }: { races: Race[]; onLogin: () => void }) {
  const { t } = useLang();
  const { session } = useAuth();
  if (!session)
    return (
      <div className="space-y-3">
        <Note>{t('runners.settings.loginNeed')}</Note>
        <Button onClick={onLogin}>{t('auth.login')}</Button>
      </div>
    );
  return (
    <div className="space-y-8">
      <ProfileForm />
      <ResultUrlList races={races} />
    </div>
  );
}

function ProfileForm() {
  const { lang, t } = useLang();
  const [prof, setProf] = useState<MyRankingProfile | null>(null);
  const [soon, setSoon] = useState(false);
  const [year, setYear] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  useEffect(() => {
    let alive = true;
    getMyRankingProfile().then(
      (p) => {
        if (!alive) return;
        setProf(p);
        setYear(p.birth_year != null ? String(p.birth_year) : '');
      },
      (e) => {
        if (!alive) return;
        if (isMemberNotReady(e)) setSoon(true);
        else setMsg({ tone: 'error', text: t('runners.loadFail') });
      },
    );
    return () => {
      alive = false;
    };
    // t 는 언어가 바뀔 때만 바뀐다 — 다시 읽을 필요 없음
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (soon) return <Note>{t('runners.soon')}</Note>;
  if (!prof) return msg ? <Note tone="error">{msg.text}</Note> : <div className="h-64 animate-pulse rounded-box bg-sunken" />;

  const thisYear = kstYear();
  const y = year.trim() === '' ? null : Number(year);
  const yearOk = y == null || (Number.isInteger(y) && y >= 1900 && y <= thisYear);
  const young = y != null && yearOk && thisYear - y < MIN_YEAR_DIFF;

  async function save(next: MyRankingProfile) {
    setBusy(true);
    setMsg(null);
    try {
      const saved = await saveMyRankingProfile(next);
      setProf(saved);
      setYear(saved.birth_year != null ? String(saved.birth_year) : '');
      setMsg({ tone: 'ok', text: saved.show_in_ranking ? t('runners.settings.savedOn') : t('runners.settings.savedOff') });
    } catch (e) {
      setMsg({ tone: 'error', text: isMemberNotReady(e) ? t('runners.soon') : lang === 'ko' && e instanceof Error ? e.message : t('common.tryAgain') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!yearOk) return setMsg({ tone: 'error', text: t('runners.settings.yearBad') });
        void save({ ...prof, birth_year: y });
      }}
    >
      <div className="space-y-1">
        <h3 className={sectionTitle}>{t('runners.settings.title')}</h3>
        <p className={muted}>{t('runners.settings.lead')}</p>
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={prof.show_in_ranking}
        disabled={busy}
        // 켜고 끄기는 바로 저장한다 (끄면 즉시 공개 순위에서 빠진다)
        onClick={() => {
          if (!yearOk) return setMsg({ tone: 'error', text: t('runners.settings.yearBad') });
          void save({ ...prof, birth_year: y, show_in_ranking: !prof.show_in_ranking });
        }}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-box border border-line px-4 py-3 text-left transition hover:bg-sunken disabled:opacity-60"
      >
        <span className="min-w-0">
          <span className="block text-[15px] font-semibold text-ink">{t('runners.settings.show')}</span>
          <span className="block text-[13px] text-ink-3">{prof.show_in_ranking ? t('runners.settings.showOn') : t('runners.settings.showOff')}</span>
        </span>
        <span aria-hidden className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${prof.show_in_ranking ? 'bg-accent' : 'bg-line'}`}>
          <span className={`absolute top-0.5 size-5 rounded-full border border-line bg-bg shadow-sm transition-transform ${prof.show_in_ranking ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
        </span>
      </button>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={`${t('runners.settings.birthYear')} (${t('common.optional')})`} hint={t('runners.settings.birthHint')}>
          <Input inputMode="numeric" maxLength={4} placeholder="1985" value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, ''))} aria-invalid={!yearOk} />
        </Field>
        <Field label={`${t('runners.settings.gender')} (${t('common.optional')})`} hint={t('runners.settings.genderHint')}>
          <select className={inputCls} value={prof.gender ?? ''} onChange={(e) => setProf({ ...prof, gender: (e.target.value || null) as Gender | null })}>
            <option value="">{t('runners.settings.none')}</option>
            <option value="M">{t('runners.gender.M')}</option>
            <option value="F">{t('runners.gender.F')}</option>
          </select>
        </Field>
        <Field label={`${t('runners.settings.province')} (${t('common.optional')})`} hint={t('runners.settings.provinceHint')}>
          <select className={inputCls} value={prof.province ?? ''} onChange={(e) => setProf({ ...prof, province: e.target.value || null })}>
            <option value="">{t('runners.settings.none')}</option>
            {PROVINCES.map((p) => (
              <option key={p.id} value={p.id}>
                {provinceName(p.id, lang)}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {young && <Note>{t('runners.settings.young')}</Note>}
      {prof.show_in_ranking && y == null && <Note>{t('runners.mine.whyNoYear')}</Note>}

      <div className="rounded-box bg-sunken px-4 py-3 text-[15px] leading-relaxed text-ink-2 sm:text-[14px]">
        <p className="font-semibold text-ink">{t('runners.settings.whatTitle')}</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>{t('runners.settings.what1')}</li>
          <li>{t('runners.settings.what2')}</li>
          <li>{t('runners.settings.what3')}</li>
          <li>{t('runners.settings.what4')}</li>
        </ul>
      </div>

      {msg && <Note tone={msg.tone}>{msg.text}</Note>}
      <Button type="submit" disabled={busy || !yearOk} className="w-full">
        {busy ? t('common.saving') : t('runners.settings.save')}
      </Button>
    </form>
  );
}

/* ── 내 기록 인증 ───────────────────────────────────────── */

function ResultUrlList({ races }: { races: Race[] }) {
  const { t } = useLang();
  const [recs, setRecs] = useState<MyResultRecord[] | null>(null);
  const [soon, setSoon] = useState(false);
  const [ver, setVer] = useState(0);
  useEffect(() => {
    let alive = true;
    listMyResultRecords().then(
      (r) => alive && setRecs(r.filter((x) => x.finish_sec != null)),
      (e) => {
        if (!alive) return;
        if (isMemberNotReady(e)) setSoon(true);
        setRecs([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [ver]);
  const byId = new Map(races.map((r) => [r.id, r]));
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <h3 className={sectionTitle}>{t('runners.verify.title')}</h3>
      <p className={muted}>{t('runners.verify.lead')}</p>
      {soon ? (
        <Note>{t('runners.soon')}</Note>
      ) : !recs ? (
        <div className="h-40 animate-pulse rounded-box bg-sunken" />
      ) : recs.length === 0 ? (
        <Note>{t('runners.verify.none')}</Note>
      ) : (
        <ul className="divide-y divide-line rounded-box border border-line">
          {recs.map((r) => (
            <ResultUrlRow key={r.race_id} rec={r} race={byId.get(r.race_id)} onSaved={() => setVer((v) => v + 1)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ResultUrlRow({ rec, race, onSaved }: { rec: MyResultRecord; race: Race | undefined; onSaved: () => void }) {
  const { lang, t } = useLang();
  const [url, setUrl] = useState(rec.result_url ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const changed = url.trim() !== (rec.result_url ?? '');
  const ok = validResultUrl(url);
  const status = rec.verified ? t('runners.verify.ok') : rec.result_url ? t('runners.verify.pending') : rec.verify_note ? t('runners.verify.rejected') : t('runners.verify.noLink');
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="min-w-0 truncate text-[15px] font-semibold text-ink">{race ? raceName(race, lang) : rec.race_id}</span>
        <span className="num text-[15px] text-ink-2">
          {rec.distance ?? ''} {rec.finish_sec != null ? fmtFinish(rec.finish_sec) : ''}
        </span>
      </div>
      <p className="flex items-center gap-1.5 text-[13px] text-ink-3">
        {rec.verified && <CheckCircle size={14} weight="fill" className="text-ink" aria-hidden />}
        {status}
        {rec.verify_note && !rec.verified && !rec.result_url ? ` — ${rec.verify_note}` : ''}
      </p>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!ok) return setErr(t('runners.verify.bad'));
          setBusy(true);
          setErr('');
          try {
            await setResultUrl(rec.race_id, url);
            onSaved();
          } catch (e2) {
            setErr(isMemberNotReady(e2) ? t('runners.soon') : lang === 'ko' && e2 instanceof Error ? e2.message : t('common.tryAgain'));
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="sr-only" htmlFor={`url-${rec.race_id}`}>
          {t('runners.verify.label', { name: race ? raceName(race, lang) : rec.race_id })}
        </label>
        <Input
          id={`url-${rec.race_id}`}
          type="url"
          inputMode="url"
          placeholder="https://"
          maxLength={300}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          aria-invalid={!ok}
          className="min-w-0 flex-1"
        />
        <Button type="submit" size="sm" tone="quiet" disabled={busy || !changed || !ok} className="shrink-0">
          {busy ? t('common.saving') : url.trim() ? t('runners.verify.save') : t('runners.verify.remove')}
        </Button>
      </form>
      {rec.verified && changed && <p className="text-[13px] text-ink-3">{t('runners.verify.resetWarn')}</p>}
      {err && <Note tone="error">{err}</Note>}
    </li>
  );
}
