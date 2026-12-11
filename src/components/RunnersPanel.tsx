/**
 * '러너' 창 (상단·휴대폰 메뉴 '러너', 주소 /runners?tab=…): 탭 3개 — 지역 / 완주 지도 / 랭킹.
 * 공개 설정(tab=settings)은 탭이 아니라 창 안의 한 화면 — 완주 지도·랭킹·내 정보에서 들어오고 '뒤로' 로 나간다.
 * App 이 <Panel> 안에 그린다(lazy). 탭을 바꾸면 주소의 ?tab= 만 바꾼다(히스토리 칸은 늘리지 않는다).
 */
import { useEffect, useState } from 'react';
import { ArrowLeft } from '@phosphor-icons/react';
import { useLang } from '../i18n';
import type { Race } from '../lib/types';
import { useAuth } from '../lib/auth';
import { setRunnersUser, type RunnersTab } from '../lib/runners';
import { CloseButton, Tabs } from './ui';
import RunnersRegion from './RunnersRegion';
import RunnersMap from './RunnersMap';
import RunnersRanking from './RunnersRanking';
import RankingSettings from './RankingSettings';

type MainTab = Exclude<RunnersTab, 'settings'>;

export default function RunnersPanel({
  races,
  onClose,
  onLogin,
  initialTab = 'region',
}: {
  races: Race[];
  onClose: () => void;
  onLogin: () => void;
  initialTab?: RunnersTab;
}) {
  const { t } = useLang();
  const { session } = useAuth();
  // 내 기록 캐시의 주인. 자식보다 먼저(렌더 중) 알려 둔다 — 계정이 바뀌면 내 기록 캐시만 비운다 (React state 아님)
  setRunnersUser(session?.user.id ?? null);
  const [tab, setTab] = useState<RunnersTab>(initialTab);
  // 공개 설정에서 '뒤로' 를 누르면 들어온 탭으로 (내 정보에서 바로 왔으면 완주 지도)
  const [back, setBack] = useState<MainTab>(initialTab === 'settings' ? 'map' : initialTab);
  const [seenInitial, setSeenInitial] = useState(initialTab);
  if (initialTab !== seenInitial) {
    // 창이 열린 채로 내 정보 바로가기를 다시 누른 경우
    setSeenInitial(initialTab);
    setTab(initialTab);
  }

  useEffect(() => {
    const u = new URL(location.href);
    if (u.searchParams.get('tab') === tab) return;
    u.searchParams.set('tab', tab);
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  }, [tab]);

  const go = (next: RunnersTab) => {
    if (next === 'settings' && tab !== 'settings') setBack(tab as MainTab);
    setTab(next);
  };

  return (
    <div className="pb-10">
      <div className="sticky top-0 z-10 bg-surface">
        <div className="flex items-center justify-between gap-3 px-4 pt-5 pb-2 sm:px-7 sm:pt-6">
          <h2 className="text-[20px] font-bold tracking-tight">{t('runners.title')}</h2>
          <CloseButton onClick={onClose} />
        </div>
        {tab !== 'settings' && (
          <Tabs<MainTab>
            value={tab}
            onChange={go}
            items={[
              ['region', t('runners.tab.region')],
              ['map', t('runners.tab.map')],
              ['rank', t('runners.tab.rank')],
            ]}
          />
        )}
      </div>
      <div className="px-4 pt-5 sm:px-7">
        {tab === 'settings' ? (
          <div className="space-y-5">
            <button
              type="button"
              onClick={() => setTab(back)}
              className="-ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-ctl px-2 text-[15px] font-semibold text-ink-2 hover:bg-sunken hover:text-ink"
            >
              <ArrowLeft size={16} aria-hidden />
              {t(back === 'rank' ? 'runners.tab.rank' : back === 'region' ? 'runners.tab.region' : 'runners.tab.map')}
            </button>
            <RankingSettings races={races} onLogin={onLogin} />
          </div>
        ) : tab === 'region' ? (
          <RunnersRegion />
        ) : tab === 'map' ? (
          <RunnersMap races={races} onLogin={onLogin} onTab={go} />
        ) : (
          <RunnersRanking races={races} onTab={go} />
        )}
      </div>
    </div>
  );
}
