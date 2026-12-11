/**
 * 로그인·가입 한 창의 순수 로직 (화면·네트워크 없이 테스트한다: authFlow.test.ts).
 *  - 단계 전환 nextStep, 소셜 버튼 목록 enabledProviders, 닉네임 추천 suggestNickname, 첫 방문 판별 needsOnboarding
 *  - 소셜(OAuth)로 나갔다 돌아와도 처음 화면에서 고른 '선택 동의'가 남도록 sessionStorage 에 잠깐 둔다
 */
/** 광고 검사 함수(spamReason 모양) — 화면이 src/lib/spam 의 것을 넘긴다 (이 파일은 노드에서 바로 시험하려고 아무것도 가져오지 않는다) */
export type SpamCheck = (text: string) => string | null;
const noSpam: SpamCheck = () => null;

export type AuthStep = 'start' | 'otp' | 'password' | 'forgot' | 'forgot_sent' | 'reset' | 'nickname';
export type AuthEvent =
  | { type: 'emailSubmitted' }
  | { type: 'otpVerified'; needsNickname: boolean }
  | { type: 'passwordSignedIn'; needsNickname: boolean }
  | { type: 'usePassword' }
  | { type: 'back' }
  | { type: 'forgot' }
  | { type: 'forgotSent' }
  | { type: 'recoveryVerified' }
  | { type: 'resetDone' }
  | { type: 'nicknameSaved' };

/** 다음 단계. 'close' = 창을 닫는다. 그 단계에서 의미 없는 사건은 단계를 그대로 둔다 */
export function nextStep(step: AuthStep, ev: AuthEvent): AuthStep | 'close' {
  switch (step) {
    case 'start':
      if (ev.type === 'emailSubmitted') return 'otp';
      if (ev.type === 'usePassword') return 'password';
      return step;
    case 'otp':
      if (ev.type === 'otpVerified') return ev.needsNickname ? 'nickname' : 'close';
      if (ev.type === 'back') return 'start';
      return step;
    case 'password':
      if (ev.type === 'passwordSignedIn') return ev.needsNickname ? 'nickname' : 'close';
      if (ev.type === 'forgot') return 'forgot';
      if (ev.type === 'back') return 'start';
      return step;
    case 'forgot':
      if (ev.type === 'forgotSent') return 'forgot_sent';
      if (ev.type === 'back') return 'password';
      return step;
    case 'forgot_sent':
      if (ev.type === 'recoveryVerified') return 'reset';
      if (ev.type === 'back') return 'password';
      return step;
    case 'reset':
      return ev.type === 'resetDone' ? 'close' : step;
    case 'nickname':
      return ev.type === 'nicknameSaved' ? 'close' : step;
  }
}

export type SocialProvider = 'kakao' | 'google';
const PROVIDERS: SocialProvider[] = ['kakao', 'google'];

/** VITE_AUTH_PROVIDERS="kakao,google" 에 있는 것만. 앱(Capacitor)에서는 없음 */
export function enabledProviders(raw: string | undefined, native: boolean): SocialProvider[] {
  if (native || !raw) return [];
  const want = new Set(
    raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  return PROVIDERS.filter((p) => want.has(p));
}

/** Supabase /auth/v1/settings 의 external 에서 켜진 공급자만 (대시보드에서 켜면 다시 배포 없이 버튼이 보인다). 앱에서는 없음 */
export function providersFromSettings(external: Record<string, unknown> | null | undefined, native: boolean): SocialProvider[] {
  if (native || !external) return [];
  return PROVIDERS.filter((p) => external[p] === true);
}

const NICK_MIN = 2;
const NICK_MAX = 16;

/** 닉네임에 쓸 수 있는 글자만 남기고 16자까지 */
function cleanNick(s: string | null | undefined): string {
  const base = (s ?? '').split('+')[0];
  return Array.from(base.replace(/[^\p{L}\p{N}_-]+/gu, ''))
    .slice(0, NICK_MAX)
    .join('');
}

/**
 * 닉네임 추천: 소셜 이름 → 이메일 앞부분 순으로 2~16자·광고 검사(spamReason)를 통과하는 첫 것.
 * taken 이면 숫자를 붙인다. 다 안 되면 '러너'+숫자
 */
export function suggestNickname(
  src: { email?: string | null; name?: string | null },
  { taken = () => false, spam = noSpam, rand = Math.random }: { taken?: (nick: string) => boolean; spam?: SpamCheck; rand?: () => number } = {},
): string {
  const candidates = [cleanNick(src.name), cleanNick((src.email ?? '').split('@')[0])];
  for (const c of candidates) {
    if (Array.from(c).length < NICK_MIN || spam(c)) continue;
    if (!taken(c)) return c;
    for (let n = 1; n < 100; n++) {
      const cand = Array.from(c).slice(0, NICK_MAX - String(n).length).join('') + n;
      if (!spam(cand) && !taken(cand)) return cand;
    }
  }
  for (let i = 0; i < 20; i++) {
    const cand = `러너${1000 + Math.floor(rand() * 9000)}`;
    if (!taken(cand)) return cand;
  }
  return `러너${Date.now() % 100000}`;
}

/** 닉네임이 쓸 만한지 (화면 1차 확인) — 문제 없으면 null, 있으면 { kind } */
export function nicknameProblem(nick: string, spam: SpamCheck = noSpam): 'len' | 'spam' | null {
  const n = nick.trim();
  const len = Array.from(n).length;
  if (len < NICK_MIN || len > NICK_MAX) return 'len';
  return spam(n) ? 'spam' : null;
}

/**
 * 처음 들어온 사용자인가: 동의 기록(user_metadata.policy_version)이 없거나 프로필 닉네임이 비어 있음.
 * profile 이 아직 안 불러와졌으면(null) 닉네임으로는 판단하지 않는다.
 */
export function needsOnboarding(profile: { nickname?: string | null } | null, meta: Record<string, unknown> | undefined): boolean {
  if (!meta?.policy_version) return true;
  return !!profile && !profile.nickname?.trim();
}

/* ── 처음 화면의 '선택 동의' 임시 보관 (소셜 로그인으로 페이지가 바뀌어도 닉네임 화면에서 쓴다) ── */
const PENDING_KEY = 'm82.signupOptional';
export const NEWS_KEY = 'news'; // ConsentRecord.optional 의 '대회 소식·혜택 알림' 키

export function savePendingOptional(opt: Record<string, boolean>): void {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(opt));
  } catch {
    /* 저장 못 해도 가입은 된다 — 선택 동의만 빠진다 */
  }
}

export function takePendingOptional(): Record<string, boolean> {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    if (!v || typeof v !== 'object') return {};
    const out: Record<string, boolean> = {};
    for (const [k, val] of Object.entries(v)) if (typeof val === 'boolean') out[k] = val;
    return out;
  } catch {
    return {};
  }
}
