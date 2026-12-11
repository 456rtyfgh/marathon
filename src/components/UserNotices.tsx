import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { Button, CloseButton, Panel } from './ui';

type Notice = { id: number; title: string; body: string; link: string | null };

/**
 * 운영자가 회원 한 사람에게 남긴 안내(user_notices). 로그인한 채로 사이트에 들어오면 안 읽은 것을 하나씩 띄운다.
 * [확인]을 누르면 읽음 처리 → 다시 뜨지 않는다. 다른 창(정책 안내·닉네임 정하기 등)이 열려 있으면 기다린다(blocked).
 */
export default function UserNotices({ userId, blocked }: { userId: string; blocked: boolean }) {
  const [list, setList] = useState<Notice[]>([]);
  useEffect(() => {
    let alive = true;
    supabase
      ?.rpc('my_notices')
      .then(({ data }) => {
        if (alive && Array.isArray(data)) setList(data as Notice[]);
      });
    return () => {
      alive = false;
    };
  }, [userId]);

  const cur = list[0];
  const done = () => {
    if (!cur) return;
    void supabase?.rpc('read_notice', { p_id: cur.id });
    setList((l) => l.slice(1));
  };
  if (!cur) return null;
  return (
    <Panel open={!blocked} onClose={done} label={cur.title} variant="sheet">
      <div className="space-y-4 p-6">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-[20px] font-bold tracking-tight">{cur.title}</h2>
          <CloseButton onClick={done} />
        </div>
        <p className="max-w-[60ch] text-[15px] leading-relaxed whitespace-pre-wrap text-ink-2">{cur.body}</p>
        <div className="flex flex-wrap gap-2">
          {cur.link && (
            <Button
              tone="quiet"
              onClick={() => {
                const link = cur.link!;
                done();
                location.href = link;
              }}
            >
              바로 보기
            </Button>
          )}
          <Button onClick={done}>확인</Button>
        </div>
      </div>
    </Panel>
  );
}
