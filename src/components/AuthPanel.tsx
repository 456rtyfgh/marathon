import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { EnvelopeSimple, SignOut, UserCircle } from '@phosphor-icons/react';
import { useAuth } from '../lib/auth';
import { Button, CloseButton, Field, Input, Note, Panel } from './ui';
import { spamReason } from '../lib/spam';
import { track } from '../lib/analytics';
import { langPath, useLang } from '../i18n';
import { CONTACT_EMAIL, PRIVACY_PATH } from '../lib/policy';
import { SignupNotice } from './SignupConsent';
import { isNative } from '../lib/platform';
import {
  NEWS_KEY,
  enabledProviders,
  nextStep,
  nicknameProblem,
  savePendingOptional,
  suggestNickname,
  takePendingOptional,
  type AuthEvent,
  type AuthStep,
  type SocialProvider,
  providersFromSettings,
} from '../lib/authFlow';
import { WithdrawForm } from './WithdrawForm';
import { PolicyNotice } from './PolicyNotice';
import MemberPanel from './MemberPanel';
import SavedRaces from './SavedRaces';
import UserNotices from './UserNotices';

const MyPosts = lazy(() => import('../community/MyPosts'));

/* ── 닉네임 정하기 창을 누가 띄우나 ─────────────────────────────────────────────
 * 로그인 시트(AuthForm)가 열려 있으면 그 안의 닉네임 단계가 맡고, 시트가 없을 때(소셜 로그인으로 돌아온 직후 등)는 AuthBar 의 창이 맡는다.
 * 닉네임 정하기를 닫아 버리면(dismissed) 로그아웃할 때까지 다시 띄우지 않는다.
 */
const sheetState = { formOpen: false, dismissed: false };
const sheetSubs = new Set<() => void>();
const setSheet = (patch: Partial<typeof sheetState>) => {
  Object.assign(sheetState, patch);
  sheetSubs.forEach((f) => f());
};
const useSheetBits = () =>
  useSyncExternalStore(
    (f) => {
      sheetSubs.add(f);
      return () => void sheetSubs.delete(f);
    },
    () => (sheetState.formOpen ? 1 : 0) | (sheetState.dismissed ? 2 : 0),
    () => 0,
  );

/**
 * 머리말의 로그인 / 내 정보·로그아웃 버튼 + 내 정보·탈퇴 완료·개정 안내 창.
 * 버튼은 768px(md) 부터만 보인다 — 휴대폰에서는 머리말 메뉴(MobileMenu)가 같은 일을 한다. 창은 너비와 상관없이 여기서 뜬다.
 * 내 정보 창 열림(meOpen)은 메뉴에서도 열 수 있게 App 이 갖고 있다.
 */
export function AuthBar({
  onOpen,
  meOpen: editing,
  onMeOpenChange: setEditing,
}: {
  onOpen: () => void;
  meOpen: boolean;
  onMeOpenChange: (open: boolean) => void;
}) {
  const { session, profile, signOut, policyNoticeDue, recovering, needsOnboarding } = useAuth();
  const { t } = useLang();
  const sheetBits = useSheetBits();
  useEffect(() => {
    if (!session) setSheet({ dismissed: false });
  }, [session]);
  const [view, setView] = useState<'me' | 'withdraw'>('me');
  const [withdrawn, setWithdrawn] = useState(false);
  const [noticeClosed, setNoticeClosed] = useState(false);
  const openMe = (v: 'me' | 'withdraw') => {
    setView(v);
    setEditing(true);
  };
  const close = () => {
    setEditing(false);
    setView('me');
  };

  if (!session) {
    return (
      <>
        <Button size="sm" onClick={onOpen} className="max-md:hidden">
          {t('auth.login')}
        </Button>
        {/* 탈퇴하면 세션이 바로 없어지므로 완료 안내는 로그아웃 상태에서 보여 준다 */}
        <Panel open={withdrawn} onClose={() => setWithdrawn(false)} label={t('withdraw.title')} variant="sheet">
          <div className="space-y-4 p-6">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[20px] font-bold tracking-tight">{t('withdraw.title')}</h2>
              <CloseButton onClick={() => setWithdrawn(false)} />
            </div>
            <Note tone="ok">{t('withdraw.done')}</Note>
          </div>
        </Panel>
      </>
    );
  }
  return (
    // 767px 이하에선 감싸는 div 를 contents 로 (숨기면 안의 창까지 안 보인다) — 버튼만 하나씩 숨긴다
    <div className="flex items-center gap-1 max-md:contents">
      <button
        onClick={() => openMe('me')}
        title={t('auth.changeNick')}
        className="inline-flex h-9 items-center gap-2 rounded-ctl px-3 text-[15px] font-semibold whitespace-nowrap text-ink-2 transition hover:bg-sunken hover:text-ink max-md:hidden"
      >
        <UserCircle size={18} />
        {/* 닉네임 글자는 1024px(lg) 부터. 태블릿은 아이콘만 */}
        <span className="hidden max-w-[10rem] truncate lg:inline">{profile?.nickname ?? session.user.email}</span>
        <span className="sr-only lg:hidden">{t('auth.me')}</span>
      </button>
      <button
        onClick={() => signOut()}
        aria-label={t('auth.logout')}
        title={t('auth.logout')}
        className="grid size-9 place-items-center rounded-ctl text-ink-3 transition hover:bg-sunken hover:text-ink max-md:hidden"
      >
        <SignOut size={17} />
      </button>
      {/* 처음 들어온 사용자: 닉네임 정하기 (로그인 시트가 열려 있으면 그 안에서 한다) */}
      <Panel
        open={needsOnboarding && sheetBits === 0 && !recovering}
        onClose={() => setSheet({ dismissed: true })}
        label={t('auth.title.nick')}
        variant="sheet"
      >
        <div className="p-6">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-[20px] font-bold tracking-tight">{t('auth.title.nick')}</h2>
            <CloseButton onClick={() => setSheet({ dismissed: true })} />
          </div>
          <OnboardingForm onDone={() => {}} />
        </div>
      </Panel>
      <Panel open={editing} onClose={close} label={view === 'withdraw' ? t('withdraw.title') : t('auth.me')} variant="sheet">
        {editing &&
          (view === 'withdraw' ? (
            <WithdrawForm
              onBack={() => setView('me')}
              onClose={close}
              onDone={() => {
                close();
                setWithdrawn(true);
              }}
            />
          ) : (
            <ProfileForm onClose={close} onWithdraw={() => setView('withdraw')} />
          ))}
      </Panel>
      {/* 비밀번호 재설정 링크로 들어온 동안은 재설정 창과 겹치지 않게 미룬다(재설정 창을 닫으면 뜬다) */}
      <Panel
        open={policyNoticeDue && !noticeClosed && !editing && !recovering}
        onClose={() => setNoticeClosed(true)}
        label={t('policyNotice.title')}
        variant="sheet"
      >
        <PolicyNotice
          onClose={() => setNoticeClosed(true)}
          onWithdraw={() => {
            setNoticeClosed(true);
            openMe('withdraw');
          }}
        />
      </Panel>
      <UserNotices userId={session.user.id} blocked={(policyNoticeDue && !noticeClosed) || editing || recovering} />
    </div>
  );
}

/** 내 정보: 닉네임 바꾸기 + 열람·정정·삭제·처리정지 안내 */
function ProfileForm({ onClose, onWithdraw }: { onClose: () => void; onWithdraw: () => void }) {
  const { session, profile, updateNickname } = useAuth();
  const { lang, t } = useLang();
  const [nick, setNick] = useState(profile?.nickname ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState(false);
  return (
    <div className="space-y-6 p-6">
      {/* 시트가 스크롤돼도 제목·닫기는 위에 붙어 있다 (아래 여백 pb-3 + mb-3 = 원래 간격 24px) */}
      <div className="sticky top-0 z-10 -mx-6 -mt-6 mb-3 flex items-center justify-between gap-3 bg-surface px-6 pt-6 pb-3">
        <h2 className="text-[20px] font-bold tracking-tight">{t('auth.me')}</h2>
        <CloseButton onClick={onClose} />
      </div>
      <SavedRaces />
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr('');
          setOk(false);
          const spam = spamReason(nick, lang);
          if (spam) return setErr(spam);
          setBusy(true);
          try {
            await updateNickname(nick);
            setOk(true);
          } catch (e2) {
            setErr(e2 instanceof Error ? e2.message : t('auth.nickFail'));
          } finally {
            setBusy(false);
          }
        }}
      >
        <p className="text-[15px] text-ink-3">
          {t('rights.email')} · {session?.user.email}
        </p>
        <Field label={t('auth.nick')} hint={t('auth.nickHintMe')}>
          <Input required minLength={2} maxLength={16} value={nick} onChange={(e) => setNick(e.target.value)} />
        </Field>
        {err && <Note tone="error">{err}</Note>}
        {ok && <Note tone="ok">{t('auth.nickChanged')}</Note>}
        <Button type="submit" disabled={busy || nick.trim() === profile?.nickname} className="w-full">
          {busy ? t('common.saving') : t('auth.saveNick')}
        </Button>
      </form>
      <MemberPanel />
      <Suspense fallback={null}>
        <MyPosts />
      </Suspense>
      <section className="border-t border-line pt-5 text-[15px] leading-relaxed sm:text-[13px]">
        <h3 className="text-[15px] font-semibold text-ink">{t('rights.title')}</h3>
        <ul className="mt-3 space-y-2">
          {[t('rights.view'), t('rights.fix'), t('rights.delete'), t('rights.stop', { email: CONTACT_EMAIL })].map((s) => (
            <RightsItem key={s} text={s} />
          ))}
        </ul>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4">
          <a
            href={langPath(PRIVACY_PATH, lang)}
            target="_blank"
            rel="noopener"
            className="inline-flex min-h-11 items-center text-ink-2 underline underline-offset-2 hover:text-ink"
          >
            {t('rights.policy')}
          </a>
          {/* 탈퇴는 찾을 수 있되 눈에 덜 띄는 보조 동작 */}
          <button
            type="button"
            onClick={onWithdraw}
            className="inline-flex min-h-11 items-center text-ink-3 underline underline-offset-2 transition-colors hover:text-ink"
          >
            {t('withdraw.open')}
          </button>
        </div>
      </section>
    </div>
  );
}

/** '열람: …' 처럼 앞의 권리 이름을 굵게 (문구는 그대로, 첫 ': ' 에서 나눠 보여 줄 뿐) */
function RightsItem({ text }: { text: string }) {
  const i = text.indexOf(': ');
  if (i < 0) return <li className="text-ink-2">{text}</li>;
  return (
    <li className="text-ink-2">
      <span className="font-semibold text-ink">{text.slice(0, i + 1)}</span> {text.slice(i + 2)}
    </li>
  );
}

/** 소셜 로그인 공급자가 넘겨 준 이름 (카카오·구글 user_metadata) */
function socialName(meta: Record<string, unknown> | undefined): string | null {
  for (const k of ['full_name', 'name', 'nickname', 'preferred_username', 'user_name']) {
    const v = meta?.[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

/**
 * 닉네임 정하기 (처음 들어온 사용자): 추천 닉네임을 미리 채우고 [시작하기] 로 닉네임·동의 기록을 저장한다.
 * 저장 경로는 예전 가입과 같다 — profiles.nickname + user_metadata(policy_version·agreed_at·age14·optional). 제목은 감싸는 쪽이 그린다.
 */
function OnboardingForm({ onDone, fallbackEmail = '' }: { onDone: () => void; fallbackEmail?: string }) {
  const { session, completeOnboarding } = useAuth();
  const { lang, t } = useLang();
  const email = session?.user.email ?? fallbackEmail;
  const name = socialName(session?.user.user_metadata);
  const spam = (s: string) => spamReason(s, lang);
  const [nick, setNick] = useState(() => suggestNickname({ email, name }, { spam }));
  const touched = useRef(false);
  const tried = useRef(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // 세션이 늦게 들어와 이메일·이름을 뒤늦게 알게 되면 (사용자가 안 고쳤을 때만) 추천을 다시 만든다
  useEffect(() => {
    if (!touched.current) setNick(suggestNickname({ email, name }, { spam: (s) => spamReason(s, lang) }));
  }, [email, name, lang]);

  async function submit() {
    setBusy(true);
    setErr('');
    const problem = nicknameProblem(nick, spam);
    if (problem) {
      setErr(problem === 'len' ? t('authErr.nickLen') : (spam(nick.trim()) ?? t('authErr.nickLen')));
      setBusy(false);
      return;
    }
    const optional = takePendingOptional();
    try {
      await completeOnboarding(nick.trim(), optional);
      track('sign_up_confirmed');
      onDone();
    } catch (e) {
      savePendingOptional(optional);
      const msg = e instanceof Error ? e.message : t('auth.failed');
      setErr(msg);
      // 이미 쓰는 닉네임이면 숫자를 붙인 새 추천을 채워 준다
      tried.current.add(nick.trim().toLowerCase());
      if (msg === t('authErr.nickTaken')) {
        setNick(suggestNickname({ email, name: nick }, { spam, taken: (n) => tried.current.has(n.toLowerCase()) }));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <p className="text-[15px] leading-relaxed text-ink-3 sm:text-[13px]">{t('auth.nickSub')}</p>
      <Field label={t('auth.nick')} hint={t('auth.nickHintMe')}>
        <Input
          required
          minLength={2}
          maxLength={16}
          autoComplete="nickname"
          value={nick}
          onChange={(e) => {
            touched.current = true;
            setNick(e.target.value);
          }}
        />
      </Field>
      {err && <Note tone="error">{err}</Note>}
      <Button type="submit" disabled={busy || nick.trim().length < 2} className="w-full">
        {busy ? t('common.saving') : t('auth.start')}
      </Button>
    </form>
  );
}

function KakaoIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden>
      <path
        fill="#191919"
        d="M12 3C6.48 3 2 6.58 2 11c0 2.85 1.86 5.35 4.66 6.77l-.95 3.5c-.08.3.26.54.52.37l4.17-2.77c.53.07 1.07.13 1.6.13 5.52 0 10-3.58 10-8S17.52 3 12 3z"
      />
    </svg>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden>
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
    </svg>
  );
}

const socialBtn =
  'inline-flex h-11 w-full items-center justify-center gap-2 rounded-ctl text-[15px] font-semibold whitespace-nowrap transition active:translate-y-px disabled:pointer-events-none disabled:opacity-40 sm:h-10';

/** 로그인·가입 한 창. initial 'in'·'up' 은 같은 처음 화면(가입 화면은 따로 없다), 'reset' 은 비밀번호 재설정 링크로 들어온 경우 */
export function AuthForm({ onClose, initial = 'in' }: { onClose: () => void; initial?: 'in' | 'up' | 'reset' }) {
  const { signIn, sendEmailCode, verifyEmailCode, signInWithProvider, sendReset, updatePassword, verifyCode } = useAuth();
  const { t } = useLang();
  const [step, setStep] = useState<AuthStep>(initial === 'reset' ? 'reset' : 'start');
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [news, setNews] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [providers, setProviders] = useState<SocialProvider[]>(() => enabledProviders(import.meta.env.VITE_AUTH_PROVIDERS, isNative()));
  // Supabase 에서 켜 둔 소셜 로그인을 읽어 버튼을 보인다 (실패하면 설정값만)
  useEffect(() => {
    if (isNative()) return;
    const url = import.meta.env.VITE_SUPABASE_URL;
    const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
    if (!url || !key) return;
    let alive = true;
    fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !d) return;
        const on = providersFromSettings(d.external, false);
        setProviders(on);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // 시트가 열려 있는 동안은 AuthBar 의 닉네임 창이 따로 뜨지 않는다. 닉네임을 정하다 닫으면 다시 띄우지 않는다
  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  });
  useEffect(() => {
    setSheet({ formOpen: true });
    return () => setSheet({ formOpen: false, ...(stepRef.current === 'nickname' ? { dismissed: true } : {}) });
  }, []);

  const send = (ev: AuthEvent) => {
    const next = nextStep(step, ev);
    setErr('');
    setInfo('');
    if (next === 'close') onClose();
    else setStep(next);
  };

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setErr('');
    setInfo('');
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof Error ? e.message : t('auth.failed'));
    } finally {
      setBusy(false);
    }
  }

  const social = (p: SocialProvider) =>
    run(async () => {
      savePendingOptional({ [NEWS_KEY]: news });
      track('login_social', { provider: p });
      await signInWithProvider(p);
    });

  const titles: Record<AuthStep, string> = {
    start: t('auth.title.start'),
    otp: t('auth.title.sent'),
    password: t('auth.title.in'),
    forgot: t('auth.title.forgot'),
    forgot_sent: t('auth.title.sent'),
    reset: t('auth.title.reset'),
    nickname: t('auth.title.nick'),
  };

  return (
    <div className="p-6">
      {/* 시트가 스크롤돼도 제목·닫기는 위에 붙어 있다 (pb-3 + mb-3 = 원래 간격 24px) */}
      <div className="sticky top-0 z-10 -mx-6 -mt-6 mb-3 flex items-center justify-between gap-3 bg-surface px-6 pt-6 pb-3">
        <h2 className="text-[20px] font-bold tracking-tight">{titles[step]}</h2>
        <CloseButton onClick={onClose} />
      </div>
      {step === 'start' && <p className="-mt-3 mb-5 text-[15px] leading-relaxed text-ink-3 sm:text-[13px]">{t('auth.startSub')}</p>}

      {(step === 'otp' || step === 'forgot_sent') && (
        <div className="space-y-4">
          <div className="grid size-12 place-items-center rounded-box bg-accent text-on-accent">
            <EnvelopeSimple size={24} weight="bold" />
          </div>
          <p className="text-[15px] leading-relaxed text-ink-2">
            <strong className="text-ink">{email}</strong>
            {t('auth.sentTo')} {step === 'otp' ? t('auth.sentCode') : t('auth.sentReset')}
          </p>
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                if (step === 'otp') {
                  const { needsNickname } = await verifyEmailCode(email, code);
                  track('login_code', { is_new: needsNickname });
                  send({ type: 'otpVerified', needsNickname });
                } else {
                  await verifyCode(email, code, 'recovery');
                  track('password_reset_code');
                  send({ type: 'recoveryVerified' });
                }
              });
            }}
          >
            <Field label={step === 'otp' ? t('auth.codeLabel') : t('auth.code')} hint={step === 'otp' ? undefined : t('auth.codeHint')}>
              <div className="flex gap-2">
                <Input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={10}
                  placeholder="000000"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="num text-[20px]! tracking-[0.2em]"
                />
                <Button type="submit" disabled={busy || code.replace(/\D/g, '').length < 6}>
                  {t('auth.confirm')}
                </Button>
              </div>
            </Field>
          </form>
          <p className="text-[15px] leading-relaxed text-ink-3 sm:text-[13px]">{t('auth.spam')}</p>
          {info && <Note tone="ok">{info}</Note>}
          {err && <Note tone="error">{err}</Note>}
          <div className="flex flex-wrap gap-2">
            <Button
              tone="quiet"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  if (step === 'otp') await sendEmailCode(email);
                  else await sendReset(email);
                  setInfo(t('auth.resent'));
                })
              }
            >
              {busy ? t('common.sending') : t('auth.resend')}
            </Button>
            <Button
              tone="quiet"
              onClick={() => {
                setCode('');
                send({ type: 'back' });
              }}
            >
              {step === 'otp' ? t('auth.otherEmail') : t('auth.toLogin')}
            </Button>
          </div>
        </div>
      )}

      {step === 'nickname' && <OnboardingForm onDone={() => send({ type: 'nicknameSaved' })} fallbackEmail={email} />}

      {step === 'reset' && (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              if (password.length < 8) throw new Error(t('auth.pw8'));
              await updatePassword(password);
              send({ type: 'resetDone' });
            });
          }}
        >
          <Field label={t('auth.newPw')} hint={t('auth.pwHint')}>
            <Input type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          {err && <Note tone="error">{err}</Note>}
          <Button type="submit" disabled={busy} className="w-full">
            {busy ? t('common.saving') : t('auth.savePw')}
          </Button>
        </form>
      )}

      {step === 'forgot' && (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await sendReset(email.trim());
              send({ type: 'forgotSent' });
            });
          }}
        >
          <p className="text-[15px] leading-relaxed text-ink-2">{t('auth.forgotText')}</p>
          <Field label={t('auth.email')}>
            <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          {err && <Note tone="error">{err}</Note>}
          <Button type="submit" disabled={busy} className="w-full">
            {busy ? t('common.sending') : t('auth.getLink')}
          </Button>
          <button type="button" onClick={() => send({ type: 'back' })} className="min-h-11 w-full text-center text-[15px] text-ink-3 hover:text-ink">
            {t('auth.backToLogin')}
          </button>
        </form>
      )}

      {step === 'password' && (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await signIn(email.trim(), password);
              // 동의 기록이 없는 옛 계정이면 닫힌 뒤 AuthBar 가 닉네임 정하기를 띄운다
              send({ type: 'passwordSignedIn', needsNickname: false });
            });
          }}
        >
          <Field label={t('auth.email')}>
            <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label={t('auth.password')}>
            <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          {err && <Note tone="error">{err}</Note>}
          <Button type="submit" disabled={busy} className="w-full">
            {busy ? t('common.processing') : t('auth.login')}
          </Button>
          <div className="flex items-center justify-between gap-4 text-[15px]">
            <button
              type="button"
              onClick={() => send({ type: 'back' })}
              className="min-h-11 font-semibold whitespace-nowrap text-ink underline underline-offset-4"
            >
              {t('auth.useCode')}
            </button>
            <button type="button" onClick={() => send({ type: 'forgot' })} className="min-h-11 whitespace-nowrap text-ink-3 hover:text-ink">
              {t('auth.forgot')}
            </button>
          </div>
        </form>
      )}

      {step === 'start' && (
        <div className="space-y-4">
          {providers.length > 0 && (
            <>
              <div className="space-y-2">
                {providers.includes('kakao') && (
                  <button type="button" disabled={busy} onClick={() => social('kakao')} className={`${socialBtn} bg-[#FEE500] text-[#191919] hover:brightness-95`}>
                    <KakaoIcon />
                    {t('auth.kakao')}
                  </button>
                )}
                {providers.includes('google') && (
                  <button type="button" disabled={busy} onClick={() => social('google')} className={`${socialBtn} border border-line bg-surface text-ink hover:bg-sunken`}>
                    <GoogleIcon />
                    {t('auth.google')}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-3 text-[13px] text-ink-3" role="separator">
                <span className="h-px flex-1 bg-line" />
                {t('auth.or')}
                <span className="h-px flex-1 bg-line" />
              </div>
            </>
          )}
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const addr = email.trim();
                await sendEmailCode(addr);
                savePendingOptional({ [NEWS_KEY]: news });
                track('login_code_sent');
                setEmail(addr);
                setCode('');
                send({ type: 'emailSubmitted' });
              });
            }}
          >
            <Field label={t('auth.email')}>
              <Input type="email" autoComplete="email" required placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            {err && <Note tone="error">{err}</Note>}
            <Button type="submit" disabled={busy || !email.trim()} className="w-full">
              {busy ? t('common.sending') : t('auth.continue')}
            </Button>
          </form>
          <button
            type="button"
            onClick={() => send({ type: 'usePassword' })}
            className="-my-1 block min-h-11 w-full text-center text-[15px] text-ink-3 underline underline-offset-4 hover:text-ink sm:text-[13px]"
          >
            {t('auth.usePassword')}
          </button>
          <SignupNotice news={news} onNews={setNews} />
        </div>
      )}
    </div>
  );
}

