import { PRIVACY_PATH, TERMS_PATH, type CollectionItem } from '../lib/policy';
import { langPath, useLang, type Lang } from '../i18n';

/**
 * 로그인·가입 시트 맨 아래: 동의 한 줄 + 선택 체크 1개.
 * '계속하면 만 14세 이상이며 [이용약관]과 [개인정보 처리방침]에 동의하는 것으로 봅니다' — 체크박스 대신 고지로 받고,
 * 기록은 닉네임 정하기(completeOnboarding)에서 user_metadata(policy_version·agreed_at·age14·optional)로 남는다.
 */
export function SignupNotice({ news, onNews }: { news: boolean; onNews: (on: boolean) => void }) {
  const { lang, t } = useLang();
  const link = 'text-ink-2 underline underline-offset-2 hover:text-ink';
  return (
    <div className="space-y-1">
      <p className="text-[15px] leading-relaxed text-ink-3 sm:text-[13px]">
        {t('auth.agreePre')}
        <a href={langPath(TERMS_PATH, lang)} target="_blank" rel="noopener" className={link}>
          {t('auth.agreeTerms')}
        </a>
        {t('auth.agreeMid')}
        <a href={langPath(PRIVACY_PATH, lang)} target="_blank" rel="noopener" className={link}>
          {t('auth.agreePrivacy')}
        </a>
        {t('auth.agreePost')}
      </p>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px] text-ink-2 sm:text-[13px]">
        <input type="checkbox" checked={news} onChange={(e) => onNews(e.target.checked)} className="size-[18px] shrink-0 cursor-pointer" />
        <span>{t('auth.newsOpt')}</span>
      </label>
    </div>
  );
}

/** 고지 4항목(목적·항목·보유기간·거부 권리와 불이익) 표 */
export function CollectionTable({ item, lang }: { item: CollectionItem; lang: Lang }) {
  const { t } = useLang();
  const rows: [string, string][] = [
    [t('consent.purpose'), item.purpose[lang]],
    [t('consent.items'), item.items[lang]],
    [t('consent.retention'), item.retention[lang]],
    [t('consent.refusal'), item.refusal[lang]],
  ];
  return (
    <dl className="mt-1 divide-y divide-line rounded-ctl bg-sunken px-3 text-[15px] sm:text-[13px] leading-relaxed">
      {rows.map(([k, v]) => (
        <div key={k} className="py-2.5">
          <dt className="font-semibold text-ink">{k}</dt>
          <dd className="mt-0.5 text-ink-2">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
