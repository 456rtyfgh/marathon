import { Check } from '@phosphor-icons/react';
import { useLang } from '../i18n';

/**
 * 시·군·구 칩 한 줄: '전체' + 구별 칩(많은 순, 대회 수 포함). 검색 지역 묶음(RegionResults)과 시·도 칩 줄(MapSection)이 같이 쓴다.
 * 켜진 칩은 검정 꽉 채움이 아니라 테두리 + 체크.
 */
export type GuChip = { gu: string; label: string; count: number };

const chipBase =
  'inline-flex h-11 items-center gap-1 rounded-ctl px-3 text-[15px] font-semibold whitespace-nowrap transition-colors active:translate-y-px sm:h-10';
const OFF = 'border border-line bg-surface text-ink-2 hover:bg-sunken hover:text-ink';
const ON = 'border border-ink bg-surface text-ink';
const row =
  '-mx-4 flex min-h-11 items-center gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:py-0 [&>*]:shrink-0';

export default function GuChips({
  chips,
  pick,
  onPick,
  className = 'pt-2',
}: {
  chips: GuChip[];
  pick: string | null;
  onPick: (gu: string | null) => void;
  className?: string;
}) {
  const { t } = useLang();
  if (!chips.length) return null;
  return (
    <nav aria-label={t('region.guLabel')} className={className}>
      <div className={row}>
        <button type="button" aria-pressed={pick === null} onClick={() => onPick(null)} className={`${chipBase} ${pick === null ? ON : OFF}`}>
          {pick === null && <Check size={14} weight="bold" aria-hidden />}
          {t('region.all')}
        </button>
        {chips.map((c) => {
          const on = pick === c.gu;
          return (
            <button key={c.gu} type="button" aria-pressed={on} onClick={() => onPick(on ? null : c.gu)} className={`${chipBase} ${on ? ON : OFF}`}>
              {on && <Check size={14} weight="bold" aria-hidden />}
              {c.label}
              <span className="num text-ink-3">{c.count}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
