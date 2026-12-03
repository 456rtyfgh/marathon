/**
 * 사용법 안내 카드 (첫 방문 · 메뉴 '사용법' · '새로 생긴 것' · 메뉴 '후원').
 * 가운데 작은 창(Panel variant="sheet" — 휴대폰은 아래에서 올라옴, ESC·뒤 막·뒤로 가기로 닫힘 = 건너뛰기).
 * 카드 목록·저장 규칙은 lib/guide, 실제 화면으로 가는 '바로 가기'는 App 이 넘기는 actions.
 * 점 표시: 지금 장은 테두리 고리(검정으로 꽉 채우지 않음), 나머지는 옅은 점.
 * 후원 장은 DonateCard 를 그대로 쓴다(앱이면 그 장 자체가 lib/guide 에서 빠진다).
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { CaretLeft, CaretRight, X } from '@phosphor-icons/react';
import { Panel } from './ui';
import { DonateCard } from './DonateCard';
import { useLang, type Key } from '../i18n';
import type { GuideCardId } from '../lib/guide';

export type GuideActions = {
  focusSearch(): void;
  openFilter(): void;
  openSaved(): void;
  openMe(): void;
  openRunners(tab: 'map' | 'settings'): void;
  openThanks(): void;
};

type Cta = { key: Key; run: () => void };

const btn =
  'inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-ctl px-4 text-[15px] font-semibold whitespace-nowrap transition active:translate-y-px';
const quiet = `${btn} text-ink-2 hover:bg-sunken hover:text-ink`;
const outline = `${btn} border border-ink bg-surface text-ink hover:bg-sunken`;
const solid = `${btn} bg-ink text-bg hover:opacity-85`;

export function GuideTour({
  cards,
  mode,
  onClose,
  actions,
  loggedIn = false,
}: {
  cards: GuideCardId[];
  mode: 'full' | 'news' | 'donate';
  /** 닫힘: done = 끝까지 봄, skip = 건너뛰기·닫기(ESC 포함), mute = 다시 보지 않기 */
  onClose: (how: 'done' | 'skip' | 'mute') => void;
  actions: GuideActions;
  loggedIn?: boolean;
}) {
  const { t } = useLang();
  const [i, setI] = useState(0);
  const total = cards.length;
  const at = Math.min(i, Math.max(0, total - 1));
  const id = cards[at];
  const last = at === total - 1;
  const single = mode === 'donate' || total <= 1;
  const titleRef = useRef<HTMLHeadingElement>(null);

  // 장을 넘기면 화면 낭독기가 새 제목을 읽게 제목으로 초점을 옮긴다 (처음 열 때는 창 자체에 둔다 — Panel)
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current) titleRef.current?.focus({ preventScroll: true });
  }, [at]);
  const go = (n: number) => {
    moved.current = true;
    setI(Math.max(0, Math.min(total - 1, n)));
  };

  if (!id) return null;

  /** 바로 가기: 안내를 닫고(끝까지 본 것으로) 그 화면을 연다 */
  const jump = (run: () => void) => () => {
    onClose(mode === 'donate' ? 'skip' : 'done');
    // 창이 닫히고 히스토리 정리가 끝난 뒤에 연다 (Panel 이 한 박자 뒤에 맞춘다)
    setTimeout(run, 50);
  };

  const ctas: Partial<Record<GuideCardId, Cta[]>> = {
    search: [{ key: 'guide.search.cta', run: actions.focusSearch }],
    filter: [{ key: 'guide.filter.cta', run: actions.openFilter }],
    saved: [{ key: 'guide.saved.cta', run: actions.openSaved }],
    me: [
      { key: loggedIn ? 'guide.me.cta' : 'guide.me.ctaLogin', run: actions.openMe },
      { key: 'guide.me.map', run: () => actions.openRunners('map') },
      { key: 'guide.me.settings', run: () => actions.openRunners('settings') },
    ],
    thanks: [{ key: 'guide.thanks.cta', run: actions.openThanks }],
  };

  const head: Key = mode === 'news' ? 'guide.newsTitle' : mode === 'donate' ? 'guide.donateTitle' : 'guide.title';
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (single) return;
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.key === 'ArrowRight') go(at + 1);
    else if (e.key === 'ArrowLeft') go(at - 1);
  };

  let body: ReactNode;
  if (id === 'donate') {
    body = <DonateCard compact className="mt-2" onOpenThanks={jump(actions.openThanks)} />;
  } else {
    const k = (s: string) => `guide.${id}.${s}` as Key;
    body = (
      <>
        <p className="mt-2 text-[15px] leading-relaxed text-ink-2">{t(k('body'))}</p>
        {id === 'me' && <MeFigure />}
      </>
    );
  }

  return (
    <Panel variant="sheet" open onClose={() => onClose('skip')} label={t(head)}>
      <div className="p-5 sm:p-6" onKeyDown={onKey} data-guide-card={id}>
        <div className="flex items-center justify-between gap-3">
          <p className="text-[13px] font-semibold text-ink-3">
            {t(head)}
            {!single && (
              <span className="num ml-2 font-normal" aria-hidden>
                {t('guide.step', { n: at + 1, total })}
              </span>
            )}
          </p>
          <button
            type="button"
            onClick={() => onClose('skip')}
            aria-label={t('guide.close')}
            className="-mr-2 grid size-11 shrink-0 place-items-center rounded-ctl text-ink-3 transition hover:bg-sunken hover:text-ink sm:size-9"
          >
            <X size={18} weight="bold" aria-hidden />
          </button>
        </div>

        {/* 제목은 낭독기용으로만 초점을 받는다 — 전역 :focus-visible 테두리(레이어 밖이라 outline-none 이 못 이김)를 인라인으로 끈다 */}
        <h2 ref={titleRef} tabIndex={-1} style={{ outline: 'none' }} className="mt-3 text-[22px] leading-snug font-bold tracking-tight">
          {t(`guide.${id}.title` as Key)}
        </h2>
        {body}

        {ctas[id] && (
          <div className="mt-4 flex flex-wrap gap-2">
            {ctas[id]!.map((c, n) => (
              <button key={c.key} type="button" onClick={jump(c.run)} className={n === 0 ? outline : quiet + ' underline underline-offset-4'}>
                {t(c.key)}
              </button>
            ))}
          </div>
        )}

        {!single && (
          <div className="mt-6 flex justify-center gap-1" role="group" aria-label={t(head)}>
            {cards.map((c, n) => (
              <button
                key={c}
                type="button"
                onClick={() => go(n)}
                aria-label={t('guide.dots', { n: n + 1, total })}
                aria-current={n === at ? 'step' : undefined}
                className="grid size-7 place-items-center rounded-full"
              >
                {/* 지금 장: 속이 빈 고리 (검정으로 채우지 않음) · 나머지: 옅은 점 */}
                <span className={n === at ? 'size-3 rounded-full border-2 border-ink' : 'size-2 rounded-full bg-line'} />
              </button>
            ))}
          </div>
        )}

        <div className={`flex flex-wrap items-center gap-2 border-t border-line pt-4 ${single ? 'mt-6 justify-end' : 'mt-3 justify-between'}`}>
          {single ? (
            <button type="button" onClick={() => onClose(mode === 'donate' ? 'skip' : 'done')} className={solid}>
              {t('guide.close')}
            </button>
          ) : (
            <>
              <div className="flex items-center">
                <button type="button" onClick={() => onClose('mute')} className={`${quiet} -ml-2 px-2 text-[14px] text-ink-3`}>
                  {t('guide.mute')}
                </button>
              </div>
              <div className="ml-auto flex items-center gap-2">
                {at > 0 ? (
                  <button type="button" onClick={() => go(at - 1)} className={`${quiet} px-3`}>
                    <CaretLeft size={14} weight="bold" aria-hidden />
                    {t('guide.prev')}
                  </button>
                ) : (
                  <button type="button" onClick={() => onClose('skip')} className={`${quiet} px-3`}>
                    {t('guide.skip')}
                  </button>
                )}
                {last ? (
                  <button type="button" onClick={() => onClose('done')} className={solid}>
                    {t(mode === 'news' ? 'guide.close' : 'guide.done')}
                  </button>
                ) : (
                  <button type="button" onClick={() => go(at + 1)} className={solid}>
                    {t('guide.next')}
                    <CaretRight size={14} weight="bold" aria-hidden />
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </Panel>
  );
}

/** '내 정보' 장: 실제 머리말에서 버튼이 있는 자리를 선 그림으로 (휴대폰: 메뉴 버튼, 컴퓨터: 사람 모양 버튼) */
function MeFigure() {
  const { t } = useLang();
  return (
    // 지금 화면에 실제로 있는 버튼만 보인다 — 머리말은 768px(md)부터 펼쳐진다 (MobileMenu 의 NAV_INLINE_MIN)
    <figure className="mt-4 rounded-box bg-sunken p-3" aria-label={t('guide.me.figure')}>
      <div className="mx-auto max-w-[320px] md:hidden">
        <svg viewBox="0 0 160 44" className="h-auto w-full text-ink-3" aria-hidden>
          <rect x="1" y="1" width="158" height="42" rx="6" fill="var(--surface)" stroke="currentColor" />
          <rect x="10" y="17" width="38" height="10" rx="2" fill="currentColor" opacity=".35" />
          <rect x="88" y="18" width="20" height="8" rx="2" fill="currentColor" opacity=".25" />
          <rect x="114" y="18" width="12" height="8" rx="2" fill="currentColor" opacity=".25" />
          {/* 메뉴 버튼 (≡) — 강조 고리 */}
          <circle cx="143" cy="22" r="12" fill="none" stroke="var(--ink)" strokeWidth="2" />
          <path d="M137 17h12M137 22h12M137 27h12" stroke="var(--ink)" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <p className="mt-1.5 text-[13px] leading-snug text-ink-2">{t('guide.me.whereMobile')}</p>
      </div>
      <div className="mx-auto hidden max-w-[320px] md:block">
        <svg viewBox="0 0 160 44" className="h-auto w-full text-ink-3" aria-hidden>
          <rect x="1" y="1" width="158" height="42" rx="6" fill="var(--surface)" stroke="currentColor" />
          <rect x="10" y="17" width="30" height="10" rx="2" fill="currentColor" opacity=".35" />
          <rect x="58" y="18" width="16" height="8" rx="2" fill="currentColor" opacity=".25" />
          <rect x="80" y="18" width="16" height="8" rx="2" fill="currentColor" opacity=".25" />
          <rect x="102" y="18" width="16" height="8" rx="2" fill="currentColor" opacity=".25" />
          {/* 사람 모양 버튼 — 강조 고리 */}
          <circle cx="139" cy="22" r="12" fill="none" stroke="var(--ink)" strokeWidth="2" />
          <circle cx="139" cy="19" r="3.2" fill="none" stroke="var(--ink)" strokeWidth="1.6" />
          <path d="M133 28.5c1.4-2.8 3.5-4 6-4s4.6 1.2 6 4" fill="none" stroke="var(--ink)" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
        <p className="mt-1.5 text-[13px] leading-snug text-ink-2">{t('guide.me.whereDesktop')}</p>
      </div>
    </figure>
  );
}
