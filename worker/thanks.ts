/**
 * POST /api/admin/thanks-mail  body {"id":"<후원자 uuid>"}  → 후원 감사 메일 한 통 (관리 화면 '후원자' 탭이 부른다)
 *  - 관리자만: Authorization: Bearer <Supabase 사용자 access token> 으로 rpc/is_admin 이 true 일 때만 (worker/gaRoute.ts 의 isAdmin).
 *  - Supabase 는 공개 키(PUBLIC_SB) + 그 관리자 토큰으로만 부른다 — 서비스 키를 사이트 함수에 넣지 않는다.
 *    대상 주소·언어는 DB(rpc admin_thanks_claim_mail, 0030)가 정하고 같은 주소 중복을 막는다(thanks_mail_log 선점).
 *  - 발송은 알림 메일(worker/alerts/email.ts)과 같은 Resend · 같은 발신 주소(FROM_ADDRESS). RESEND_API_KEY 는 Pages 비밀값(없으면 'unconfigured').
 *  - 응답 {ok, status: sent|already|no_target|unconfigured|failed, message?} — HTTP 200. 인증 실패만 401/403(관리자 확인을 키 확인보다 먼저).
 *  - 로그·응답에 키·주소 전체를 남기지 않는다. 실패하면 선점을 풀어(p_release) 다시 보낼 수 있게 한다.
 */
import { FROM_ADDRESS } from './alerts/email';
import { maskEmail } from './alerts/due';
import { PUBLIC_SB, isAdmin } from './gaRoute';

export interface ThanksEnv {
  RESEND_API_KEY?: string;
  /** 기본 https://marathon82.com */
  SITE_ORIGIN?: string;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;
const netFetch: FetchFn = (input, init) => fetch(input, init);

// 알림 메일(worker/alerts/email.ts)의 RESEND_URL 과 같은 값 (그쪽은 export 하지 않아 출처를 밝히고 같은 값으로 둔다)
const RESEND_URL = 'https://api.resend.com/emails';
const DEFAULT_ORIGIN = 'https://marathon82.com';

export type ThanksMailStatus = 'sent' | 'already' | 'no_target' | 'unconfigured' | 'failed';
export interface ThanksMailBody {
  ok: boolean;
  status: ThanksMailStatus;
  message?: string;
}

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
  });
const done = (status: ThanksMailStatus, message?: string) => reply({ ok: status === 'sent', status, ...(message ? { message } : {}) } satisfies ThanksMailBody);
const fail = (code: string, message: string, status: number) => reply({ ok: false, status: 'failed', error: code, message }, status);

// ── 메일 문안 ────────────────────────────────────────────────────────────────────────────────
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const L = {
  ko: {
    brand: '마라톤82',
    subject: '[마라톤82] 후원해 주셔서 고맙습니다',
    hello: (n: string) => `${n} 님, 안녕하세요.`,
    body1: '마라톤82를 후원해 주셔서 정말 고맙습니다. 보내 주신 마음은 대회 정보를 더 빠르고 정확하게 채우는 데 쓰겠습니다.',
    body2: '남겨 주신 닉네임은 명예의 전당에 올려 두었어요. 아래 주소에서 보실 수 있습니다.',
    link: '명예의 전당 보기',
    info: '이 메일은 후원에 대한 감사 인사로 한 번만 보내 드리며, 광고가 아닙니다. 보내기 전용 주소라 답장은 받지 않습니다.',
  },
  en: {
    brand: 'Marathon82',
    subject: '[Marathon82] Thank you for your support',
    hello: (n: string) => `Hello ${n},`,
    body1: 'Thank you so much for supporting Marathon82. Your support helps us keep race information faster and more accurate.',
    body2: 'We have added your nickname to our Hall of Fame. You can see it at the address below.',
    link: 'View the Hall of Fame',
    info: 'This is a one-time thank-you note for your support, not an advertisement. This address does not receive replies.',
  },
} as const;

export interface RenderedThanks {
  subject: string;
  html: string;
  text: string;
  from: string;
  url: string;
}

/** 감사 메일 본문 (순수 함수). lang 이 'en' 이 아니면 한국어. 명예의 전당 링크는 /thanks · /en/thanks */
export function renderThanksEmail(nick: string, lang: string, origin = DEFAULT_ORIGIN): RenderedThanks {
  const t = L[lang === 'en' ? 'en' : 'ko'];
  const url = `${origin.replace(/\/+$/, '')}${lang === 'en' ? '/en' : ''}/thanks`;
  const name = nick.trim() || (lang === 'en' ? 'there' : '후원자');
  const text = [t.hello(name), '', t.body1, '', t.body2, `${t.link}: ${url}`, '', t.info].join('\n');
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#ffffff;font-family:-apple-system,'Segoe UI',Roboto,'Apple SD Gothic Neo','Noto Sans KR',sans-serif;color:#111">
<table role="presentation" width="100%" style="max-width:560px;margin:0 auto"><tr><td>
<div style="font-size:15px;font-weight:700;color:#111">${esc(t.brand)}</div>
<p style="font-size:17px;font-weight:700;margin:18px 0 8px">${esc(t.hello(name))}</p>
<p style="font-size:15px;line-height:1.7;margin:0 0 12px">${esc(t.body1)}</p>
<p style="font-size:15px;line-height:1.7;margin:0 0 16px">${esc(t.body2)}</p>
<p style="margin:0 0 24px"><a href="${esc(url)}" style="font-size:15px;color:#0b57d0">${esc(t.link)}</a></p>
<p style="font-size:12px;line-height:1.6;color:#666;margin:0;border-top:1px solid #e5e5e5;padding-top:12px">${esc(t.info)}</p>
</td></tr></table></body></html>`;
  return { subject: t.subject, html, text, from: `${t.brand} <${FROM_ADDRESS}>`, url };
}

// ── Supabase rpc (그 관리자의 토큰으로) ─────────────────────────────────────────────────────────
async function rpc(fetchFn: FetchFn, token: string, name: string, args: Record<string, unknown>): Promise<unknown> {
  const res = await fetchFn(`${PUBLIC_SB.url.replace(/\/+$/, '')}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: PUBLIC_SB.key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`rpc ${name} ${res.status}`);
  return res.json().catch(() => null);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function thanksMailRoute(req: Request, env: ThanksEnv, fetchFn: FetchFn = netFetch): Promise<Response> {
  if (req.method !== 'POST') return fail('method', 'POST 만 받습니다.', 405);
  const token = (req.headers.get('Authorization') ?? '').match(/^Bearer\s+(\S{1,4096})$/i)?.[1];
  if (!token) return fail('forbidden', '관리자만 쓸 수 있습니다.', 403);
  const admin = await isAdmin(PUBLIC_SB.url, PUBLIC_SB.key, token, fetchFn);
  if (admin === null) return fail('auth_unavailable', '관리자 확인(Supabase)에 실패했습니다. 잠시 뒤 다시 시도해 주세요.', 502);
  if (!admin) return fail('forbidden', '관리자만 쓸 수 있습니다.', 403);

  let id = '';
  try {
    const b = (await req.json()) as { id?: unknown };
    id = typeof b?.id === 'string' ? b.id : '';
  } catch {
    id = '';
  }
  if (!UUID.test(id)) return fail('bad_id', '후원자 id 가 올바르지 않습니다.', 400);

  // 1) 대상 주소·언어 정하고 선점 (같은 주소에 두 번 안 가게)
  let claim: { status?: string; email?: string; lang?: string; name?: string } | null;
  try {
    claim = (await rpc(fetchFn, token, 'admin_thanks_claim_mail', { p_id: id })) as typeof claim;
  } catch (e) {
    console.error('thanks: claim', e instanceof Error ? e.message : typeof e);
    return done('failed', '메일 대상을 정하지 못했습니다. 0030 이 DB 에 적용됐는지 확인해 주세요.');
  }
  if (claim?.status === 'already') return done('already');
  if (claim?.status !== 'claimed' || typeof claim.email !== 'string' || !claim.email) return done('no_target');
  const to = claim.email;
  const lang = claim.lang === 'en' ? 'en' : 'ko';

  const release = async (status: 'failed' | 'skipped') => {
    try {
      await rpc(fetchFn, token, 'admin_thanks_mail_result', { p_id: id, p_status: status, p_release: true });
    } catch (e) {
      console.error('thanks: release', e instanceof Error ? e.message : typeof e);
    }
  };

  // 2) 키가 없으면 선점을 풀고 알린다 (등록은 이미 됨)
  const key = env.RESEND_API_KEY?.trim();
  if (!key) {
    await release('skipped');
    return done('unconfigured');
  }

  // 3) 발송
  const mail = renderThanksEmail(typeof claim.name === 'string' ? claim.name : '', lang, env.SITE_ORIGIN?.trim() || DEFAULT_ORIGIN);
  let res: Response;
  try {
    res = await fetchFn(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `thanks-${id}` },
      body: JSON.stringify({ from: mail.from, to: [to], subject: mail.subject, html: mail.html, text: mail.text, tags: [{ name: 'type', value: 'thanks' }] }),
    });
  } catch (e) {
    console.error('thanks: send network', e instanceof Error ? e.name : typeof e);
    await release('failed');
    return done('failed', '메일 서버에 연결하지 못했습니다.');
  }
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { name?: string };
    console.error('thanks: send', res.status, String(j.name ?? '').slice(0, 60), maskEmail(to));
    await release('failed');
    return done('failed', `메일 발송이 거절되었습니다. (상태 ${res.status})`);
  }
  try {
    await rpc(fetchFn, token, 'admin_thanks_mail_result', { p_id: id, p_status: 'sent', p_release: false });
  } catch (e) {
    // 보냈는데 기록만 실패 — 선점(로그)은 그대로 둬서 다시 보내지 않는다
    console.error('thanks: mark', e instanceof Error ? e.message : typeof e);
  }
  return done('sent');
}
