/** 처리방침·약관 버전과 경로. 개정하면 POLICY_VERSION·REVISIONS 를 고친다. */
export const POLICY_VERSION = '2026-11-09'; // 시행일
export const RECONSENT_FROM: string = ''; // 재동의가 법상 필요한 개정이면 그 버전, 아니면 '' (안내만)
export const CONTACT_EMAIL = 'marathon82@kakao.com';
export const PRIVACY_PATH = '/privacy';
export const TERMS_PATH = '/terms';
/** 개정 이력(최신이 앞). 처리방침·약관 페이지가 그대로 보여 준다 */
export const REVISIONS: { version: string; ko: string; en: string }[] = [
  { version: POLICY_VERSION, ko: '제정', en: 'First published' },
];
/** user_metadata 에 남기는 동의 기록 */
export interface ConsentRecord {
  policy_version: string; // 동의·안내를 본 처리방침 버전
  agreed_at: string; // ISO 시각
  age14: true; // 만 14세 이상 확인
  optional?: Record<string, boolean>; // 선택 동의 항목, 없으면 생략
}
/** 가입 화면의 동의 체크 상태 (SignupConsent). 필수 3개 + 선택 항목 */
export interface ConsentChecks {
  age14: boolean;
  collect: boolean;
  terms: boolean;
  optional: Record<string, boolean>;
}
export const emptyConsent = (): ConsentChecks => ({ age14: false, collect: false, terms: false, optional: {} });
export const requiredOk = (c: ConsentChecks) => c.age14 && c.collect && c.terms;

type L = { ko: string; en: string };
/** 수집·이용 고지 4항목. 가입 동의(SignupConsent)·구독 고지(AlertForm)·처리방침(PrivacyPolicy)이 모두 이 값을 그대로 보여 준다(문구가 어긋나지 않게 한 곳에 둔다) */
export interface CollectionItem {
  purpose: L;
  items: L;
  retention: L;
  refusal: L;
}

/** 회원가입 */
export const COLLECT_MEMBER: CollectionItem = {
  purpose: {
    ko: '회원 확인과 로그인, 후기·대회 요청·러닝톡 글·댓글의 작성자 표시, 가입 확인·비밀번호 재설정 메일 발송, 회원 기능(캘린더 파일 받기, 저장한 대회를 기기 사이에 맞추기, 내 일정 캘린더 구독, 저장한 대회 접수 알림, 내 참가 기록)',
    en: 'Identifying you and signing you in, showing you as the author of reviews, race requests and Run Talk posts and comments, sending sign-up confirmation and password reset emails, and member features (calendar file downloads, saved races across devices, your calendar feed, entry alerts for saved races, your race log)',
  },
  items: {
    ko: '이메일, 비밀번호(암호화해 저장), 닉네임 / 자동 생성: 가입·인증·최근 로그인 시각 / 회원 기능을 쓰면: 저장한 대회, 접수·참가 기록(종목·완주 기록), 캘린더 구독 토큰(되돌릴 수 없는 해시로 저장), 저장한 대회 알림 설정',
    en: 'Email, password (stored encrypted), nickname / Created automatically: sign-up, confirmation and last sign-in times / If you use member features: saved races, races you entered or ran (distance and finish time), calendar feed token (stored as a one-way hash), saved-race alert setting',
  },
  retention: {
    ko: '회원 탈퇴 때까지. 탈퇴하면 즉시 파기합니다.',
    en: 'Until you delete your account. It is destroyed immediately when you do.',
  },
  refusal: {
    ko: '동의하지 않을 수 있습니다. 동의하지 않으면 회원가입을 할 수 없어 후기 작성·대회 요청·러닝톡 글·댓글, 캘린더 파일 받기·일정 알림 신청과 회원 기능을 쓸 수 없고, 대회 일정 보기는 가입 없이 그대로 쓸 수 있습니다.',
    en: "You may refuse. If you do, you can't create an account, so you can't write reviews, send race requests, post on Run Talk, download calendar files, sign up for date alerts or use member features. Browsing races still works without an account.",
  },
};

/** 대회 일정 알림(이메일 구독) */
export const COLLECT_ALERT: CollectionItem = {
  purpose: {
    ko: '고른 대회의 접수 시작·마감 알림 메일 발송',
    en: 'Emailing you before entry opens or closes for the race you picked',
  },
  items: {
    ko: '이메일, 고른 대회와 알림 시점',
    en: 'Email, the race you picked and when to be reminded',
  },
  retention: {
    ko: '구독 해지를 요청할 때까지(문의 메일로 요청하면 바로 삭제합니다)',
    en: 'Until you ask us to unsubscribe (email us and we delete it right away)',
  },
  refusal: {
    ko: '동의하지 않을 수 있으며, 그러면 알림 메일만 받을 수 없습니다.',
    en: "You may refuse; you just won't get alert emails.",
  },
};

/**
 * 러너 공개 순위·공개 완주 지도 (본인이 설정에서 켠 경우에만 — profiles.show_in_ranking, 기본 꺼짐).
 * ※ 초안 — 문구만 넣었다. POLICY_VERSION·REVISIONS 는 그대로이며, 법률 검토를 거쳐 확정하고 시행일을 올릴지는 운영자가 정한다(.duo-data/ranking-README.md).
 */
export const COLLECT_RANKING: CollectionItem = {
  purpose: {
    ko: '러너 메뉴의 공개 순위·공개 완주 지도에 내 닉네임과 기록을 보여 주기(본인이 켠 경우에만), 나이·성별 보정 점수 계산, 공식 기록 조회 링크를 확인해 ‘인증’ 표시하기',
    en: 'Showing your nickname and results in the Runners public rankings and public finish map (only if you turn it on), calculating age- and gender-adjusted scores, and checking an official results link to mark a result as verified',
  },
  items: {
    ko: '닉네임, 거주 시·도(선택), 출생연도(선택 — 계산에만 쓰고 화면에는 나이대만 보임), 성별(선택), 완주한 대회와 종목·기록·횟수, 공식 기록 조회 링크(선택). 공개 화면에는 닉네임·시·도·나이대·성별·기록만 나오고 이메일·출생연도·링크는 나오지 않습니다.',
    en: 'Nickname, province of residence (optional), birth year (optional — used only for calculation; only your age decade is shown), gender (optional), the races you finished with distance, time and count, and an official results link (optional). Public screens show only nickname, province, age decade, gender and results — never your email, birth year or link.',
  },
  retention: {
    ko: '공개 설정을 끄면 바로 공개 목록에서 빠집니다. 출생연도·성별·기록 인증 링크는 회원 탈퇴 때까지 보관하고, 탈퇴하면 즉시 파기합니다.',
    en: 'Turning the setting off removes you from public lists right away. Birth year, gender and results links are kept until you delete your account, and destroyed immediately when you do.',
  },
  refusal: {
    ko: '동의하지 않을 수 있으며 기본값은 비공개입니다. 켜지 않아도 사이트의 다른 기능은 그대로 쓸 수 있습니다. 출생연도를 적지 않거나 만 19세 미만이면 공개 순위에 나오지 않습니다(내 화면에서는 보입니다).',
    en: 'You may refuse, and the default is private. The rest of the site works the same if you leave it off. Without a birth year, or if you are under 19, you do not appear in public rankings (you still see your own).',
  },
};

/** 지역별 방문 합계 안내 (처리방침 ‘자동으로 생기는 정보’ 항목 — 초안) */
export const AUTO_REGION: { ko: string; en: string } = {
  ko: '지역별 방문 합계: 접속 정보로 서버가 정한 시·도(한국)·나라 단위의 하루 합계만 저장합니다. IP 주소·도시는 저장하지 않습니다(하루 횟수 제한에 쓰는 IP 해시는 위 남용 방지 항목과 같이 이틀 뒤 지웁니다).',
  en: 'Visits by region: we store only daily totals by province (Korea) or country, decided by the server from the connection. IP addresses and cities are not stored (the IP hash used for the daily limit is deleted after two days, as in the abuse-prevention item above).',
};

/** 이용약관 러너 항목 초안 (scripts/terms.mjs 의 SECTIONS 에 넣을 때 쓴다 — 아직 약관 페이지에는 넣지 않았다. 초안, 법률 검토 필요) */
export const TERMS_RANKING_DRAFT: { ko: string[]; en: string[] } = {
  ko: [
    '러너 메뉴의 공개 순위·공개 완주 지도는 회원이 설정에서 직접 켠 경우에만 보이며, 언제든 끌 수 있습니다. 끄면 바로 공개 목록에서 빠집니다.',
    '공식 기록 조회 링크를 운영자가 확인하면 그 기록에 ‘인증’ 표시를 합니다. 사실과 다르거나 확인할 수 없는 기록, 비정상적인 기록은 순위에서 뺄 수 있으며, 되풀이하면 공개 기능 이용을 제한할 수 있습니다.',
  ],
  en: [
    'The Runners public rankings and public finish map are visible only if you turn them on in your settings, and you can turn them off at any time. Turning them off removes you from public lists right away.',
    'When we check an official results link, the result is marked as verified. We may leave out results that are inaccurate, cannot be checked or look abnormal, and may restrict the public features if this keeps happening.',
  ],
};
