/**
 * 명예의 전당·관리자 후원자 탭 미리보기용 가짜 값 (개발 서버 전용 — lib/thanks.ts 가 import.meta.env.DEV 안에서만 불러서 배포 빌드에는 안 들어간다).
 * 주소에 ?tmock → 후원자 여럿 · ?tmock=empty → 0명. 관리 화면에서 추가·숨기기·삭제는 이 파일 안 메모리에서만 바뀐다(새로고침하면 처음으로).
 * 이메일은 example.com 가짜 주소만 쓴다. 실제 메일은 절대 안 나간다.
 */
import type { Supporter, ThanksMailResult } from '../lib/thanks';

const NAMES = ['달리는곰', '새벽러너', '봄바람', 'hana_run', '마라토너민수', 'Sunny', '한강러너', '느린거북', 'june', '서브4가목표'];

const empty = (): boolean => typeof location !== 'undefined' && new URLSearchParams(location.search).get('tmock') === 'empty';

let rows: Supporter[] | null = null;
const state = (): Supporter[] => {
  if (rows) return rows;
  rows = empty()
    ? []
    : NAMES.map((n, i) => ({
        id: `mock-${i + 1}`,
        displayName: n,
        email: i % 3 === 0 ? `mock${i + 1}@example.com` : null,
        memo: i % 4 === 0 ? '카카오페이 메모에 닉네임 적어 주심' : null,
        hidden: i === 8,
        createdAt: new Date(Date.UTC(2026, 11, 1 - i, 3, 0, 0)).toISOString(),
        mailedAt: i % 3 === 0 ? new Date(Date.UTC(2026, 11, 1 - i, 3, 5, 0)).toISOString() : null,
        mailStatus: i % 3 === 0 ? ('sent' as const) : null,
      }));
  return rows;
};

const wait = () => new Promise<void>((r) => setTimeout(r, 120));

export async function mockPublic(): Promise<string[]> {
  await wait();
  return state()
    .filter((r) => !r.hidden)
    .map((r) => r.displayName)
    .sort((a, b) => a.localeCompare(b, 'ko'));
}

export async function mockAdminList(): Promise<Supporter[]> {
  await wait();
  return [...state()];
}

export async function mockAdd(name: string, email: string, memo: string): Promise<{ id: string; mailTarget: boolean }> {
  await wait();
  const id = `mock-new-${Date.now()}`;
  const list = state();
  // 닉네임이 가짜 회원 '봄바람' 과 같으면 회원 메일 대상처럼 군다
  const mailTarget = !!email || name === '봄바람';
  list.unshift({ id, displayName: name, email: email ? email.toLowerCase() : null, memo: memo || null, hidden: false, createdAt: new Date().toISOString(), mailedAt: null, mailStatus: null });
  return { id, mailTarget };
}

export async function mockHide(id: string, hidden: boolean): Promise<void> {
  await wait();
  const r = state().find((x) => x.id === id);
  if (r) r.hidden = hidden;
}

export async function mockDelete(id: string): Promise<void> {
  await wait();
  rows = state().filter((x) => x.id !== id);
}

const sentTo = new Set<string>();
export async function mockSendMail(id: string): Promise<ThanksMailResult> {
  await wait();
  const r = state().find((x) => x.id === id);
  if (!r) return { status: 'failed', message: '등록을 찾지 못했습니다.' };
  const key = (r.email ?? (r.displayName === '봄바람' ? 'member@example.com' : '')).toLowerCase();
  if (!key) return { status: 'no_target' };
  if (sentTo.has(key) || r.mailStatus === 'sent') return { status: 'already' };
  sentTo.add(key);
  r.mailedAt = new Date().toISOString();
  r.mailStatus = 'sent';
  return { status: 'sent' };
}
