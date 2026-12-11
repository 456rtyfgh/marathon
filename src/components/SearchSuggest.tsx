import { MagnifyingGlass, Flag } from '@phosphor-icons/react';
import type { Suggestion } from '../lib/searchSuggest';
import { normalize } from '../lib/search';

/**
 * 검색창 바로 밑 자동완성 목록 (입력하는 동안만). 고른 줄은 밝은 회색 바탕 (검정 채움 아님).
 * 키보드는 검색창이 잡고 있고(aria-activedescendant), 여기는 그리기만 한다.
 * 누를 때 검색창 포커스가 먼저 빠져 목록이 닫히지 않게 onMouseDown 에서 기본 동작을 막는다.
 */
export const SUGGEST_ID = 'search-suggest';
export const suggestOptionId = (i: number) => `${SUGGEST_ID}-${i}`;

/** 친 말과 같은 부분만 진하게 (빈칸 무시 비교라 원문 글자 위치를 찾아 감싼다) */
function Mark({ text, q }: { text: string; q: string }) {
  const qn = normalize(q);
  if (!qn) return <>{text}</>;
  // 원문 글자마다 normalize 결과를 이어 붙여 위치를 맞춘다
  const chars = [...text];
  let acc = '';
  const ends: number[] = [];
  for (const ch of chars) {
    acc += normalize(ch);
    ends.push(acc.length);
  }
  const at = acc.indexOf(qn);
  if (at < 0) return <>{text}</>;
  const from = ends.findIndex((e) => e > at);
  const to = ends.findIndex((e) => e >= at + qn.length);
  if (from < 0 || to < 0) return <>{text}</>;
  return (
    <>
      {chars.slice(0, from).join('')}
      <b className="font-bold text-ink">{chars.slice(from, to + 1).join('')}</b>
      {chars.slice(to + 1).join('')}
    </>
  );
}

export default function SearchSuggest({
  items,
  q,
  active,
  onHover,
  onPick,
}: {
  items: Suggestion[];
  q: string;
  active: number;
  onHover: (i: number) => void;
  onPick: (s: Suggestion) => void;
}) {
  if (!items.length) return null;
  return (
    <ul
      id={SUGGEST_ID}
      role="listbox"
      className="absolute top-full right-0 left-0 z-30 mt-1 max-h-[min(70vh,420px)] overflow-y-auto rounded-ctl border border-line bg-surface py-1 shadow-[0_8px_24px_var(--shadow-strong)]"
    >
      {items.map((s, i) => (
        <li
          key={`${s.kind}:${s.term}`}
          id={suggestOptionId(i)}
          role="option"
          aria-selected={i === active}
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => onHover(i)}
          onClick={() => onPick(s)}
          className={`flex min-h-11 cursor-pointer items-center gap-3 px-3 text-[15px] text-ink-2 ${i === active ? 'bg-sunken' : ''}`}
        >
          {s.kind === 'race' ? (
            <Flag size={16} className="shrink-0 text-ink-3" />
          ) : (
            <MagnifyingGlass size={16} className="shrink-0 text-ink-3" />
          )}
          <span className="min-w-0 flex-1 truncate">
            <Mark text={s.term} q={q} />
          </span>
          {s.race && <span className="num shrink-0 text-[13px] text-ink-3">{s.race.race_date.slice(2).replace(/-/g, '.')}</span>}
        </li>
      ))}
    </ul>
  );
}
