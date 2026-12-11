/**
 * 후원 칸: 문구 + 카카오페이 송금 버튼(새 탭 — 휴대폰이면 카카오페이로 열림) + '명예의 전당 보기'.
 * 안내 마지막 장·메뉴 '후원'·명예의 전당 아래(donateSlot)가 같이 쓴다. 금액을 권하는 말은 없다.
 * 앱(isApp) 안에서는 아무것도 그리지 않는다 — 외부 결제 안내 금지(Apple 3.1.1 · Google Play 결제 정책).
 */
import { useId } from 'react';
import { ArrowSquareOut } from '@phosphor-icons/react';
import { useLang } from '../i18n';
import { DONATE_URL } from '../lib/donate';
import { isApp } from '../lib/platform';
import { track } from '../lib/analytics';

export function DonateCard({
  compact = false,
  className = '',
  showThanksLink = true,
  onOpenThanks,
}: {
  /** 제목 없이 (안내 카드처럼 제목이 바깥에 있을 때) */
  compact?: boolean;
  className?: string;
  /** '명예의 전당 보기' 링크 (명예의 전당 화면 안에 넣을 때는 false) */
  showThanksLink?: boolean;
  onOpenThanks?: () => void;
}) {
  const { t } = useLang();
  const noteId = useId();
  if (isApp() || !DONATE_URL) return null;
  return (
    <div className={className}>
      {!compact && <h3 className="text-[17px] font-bold tracking-tight">{t('guide.donate.title')}</h3>}
      <p className={`${compact ? '' : 'mt-1.5 '}text-[15px] leading-relaxed text-ink-2`}>{t('guide.donate.body')}</p>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <a
          href={DONATE_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => track('donate_click')}
          aria-describedby={noteId}
          className="inline-flex h-11 items-center gap-2 rounded-ctl border border-ink bg-surface px-4 text-[15px] font-semibold whitespace-nowrap text-ink transition hover:bg-sunken active:translate-y-px"
        >
          {t('guide.donate.button')}
          <ArrowSquareOut size={16} weight="bold" aria-hidden />
        </a>
        <span id={noteId} className="sr-only">
          {t('guide.donate.newTab')}
        </span>
        {showThanksLink && onOpenThanks && (
          <button
            type="button"
            onClick={onOpenThanks}
            className="inline-flex min-h-11 items-center text-[15px] font-semibold text-ink-2 underline underline-offset-4 hover:text-ink"
          >
            {t('guide.donate.thanksLink')}
          </button>
        )}
      </div>
    </div>
  );
}
