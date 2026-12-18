/**
 * 개발 서버 전용 후원자 화면 미리보기 (thanks-preview.html). 로그인·App 연결 없이 스크린샷을 찍으려고 같은 Panel 안에 화면을 직접 띄운다.
 *  ?view=thanks(기본, 명예의 전당) | admin(관리 화면 '후원자' 탭)  ·  ?tmock / ?tmock=empty(가짜 데이터, 0명)  ·  ?lang=en
 * 언어는 주소(?lang=en)로만 정한다 — applyLang·localStorage 를 쓰지 않는다.
 */
import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import { LangProvider } from '../i18n';
import { Panel } from '../components/ui';
import { ThanksPanel } from '../components/ThanksPanel';
import { AdminThanks } from '../components/AdminThanks';

export default function Preview({ view }: { view: string }) {
  const body: ReactNode =
    view === 'admin' ? (
      <div className="px-5 pt-4 pb-10 sm:px-7">
        <h2 className="text-[26px] leading-tight font-extrabold tracking-tight">관리</h2>
        <div className="mt-4">
          <AdminThanks />
        </div>
      </div>
    ) : (
      <ThanksPanel onClose={() => {}} />
    );
  return (
    <Panel open onClose={() => {}} label={view === 'admin' ? '관리' : 'Hall of Fame'}>
      {body}
    </Panel>
  );
}

if (import.meta.env.DEV) {
  const q = new URLSearchParams(location.search);
  const lang = q.get('lang') === 'en' ? 'en' : 'ko';
  document.documentElement.lang = lang;
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <LangProvider initial={lang}>
        <Preview view={q.get('view') ?? 'thanks'} />
      </LangProvider>
    </StrictMode>,
  );
}
