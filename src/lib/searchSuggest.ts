import type { Race } from './types.ts';
import { normalize, searchRaces, toJamo, type SearchDoc } from './search.ts';
import { popularInfo, resultCount, type Chip, type Popular } from './relatedSearches.ts';
import type { Lang } from '../i18n/lang.ts';

/*
 * 검색창 자동완성 (입력하는 동안 검색창 바로 밑에 뜨는 목록). Node 로도 돌려 보므로 import 는 확장자 .ts.
 * 검색어가 비면 많이 찾는 검색어. 순서: (1) 많이 찾는 검색어 중 지금 친 말로 시작·포함하는 것  (2) 이름이 맞는 대회  (3) 관련 검색어 칩에서 남은 것.
 * 쓰는 중인 끝 글자도 맞춘다 ('서울하' → '서울하프'): 자모로 바꿔 비교.
 * 결과 0개인 말·지금 친 말과 같은 말은 넣지 않는다.
 */

export type Suggestion = { term: string; kind: 'popular' | 'race' | 'related'; race?: Race };

export const MAX_SUGGEST = 8;

const jamoKey = (s: string) => toJamo(normalize(s));
const nameOf = (r: Race, lang: Lang) => ((lang === 'en' ? r.name_en || r.name_ko : r.name_ko) || '').trim();

export function searchSuggestions(args: {
  q: string;
  index: SearchDoc[];
  popular: Popular[];
  chips: Chip[];
  lang: Lang;
  max?: number;
}): Suggestion[] {
  const { q, index, popular, chips, lang } = args;
  const max = args.max ?? MAX_SUGGEST;
  const qn = normalize(q);
  // 비어 있으면 (검색창만 누른 상태) 많이 찾는 검색어 — 구글 검색창처럼
  if (!qn) return chips.filter((c) => resultCount(index, c.term) > 0).slice(0, max).map((c) => ({ term: c.term, kind: 'popular' as const }));
  const qj = toJamo(qn);
  const out: Suggestion[] = [];
  const used = new Set<string>([qn]);
  const push = (s: Suggestion) => {
    const k = normalize(s.term);
    if (!k || used.has(k) || out.length >= max) return;
    used.add(k);
    out.push(s);
  };

  // (1) 인기 검색어: 앞부분이 맞는 것 먼저, 그다음 중간에 들어 있는 것 (각각 인기순)
  const pops = popularInfo(index, popular).filter((p) => p.size > 0);
  const starts = pops.filter((p) => jamoKey(p.term).startsWith(qj));
  const inside = pops.filter((p) => !jamoKey(p.term).startsWith(qj) && jamoKey(p.term).includes(qj));
  for (const p of [...starts, ...inside].slice(0, 4)) push({ term: p.term.trim(), kind: 'popular' });

  // (2) 대회 이름: 지금 검색 결과 중 이름에 친 말이 들어 있는 것 (앞부분 일치 먼저, 그다음 대회일 빠른 순)
  const races = [...searchRaces(index, q)]
    .map((r) => ({ r, name: nameOf(r, lang), key: jamoKey(nameOf(r, lang)) }))
    .filter((x) => x.name && x.key.includes(qj))
    .sort((a, b) => Number(b.key.startsWith(qj)) - Number(a.key.startsWith(qj)) || a.r.race_date.localeCompare(b.r.race_date));
  const roomForRaces = Math.max(3, max - out.length - 2);
  let n = 0;
  for (const x of races) {
    if (n >= roomForRaces) break;
    const before = out.length;
    push({ term: x.name, kind: 'race', race: x.r });
    if (out.length > before) n++;
  }

  // (3) 관련 검색어 칩 (결과 있는 말만 이미 걸러져 있다)
  for (const c of chips) if (resultCount(index, c.term) > 0) push({ term: c.term, kind: 'related' });
  return out;
}
