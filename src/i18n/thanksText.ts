/**
 * 명예의 전당(/thanks) 화면 글자. 키는 모두 'thanks.' 로 시작 — i18n/ko.ts·en.ts 가 펼쳐서 합친다(파트 B).
 * 이 화면(ThanksPanel)은 사전 합침과 상관없이 아래 thanksT 로 직접 찾는다. 변수는 {name}.
 * 관리 화면(AdminThanks)은 다른 관리 탭처럼 한국어 전용이라 여기에 문구를 두지 않는다 — 탭 이름만 thanks.adminTab.
 */
export const thanksKo: Record<string, string> = {
  'thanks.menu': '명예의 전당',
  'thanks.adminTab': '후원자',
  'thanks.title': '명예의 전당',
  'thanks.lead': '마라톤82를 후원해 주신 분들이에요. 도와주셔서 고맙습니다.',
  'thanks.empty': '첫 후원자를 기다려요',
  'thanks.emptyHint': '후원해 주시면 이곳에 닉네임을 올려 드려요.',
  'thanks.count': '후원해 주신 분 {n}명',
  'thanks.nicknameOnly': '닉네임만 보여 드려요. 금액·이메일 같은 정보는 공개하지 않아요.',
  'thanks.loading': '불러오는 중',
  'thanks.failed': '명단을 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.',
  'thanks.retry': '다시 시도',
};

export const thanksEn: Record<string, string> = {
  'thanks.menu': 'Hall of Fame',
  'thanks.adminTab': 'Supporters',
  'thanks.title': 'Hall of Fame',
  'thanks.lead': 'These are the people who supported Marathon82. Thank you for helping.',
  'thanks.empty': 'Waiting for our first supporter',
  'thanks.emptyHint': 'If you support us, we will list your nickname here.',
  'thanks.count': '{n} supporters',
  'thanks.count_one': '1 supporter',
  'thanks.nicknameOnly': 'Only nicknames are shown. Amounts, emails and other details are never made public.',
  'thanks.loading': 'Loading',
  'thanks.failed': 'Could not load the list. Please try again in a moment.',
  'thanks.retry': 'Try again',
};

/** 이 파일의 문구 찾기 (사전 합침과 무관). 영어는 '<key>_one' 이 있고 n 이 1 이면 그것을 쓴다 */
export function thanksT(lang: 'ko' | 'en', key: string, vars?: Record<string, string | number>): string {
  const ko = thanksKo[key] ?? key;
  let s = ko;
  if (lang === 'en') s = (Number(vars?.n) === 1 ? thanksEn[`${key}_one`] : undefined) ?? thanksEn[key] ?? ko;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}
