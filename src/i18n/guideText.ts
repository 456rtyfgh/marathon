/**
 * 사용법 안내(components/GuideTour)·후원 칸(components/DonateCard)·메뉴 '사용법'/'후원' 글자. ko.ts·en.ts 가 펼쳐 합친다.
 * 금액을 권하거나 강요하는 말은 쓰지 않는다. 앱 안에서는 후원·앱 출시 글자가 쓰이는 화면 자체를 그리지 않는다(lib/guide · DonateCard).
 */
export const guideKo = {
  'guide.menu': '사용법',
  'guide.donateMenu': '후원',
  'guide.title': '마라톤 캘린더 사용법',
  'guide.newsTitle': '새로 생긴 것',
  'guide.donateTitle': '후원',
  'guide.step': '{n} / {total}',
  'guide.prev': '이전',
  'guide.next': '다음',
  'guide.skip': '건너뛰기',
  'guide.mute': '다시 보지 않기',
  'guide.done': '시작하기',
  'guide.close': '닫기',
  'guide.dots': '안내 {total}장 중 {n}번째',

  'guide.search.title': '대회 찾기',
  'guide.search.body': '대회 이름·도시·나라로 검색해 보세요. 글자가 조금 틀려도 비슷한 대회를 찾아 드려요.',
  'guide.search.cta': '검색해 보기',

  'guide.filter.title': '필터와 지역',
  'guide.filter.body': '지도나 지역 칩에서 시·도를 누르면 구·군 칩이 나와 더 좁혀 볼 수 있어요. 필터에서 거리·접수 방식·대회 날짜도 고를 수 있어요.',
  'guide.filter.cta': '필터 열기',

  'guide.saved.title': '관심 대회와 접수 알림',
  'guide.saved.body': "대회를 열어 '관심 추가'를 누르면 목록에서 관심 대회만 모아 볼 수 있어요. '알림' 탭에서는 접수 시작·마감 알림을 받을 수 있어요(로그인).",
  'guide.saved.cta': '대회 목록 보기',

  'guide.me.title': '내 정보',
  'guide.me.body': "완주 기록 등록, 내 완주 지도, 순위 공개 설정은 '내 정보'와 '러너'에 있어요.",
  'guide.me.whereMobile': "휴대폰: 오른쪽 위 메뉴 버튼 → '내 정보'",
  'guide.me.whereDesktop': '컴퓨터: 오른쪽 위 사람 모양 버튼',
  'guide.me.figure': '화면 오른쪽 위에 있는 내 정보 버튼 위치',
  'guide.me.cta': '내 정보 열기',
  'guide.me.ctaLogin': '로그인하고 내 정보 열기',
  'guide.me.map': '내 완주 지도',
  'guide.me.settings': '순위 공개 설정',

  'guide.app.title': '곧 앱으로 나와요',
  'guide.app.body': '안드로이드와 iOS 앱을 준비하고 있어요. 나오면 이 사이트에서 먼저 알려 드릴게요.',

  'guide.thanks.title': '명예의 전당',
  'guide.thanks.body': '후원해 주신 분들의 닉네임을 명예의 전당에 올려 감사의 마음을 전해요.',
  'guide.thanks.cta': '명예의 전당 보기',

  'guide.donate.title': '후원하기',
  'guide.donate.body': '마라톤82가 도움이 됐다면 후원해 주세요. 카카오페이 송금 메모에 닉네임이나 가입한 이메일을 남겨 주시면 감사 메시지를 보내 드리고 명예의 전당에 올려 드려요.',
  'guide.donate.button': '카카오페이로 후원하기',
  'guide.donate.newTab': '새 탭에서 열려요',
  'guide.donate.thanksLink': '명예의 전당 보기',
} as const;

export type GuideKey = keyof typeof guideKo;

export const guideEn: Record<GuideKey, string> = {
  'guide.menu': 'How to use',
  'guide.donateMenu': 'Support',
  'guide.title': 'How to use Marathon Calendar',
  'guide.newsTitle': "What's new",
  'guide.donateTitle': 'Support',
  'guide.step': '{n} / {total}',
  'guide.prev': 'Back',
  'guide.next': 'Next',
  'guide.skip': 'Skip',
  'guide.mute': "Don't show again",
  'guide.done': 'Get started',
  'guide.close': 'Close',
  'guide.dots': 'Card {n} of {total}',

  'guide.search.title': 'Find a race',
  'guide.search.body': 'Search by race name, city or country. Small typos are fine — we look for similar races too.',
  'guide.search.cta': 'Try a search',

  'guide.filter.title': 'Filters and regions',
  'guide.filter.body': 'Tap a province on the map or region chips to get district chips and narrow it down. Filters also cover distance, entry type and race dates.',
  'guide.filter.cta': 'Open filters',

  'guide.saved.title': 'Saved races and alerts',
  'guide.saved.body': "Open a race and tap 'Save' to list only your saved races. In the 'Alerts' tab you can get registration open and close alerts (sign-in needed).",
  'guide.saved.cta': 'See the race list',

  'guide.me.title': 'My account',
  'guide.me.body': "Logging finished races, your finisher map and ranking privacy live in 'My account' and 'Runners'.",
  'guide.me.whereMobile': "Phone: menu button at top right → 'My account'",
  'guide.me.whereDesktop': 'Computer: person button at top right',
  'guide.me.figure': 'Where the My account button is, at the top right of the screen',
  'guide.me.cta': 'Open My account',
  'guide.me.ctaLogin': 'Sign in to open My account',
  'guide.me.map': 'My finisher map',
  'guide.me.settings': 'Ranking privacy',

  'guide.app.title': 'Apps coming soon',
  'guide.app.body': "We're preparing Android and iOS apps. We'll announce them here first.",

  'guide.thanks.title': 'Hall of Fame',
  'guide.thanks.body': 'Supporters are listed by nickname in our Hall of Fame as a thank-you.',
  'guide.thanks.cta': 'See the Hall of Fame',

  'guide.donate.title': 'Support us',
  'guide.donate.body': "If Marathon82 has helped you, please consider supporting it. Leave your nickname or sign-up email in the KakaoPay transfer memo and we'll send you a thank-you message and add you to the Hall of Fame.",
  'guide.donate.button': 'Support via KakaoPay',
  'guide.donate.newTab': 'Opens in a new tab',
  'guide.donate.thanksLink': 'See the Hall of Fame',
};
