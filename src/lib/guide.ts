/**
 * 처음 사용법 안내(온보딩)와 '새로 생긴 것' 안내 — 언제 띄울지, 어떤 카드를 보일지 (순수 함수, scripts/guide-test.mjs 가 시험).
 *
 * 저장: localStorage['m82.guide'] = { v: 본 안내 버전, n: 본 '새로 생긴 것' 버전, mute: 다시 보지 않기 }.
 *  - 기록 없음(첫 방문, 안내가 생기기 전부터 쓰던 기존 이용자) → 처음부터 한 번 ('full')
 *  - v < GUIDE_VERSION → 처음부터 한 번 더 (안내를 크게 바꿔 다시 보여 줄 때 GUIDE_VERSION 만 올린다)
 *  - v 는 최신인데 n < NEWS_VERSION, mute 아님 → 그 사이 새로 생긴 카드만 한 번 ('news')
 *  - mute(다시 보지 않기) → 버전을 올려도 자동으로는 안 띄움
 *  - 그 밖 → 안 띄움. 메뉴 '사용법' 은 저장 상태와 무관하게 처음부터 연다(닫으면 '본 것'으로 기록 — 같은 안내가 또 자동으로 뜨지 않게).
 * 로그인 회원도 localStorage 만 쓴다 — 회원별 일반 설정을 담는 DB 칸이 없어서 새로 만들지 않았다(PLAN §1).
 * 앱(isApp) 안에서는 후원·명예의 전당·'곧 앱 출시' 카드를 뺀다. 빼고 남은 게 없으면 띄우지 않는다.
 * 노드에서도 import 되게 다른 모듈을 import 하지 않고, 최상위에서 브라우저 객체를 만지지 않는다.
 */

export type GuideCardId = 'search' | 'filter' | 'saved' | 'me' | 'app' | 'donate' | 'thanks';
export type GuideState = { v: number; n: number; mute: boolean };
export type GuideMode = 'full' | 'news' | null;

/** 처음 안내 버전 — 올리면 모두에게 처음부터 한 번 더 뜬다 */
export const GUIDE_VERSION = 1;
/** '새로 생긴 것' 버전 — NEWS_ITEMS 에 since 를 올린 줄을 더하고 이것도 올린다 */
export const NEWS_VERSION = 1;
/** '새로 생긴 것' 카드. since = 그 카드가 생긴 NEWS_VERSION */
export const NEWS_ITEMS: readonly { since: number; id: 'app' | 'thanks' | 'donate' }[] = [
  { since: 1, id: 'app' },
  { since: 1, id: 'thanks' },
  { since: 1, id: 'donate' },
];
/** 처음 안내 카드 순서 */
export const FULL_CARDS: readonly GuideCardId[] = ['search', 'filter', 'saved', 'me', 'app', 'donate'];
/** 앱 안에서는 보이지 않는 카드 (후원·후원 언급·앱 출시 예고) */
export const APP_HIDDEN: readonly GuideCardId[] = ['app', 'donate', 'thanks'];

export const GUIDE_KEY = 'm82.guide';

export type Ver = { guide: number; news: number; items: readonly { since: number; id: GuideCardId }[] };
const DEFAULT_VER: Ver = { guide: GUIDE_VERSION, news: NEWS_VERSION, items: NEWS_ITEMS };

/** 자동으로 안내를 띄우지 않는 주소 (공유 링크·캘린더·수신 거부·명예의 전당·러닝톡·러너·관리 등 특정 화면으로 바로 온 경우) */
const NO_AUTO = /^(?:\/en)?\/(?:r|cal|unsubscribe|thanks|community|runners|admin)(?:\/|$|\.)/;
export const isNoAutoPath = (path: string): boolean => NO_AUTO.test(path);

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;

/** 저장 값 풀기 (모양이 틀리면 null) — 테스트하려고 따로 둔다 */
export function parseGuideState(raw: string | null | undefined): GuideState | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Partial<GuideState> | null;
    if (!o || typeof o !== 'object' || !isNum(o.v) || !isNum(o.n)) return null;
    return { v: Math.floor(o.v), n: Math.floor(o.n), mute: o.mute === true };
  } catch {
    return null;
  }
}

/** 없음·깨진 값·접근 불가(사생활 모드 등) → null */
export function readGuideState(): GuideState | null {
  try {
    return parseGuideState(globalThis.localStorage?.getItem(GUIDE_KEY));
  } catch {
    return null;
  }
}

/** 실패해도 조용히 (이번 화면에서는 닫힌 채로 지나간다) */
export function writeGuideState(s: GuideState): void {
  try {
    globalThis.localStorage?.setItem(GUIDE_KEY, JSON.stringify(s));
  } catch {
    /* 저장 못 함 — 다음 방문에 한 번 더 보일 수 있다 */
  }
}

/** 그 모드에서 보일 카드 (앱이면 후원·앱 출시·명예의 전당 카드를 뺀다) */
export function cardsFor(mode: 'full' | 'news', ctx: { isApp: boolean; seenNews?: number }, ver: Ver = DEFAULT_VER): GuideCardId[] {
  const list: GuideCardId[] =
    mode === 'full' ? [...FULL_CARDS] : ver.items.filter((x) => x.since > (ctx.seenNews ?? 0) && x.since <= ver.news).map((x) => x.id);
  return ctx.isApp ? list.filter((id) => !APP_HIDDEN.includes(id)) : list;
}

/** 지금 자동으로 띄울 안내 */
export function guideModeFor(s: GuideState | null, ctx: { isApp: boolean; path: string }, ver: Ver = DEFAULT_VER): GuideMode {
  if (isNoAutoPath(ctx.path)) return null;
  // '다시 보지 않기' 를 고른 사람에게는 버전을 올려도 자동으로 다시 띄우지 않는다 (메뉴 '사용법' 으로는 언제든)
  if (s?.mute) return null;
  if (!s || s.v < ver.guide) return cardsFor('full', ctx, ver).length ? 'full' : null;
  if (s.n < ver.news) return cardsFor('news', { isApp: ctx.isApp, seenNews: s.n }, ver).length ? 'news' : null;
  return null;
}

/** 안내를 닫은 뒤 저장할 값. done·skip = 지금 버전까지 본 것으로, mute = 거기에 다시 보지 않기 */
export function finishState(s: GuideState | null, how: 'done' | 'skip' | 'mute', ver: Ver = DEFAULT_VER): GuideState {
  return { v: ver.guide, n: ver.news, mute: how === 'mute' || (s?.mute ?? false) };
}
