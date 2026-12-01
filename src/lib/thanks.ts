/**
 * 명예의 전당·후원자 관리 (0030): 공개 명단(닉네임만) · 관리자 후원자 목록·추가·숨기기·삭제 · 감사 메일 보내기.
 * 개발 서버에서 주소에 ?tmock 이 있으면 서버 대신 src/dev/thanksMock.ts 의 가짜 값 (?tmock=empty 는 0명).
 * 가짜 갈래는 모두 'import.meta.env.DEV && …' 안에서만 import 한다 — 빌드에서는 DEV 가 false 로 바뀌어 호출·import 가 통째로 빠진다.
 * 이 파일은 node 에서도 import 된다(scripts/thanks-test.mjs): 최상위에서 window 를 만지지 않고 import.meta.env.DEV 는 vite 가 빌드에서 false 로 바꿔 가짜 갈래가 통째로 빠진다(node 테스트는 define 으로 넣는다).
 */
import { supabase } from './supabase';

export const THANKS_PATH = '/thanks';

const RE = /^(?:\/en)?\/thanks\/?$/;
/** '/thanks', '/en/thanks' (끝 슬래시 허용). /thanks/x 는 아니다 */
export const isThanksPath = (path: string): boolean => RE.test(path);

/** 개발 서버 + 주소에 ?tmock(값 아무거나). 배포 빌드에서는 항상 false */
export const thanksMockOn = (): boolean => !!import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('tmock');
const mockOn = thanksMockOn;

export type MailStatus = 'sent' | 'failed' | 'skipped';
export type Supporter = {
  id: string;
  displayName: string;
  email: string | null;
  memo: string | null;
  hidden: boolean;
  createdAt: string;
  mailedAt: string | null;
  mailStatus: MailStatus | null;
};
export type ThanksMailStatus = 'sent' | 'already' | 'no_target' | 'unconfigured' | 'failed';
export type ThanksMailResult = { status: ThanksMailStatus; message?: string };

export const NAME_MAX = 30;

/** 앞뒤 공백 제거 · 연속 공백 1칸 · 1~30자(글자 수). 그 밖(빈 값·너무 김·줄바꿈 등 제어문자)이면 '' */
export function normalizeSupporterName(s: string): string {
  const v = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (!v || [...v].length > NAME_MAX) return '';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(v)) return '';
  return v;
}

/** 이메일 모양만 느슨하게 (진짜 확인은 메일 발송 결과) */
export const looksLikeEmail = (s: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 254;

function sb() {
  if (!supabase) throw new Error('Supabase가 연결되지 않았습니다.');
  return supabase;
}

/** 0030 이 아직 DB 에 없을 때(함수 없음) 사람이 알아볼 문구로 */
export function thanksError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/could not find the function|does not exist|schema cache|PGRST202|42883/i.test(msg)) return '아직 DB 에 0030(후원자)이 적용되지 않았습니다.';
  return msg;
}

/** 공개 명단 — 표시 닉네임만 (숨긴 사람 제외) */
export async function fetchPublicSupporters(): Promise<string[]> {
  if (import.meta.env.DEV && mockOn()) return (await import('../dev/thanksMock')).mockPublic();
  const { data, error } = await sb().rpc('public_supporters');
  if (error) throw new Error(error.message);
  return ((data ?? []) as { display_name: string }[]).map((r) => r.display_name).filter((n) => typeof n === 'string' && n !== '');
}

type AdminRow = {
  id: string;
  display_name: string;
  email: string | null;
  memo: string | null;
  hidden: boolean;
  created_at: string;
  mailed_at: string | null;
  mail_status: string | null;
};

export async function fetchAdminSupporters(): Promise<Supporter[]> {
  if (import.meta.env.DEV && mockOn()) return (await import('../dev/thanksMock')).mockAdminList();
  const { data, error } = await sb().rpc('admin_supporters');
  if (error) throw new Error(error.message);
  return ((data ?? []) as AdminRow[]).map((r) => ({
    id: r.id,
    displayName: r.display_name,
    email: r.email,
    memo: r.memo,
    hidden: r.hidden,
    createdAt: r.created_at,
    mailedAt: r.mailed_at,
    mailStatus: r.mail_status === 'sent' || r.mail_status === 'failed' || r.mail_status === 'skipped' ? r.mail_status : null,
  }));
}

/** 등록. mailTarget = 감사 메일을 보낼 수 있는 사람(이메일이 있거나 닉네임이 회원과 정확히 같음) */
export async function addSupporter(name: string, email?: string, memo?: string): Promise<{ id: string; mailTarget: boolean }> {
  const nick = normalizeSupporterName(name);
  if (!nick) throw new Error(`표시 닉네임은 1~${NAME_MAX}자로 적어 주세요.`);
  const mail = (email ?? '').trim();
  if (mail && !looksLikeEmail(mail)) throw new Error('이메일 모양이 올바르지 않습니다.');
  if (import.meta.env.DEV && mockOn()) return (await import('../dev/thanksMock')).mockAdd(nick, mail, (memo ?? '').trim());
  const { data, error } = await sb().rpc('admin_add_supporter', { p_name: nick, p_email: mail || null, p_memo: (memo ?? '').trim() || null });
  if (error) throw new Error(error.message);
  const r = data as { id?: string; mail_target?: boolean } | null;
  if (!r?.id) throw new Error('등록 결과를 읽지 못했습니다.');
  return { id: r.id, mailTarget: r.mail_target === true };
}

export async function setSupporterHidden(id: string, hidden: boolean): Promise<void> {
  if (import.meta.env.DEV && mockOn()) return (await import('../dev/thanksMock')).mockHide(id, hidden);
  const { error } = await sb().rpc('admin_set_supporter_hidden', { p_id: id, p_hidden: hidden });
  if (error) throw new Error(error.message);
}

export async function deleteSupporter(id: string): Promise<void> {
  if (import.meta.env.DEV && mockOn()) return (await import('../dev/thanksMock')).mockDelete(id);
  const { error } = await sb().rpc('admin_delete_supporter', { p_id: id });
  if (error) throw new Error(error.message);
}

const MAIL_STATUSES: ThanksMailStatus[] = ['sent', 'already', 'no_target', 'unconfigured', 'failed'];

/** 감사 메일 보내기 (worker /api/admin/thanks-mail). 실패해도 던지지 않고 status 로 돌려준다 — 등록은 이미 끝난 뒤라서 */
export async function sendThanksMail(id: string): Promise<ThanksMailResult> {
  if (import.meta.env.DEV && mockOn()) return (await import('../dev/thanksMock')).mockSendMail(id);
  try {
    const { data } = await sb().auth.getSession();
    const token = data.session?.access_token;
    if (!token) return { status: 'failed', message: '로그인이 필요합니다.' };
    const res = await fetch('/api/admin/thanks-mail', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
      cache: 'no-store',
    });
    const body = (await res.json().catch(() => null)) as { status?: string; message?: string } | null;
    const status = body?.status as ThanksMailStatus | undefined;
    if (status && MAIL_STATUSES.includes(status)) return { status, message: typeof body?.message === 'string' ? body.message : undefined };
    return { status: 'failed', message: typeof body?.message === 'string' ? body.message : `메일 서버 응답을 읽지 못했습니다. (상태 ${res.status})` };
  } catch (e) {
    return { status: 'failed', message: e instanceof Error ? e.message : '메일 요청에 실패했습니다.' };
  }
}

/** 관리 화면에 보일 결과 문구 */
export function mailResultText(r: ThanksMailResult): string {
  switch (r.status) {
    case 'sent':
      return '감사 메일을 보냈습니다.';
    case 'already':
      return '이 주소에는 이미 감사 메일을 보내서 다시 보내지 않았습니다.';
    case 'no_target':
      return '메일을 보낼 주소가 없어 보내지 않았습니다.';
    case 'unconfigured':
      return '메일 발송 키(RESEND_API_KEY)가 사이트 서버에 없어 보내지 못했습니다. 등록은 되었습니다.';
    default:
      return `감사 메일 발송에 실패했습니다. 등록은 되었습니다.${r.message ? ` (${r.message})` : ''}`;
  }
}
