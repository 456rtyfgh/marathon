/**
 * 명예의 전당 (/thanks, /en/thanks): 후원해 주신 분의 표시 닉네임만 가나다 순으로. 금액·이메일·날짜는 DB 가 아예 내보내지 않는다(public_supporters).
 * App(파트 B)이 <Panel> 안에 그린다. donateSlot 이 있으면 목록 아래에 그대로 그린다(후원 칸; 앱에서는 패널 자체를 안 연다).
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useLang } from '../i18n';
import { thanksT } from '../i18n/thanksText';
import { fetchPublicSupporters } from '../lib/thanks';
import { CloseButton } from './ui';

export function ThanksPanel({ onClose, donateSlot }: { onClose?: () => void; donateSlot?: ReactNode }) {
  const { lang } = useLang();
  const tt = (key: string, vars?: Record<string, string | number>) => thanksT(lang, key, vars);
  const [names, setNames] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [ver, setVer] = useState(0);

  const load = useCallback(() => {
    let alive = true;
    fetchPublicSupporters()
      .then((n) => {
        if (!alive) return;
        setNames(n);
        setFailed(false);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => load(), [load, ver]);

  return (
    <div className="pb-10">
      <div className="sticky top-0 z-10 bg-surface">
        <div className="flex items-center justify-between gap-3 px-4 pt-5 pb-2 sm:px-7 sm:pt-6">
          <h2 className="text-[20px] font-bold tracking-tight">{tt('thanks.title')}</h2>
          {onClose && <CloseButton onClick={onClose} />}
        </div>
      </div>

      <div className="space-y-5 px-4 pt-2 sm:px-7">
        <p className="text-[15px] leading-relaxed text-ink-2">{tt('thanks.lead')}</p>

        {failed ? (
          <div className="rounded-box bg-sunken px-4 py-4">
            <p className="text-[15px] leading-relaxed text-ink-2">{tt('thanks.failed')}</p>
            <button
              type="button"
              onClick={() => {
                setFailed(false);
                setNames(null);
                setVer((v) => v + 1);
              }}
              className="mt-3 inline-flex h-11 items-center rounded-ctl border border-ink bg-surface px-4 text-[15px] font-semibold text-ink transition hover:bg-line active:translate-y-px sm:h-10"
            >
              {tt('thanks.retry')}
            </button>
          </div>
        ) : names === null ? (
          <p className="text-[15px] text-ink-3" role="status">
            {tt('thanks.loading')}
          </p>
        ) : names.length === 0 ? (
          <div className="rounded-box bg-sunken px-4 py-8 text-center">
            <p className="text-[17px] font-bold text-ink">{tt('thanks.empty')}</p>
            <p className="mt-1.5 text-[15px] leading-relaxed text-ink-2">{tt('thanks.emptyHint')}</p>
          </div>
        ) : (
          <section aria-label={tt('thanks.title')}>
            <p className="num mb-3 text-[13px] font-semibold text-ink-3">{tt('thanks.count', { n: names.length })}</p>
            <ul className="flex flex-wrap gap-2">
              {names.map((n, i) => (
                <li key={`${n}-${i}`} className="max-w-full rounded-ctl border border-line bg-surface px-3 py-2 text-[15px] font-semibold break-words text-ink">
                  {n}
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className="text-[13px] leading-relaxed text-ink-3">{tt('thanks.nicknameOnly')}</p>

        {donateSlot}
      </div>
    </div>
  );
}

export default ThanksPanel;
