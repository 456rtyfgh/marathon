// 검색창 자동완성 검사 (src/lib/searchSuggest.ts)
//   node scripts/suggest-test.mjs
import { readFileSync } from 'node:fs';
import { buildIndex, normalize, searchRaces } from '../src/lib/search.ts';
import { relatedChips } from '../src/lib/relatedSearches.ts';
import { searchSuggestions, MAX_SUGGEST } from '../src/lib/searchSuggest.ts';
import { parsePopular } from '../src/lib/popularSearches.ts';
import { splitData } from './data-split.mjs';

const data = splitData(JSON.parse(readFileSync(new URL('../public/data.json', import.meta.url), 'utf8'))).list;
const today = process.env.SEARCH_TEST_TODAY || '2026-11-15';
const races = data.races.filter((r) => r.race_date >= today);
const index = buildIndex(races);
const popular = parsePopular({ terms: [{ term: '서울', n: 50 }, { term: '서울하프', n: 30 }, { term: '일본', n: 20 }, { term: '도쿄', n: 10 }, { term: '없는말zz', n: 9 }] });

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' ' + detail}`); };
const run = (q) => {
  const results = [...searchRaces(index, q)];
  const chips = relatedChips({ q, index, races, results, popular, lang: 'ko' });
  return searchSuggestions({ q, index, popular, chips, lang: 'ko' });
};

check('빈 검색어는 많이 찾는 검색어', run('').length > 0 && run('').every((x) => x.kind === 'popular') && run('')[0].term === '서울', run('').map((x) => x.term).join(','));
for (const q of ['서', '서울', '서울하', '도쿄', '부산', 'jtbc', '춘천', '마라톤', '일본']) {
  const s = run(q);
  const terms = s.map((x) => x.term);
  console.log(`  ${q} → ${terms.join(' / ')}`);
  check(`${q}: 최대 ${MAX_SUGGEST}개`, s.length <= MAX_SUGGEST, String(s.length));
  check(`${q}: 중복·같은 말 없음`, new Set(terms.map(normalize)).size === terms.length && !terms.some((t) => normalize(t) === normalize(q)));
  check(`${q}: 전부 결과 있음`, s.every((x) => searchRaces(index, x.term).size > 0), terms.filter((t) => !searchRaces(index, t).size).join(','));
}
check('쓰는 중인 끝 글자: 서울하 → 서울하프', run('서울하')[0]?.term === '서울하프', run('서울하').map((x) => x.term).join(','));
check('결과 0개 인기어는 안 나옴', !run('없는').some((x) => x.term === '없는말zz'));
check('대회 이름 제안이 나옴', run('춘천').some((x) => x.kind === 'race'));
console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
