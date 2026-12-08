/**
 * 일정 발표·변경 알림 (알림 종류 'schedule'). DB 규칙은 supabase/migrations/0032_schedule_alert.sql:
 *  - races 의 대회일·접수일·신뢰도가 바뀌면 트리거가 race_changes 에 기록
 *  - automation_schedule_changes(channel) → 보낼 변경 + 받을 사람(구독자 ∪ 저장한 회원, 이메일 기준 한 명 한 줄, 이미 보낸 사람 제외)
 *  - automation_schedule_mark(channel) → alert_send_log(kind 'schedule') 기록, 메일이 전원에게 나가면 notified_at
 * 예약 워커(worker/cron.ts)가 날짜 알림과 같은 시각(08:00·12:17 KST)에 부른다. 메일 → 푸시 순서, 서로 실패해도 영향 없음.
 * 비밀값은 env 이름만 (SUPABASE_SECRET_KEY · AUTOMATION_KEY · RESEND_API_KEY · VAPID_*). 로그에 키·주소 전체를 남기지 않는다.
 */
import { maskEmail, missingEnv, type AlertLang, type AlertsDeps, type AlertsEnv } from './due.ts';
import {
  DEFAULT_ORIGIN,
  detailUrl,
  esc,
  fmtDateLong,
  resendPost,
  safeUrl,
  sha256Hex,
  unsubscribeUrl,
  type EmailEnv,
  type RenderedEmail,
} from './email.ts';
import { supabasePushStore, type PushStore } from './pushAlerts.ts';
import { sendPush, type PushPayload, type SendOptions, type VapidEnv } from './push.ts';

export type ScheduleField = 'race_date' | 'date_confidence' | 'entry_opens' | 'entry_closes' | 'entry_confidence';
export type Confidence = 'confirmed' | 'expected' | 'tbc';

export interface ScheduleChange {
  field: ScheduleField | string;
  old_value: string | null;
  new_value: string | null;
}
export interface ScheduleRecipient {
  email: string;
  user_id: string | null;
  lang: AlertLang;
  unsubscribe_tokens: string[];
}
export interface ScheduleRace {
  race_id: string;
  name_ko: string;
  name_en: string | null;
  city_ko: string | null;
  country_ko: string | null;
  official_url: string | null;
  race_date: string | null;
  date_confidence: Confidence | string;
  entry_opens: string | null;
  entry_closes: string | null;
  entry_confidence: Confidence | string;
  change_ids: number[];
  changes: ScheduleChange[];
  recipients: ScheduleRecipient[];
}
export interface ScheduleBatch {
  date: string;
  channel?: 'email' | 'push';
  /** 오늘(KST) 이 채널로 이미 보낸 통 수 (날짜 알림과 하루 한도를 같이 쓴다) */
  sent_today?: number;
  races: ScheduleRace[];
}
export interface ScheduleMark {
  email: string;
  race_id: string;
  change_ids: number[];
  status: 'sent' | 'failed';
  message_id?: string | null;
}

export type ScheduleEnv = AlertsEnv & Partial<Pick<EmailEnv, 'RESEND_API_KEY' | 'SITE_ORIGIN' | 'ALERT_DAILY_LIMIT'>> & Partial<VapidEnv>;
export type ScheduleDeps = AlertsDeps & { store?: PushStore; push?: SendOptions; gapMs?: number; limit?: number };

// ── DB ──────────────────────────────────────────────────────────────────────────────────────
function sbHeaders(env: AlertsEnv): Record<string, string> {
  const k = env.SUPABASE_SECRET_KEY.trim();
  const h: Record<string, string> = { apikey: k, 'Content-Type': 'application/json' };
  if (k.startsWith('eyJ')) h.Authorization = `Bearer ${k}`;
  return h;
}

async function rpc<T>(env: AlertsEnv, fn: string, body: unknown, deps: AlertsDeps): Promise<T> {
  const f = deps.fetch ?? fetch;
  const r = await f(`${env.SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: sbHeaders(env),
    body: JSON.stringify(body),
  });
  // 응답 본문은 PostgREST 오류 문구(키 없음) — 그래도 짧게
  if (!r.ok) throw new Error(`${fn}: HTTP ${r.status} ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return (await r.json()) as T;
}

export async function fetchScheduleChanges(env: AlertsEnv, channel: 'email' | 'push', limit = 50, deps: AlertsDeps = {}): Promise<ScheduleBatch> {
  const res = await rpc<ScheduleBatch>(env, 'automation_schedule_changes', { p_key: env.AUTOMATION_KEY, p_channel: channel, p_limit: limit }, deps);
  return { ...res, races: (res.races ?? []).map((r) => ({ ...r, changes: r.changes ?? [], recipients: r.recipients ?? [] })) };
}

export async function markSchedule(env: AlertsEnv, marks: ScheduleMark[], channel: 'email' | 'push', deps: AlertsDeps = {}): Promise<number> {
  if (!marks.length) return 0;
  return rpc<number>(env, 'automation_schedule_mark', { p_key: env.AUTOMATION_KEY, p_items: marks, p_channel: channel }, deps);
}

/** 받는 사람 중복 제거 (이메일 소문자·공백 제거 기준). user_id·토큰은 합친다 */
export function dedupeRecipients(list: ScheduleRecipient[]): ScheduleRecipient[] {
  const by = new Map<string, ScheduleRecipient>();
  for (const r of list) {
    const email = (r.email ?? '').trim().toLowerCase();
    if (!email) continue;
    const prev = by.get(email);
    if (!prev) {
      by.set(email, { ...r, email, unsubscribe_tokens: [...new Set(r.unsubscribe_tokens ?? [])] });
      continue;
    }
    prev.user_id = prev.user_id ?? r.user_id;
    prev.unsubscribe_tokens = [...new Set([...prev.unsubscribe_tokens, ...(r.unsubscribe_tokens ?? [])])];
  }
  return [...by.values()];
}

// ── 문안 ────────────────────────────────────────────────────────────────────────────────────
const L = {
  ko: {
    brand: '마라톤 캘린더',
    announced: '일정이 발표됐어요',
    updated: '일정이 바뀌었어요',
    intro: '알림을 신청하신(또는 저장하신) 대회의 일정 소식입니다.',
    raceDay: '대회일',
    opens: '접수 시작',
    closes: '접수 마감',
    none: '미정',
    conf: { confirmed: '확정', expected: '예정', tbc: '미정' } as Record<string, string>,
    entry: '공식 홈페이지 (접수)',
    detail: '마라톤 캘린더에서 보기',
    stop: '이 알림 그만 받기',
    check: '일정은 주최 측 사정으로 바뀔 수 있습니다. 접수 전 공식 홈페이지에서 꼭 확인해 주세요.',
    info: '이 메일은 회원님이 마라톤 캘린더(marathon82.com)에서 신청하거나 저장한 대회의 일정 알림으로, 광고가 없는 정보성 메일입니다. 보내기 전용 주소라 답장은 받지 않습니다.',
    tap: '눌러서 대회 정보를 확인하세요.',
  },
  en: {
    brand: 'Marathon Calendar',
    announced: 'Schedule announced',
    updated: 'Schedule updated',
    intro: 'News about the schedule of a race you follow.',
    raceDay: 'Race day',
    opens: 'Registration opens',
    closes: 'Registration closes',
    none: 'TBA',
    conf: { confirmed: 'confirmed', expected: 'expected', tbc: 'TBC' } as Record<string, string>,
    entry: 'Official site (registration)',
    detail: 'View on Marathon Calendar',
    stop: 'Stop these alerts',
    check: 'Dates can change at the organizer’s discretion. Please check the official site before you register.',
    info: 'This is an informational email (no ads) about a race you set alerts for or saved on Marathon Calendar (marathon82.com). This address does not receive replies.',
    tap: 'Tap to see the race.',
  },
};

const isDate = (v: string | null | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
const nameOf = (r: ScheduleRace, lang: AlertLang) => (lang === 'en' ? r.name_en?.trim() || r.name_ko : r.name_ko);
const changeOf = (r: ScheduleRace, f: ScheduleField) => r.changes.find((c) => c.field === f);

/** 발표 = 예상·미정이던 날짜가 확정되었거나, 비어 있던 날짜가 생김. 그 외 = 변경 */
export function isAnnouncement(race: ScheduleRace): boolean {
  const confUp = (f: 'date_confidence' | 'entry_confidence') => {
    const c = changeOf(race, f);
    return !!c && c.old_value !== 'confirmed' && c.new_value === 'confirmed';
  };
  if (confUp('date_confidence') || confUp('entry_confidence')) return true;
  return (['race_date', 'entry_opens', 'entry_closes'] as const).some((f) => {
    const c = changeOf(race, f);
    return !!c && !c.old_value && !!c.new_value;
  });
}

interface Row {
  label: string;
  before: string | null;
  after: string;
  changed: boolean;
}

/** 표에 넣을 세 줄: 대회일·접수 시작·접수 마감. 바뀐 줄은 이전 값도 */
function scheduleRows(race: ScheduleRace, lang: AlertLang): Row[] {
  const t = L[lang];
  const show = (date: string | null, conf: string | null) => {
    if (!isDate(date)) return t.none;
    const c = conf && t.conf[conf] ? ` (${t.conf[conf]})` : '';
    return `${fmtDateLong(date, lang)}${c}`;
  };
  const row = (label: string, f: 'race_date' | 'entry_opens' | 'entry_closes', now: string | null, confField: 'date_confidence' | 'entry_confidence', confNow: string) => {
    const dc = changeOf(race, f);
    const cc = changeOf(race, confField);
    const changed = !!dc || !!cc;
    const before = changed ? show(dc ? dc.old_value : now, cc ? cc.old_value : confNow) : null;
    return { label, before, after: show(now, confNow), changed };
  };
  return [
    row(t.raceDay, 'race_date', race.race_date, 'date_confidence', race.date_confidence),
    row(t.opens, 'entry_opens', race.entry_opens, 'entry_confidence', race.entry_confidence),
    row(t.closes, 'entry_closes', race.entry_closes, 'entry_confidence', race.entry_confidence),
  ];
}

export function scheduleSubject(race: ScheduleRace, lang: AlertLang): string {
  const t = L[lang];
  const what = isAnnouncement(race) ? t.announced : t.updated;
  return lang === 'en' ? `[${t.brand}] ${nameOf(race, lang)}: ${what}` : `[${t.brand}] ${nameOf(race, lang)} ${what}`;
}

/** 대회 하나 · 받는 사람 하나 → 메일 한 통 */
export function renderScheduleEmail(race: ScheduleRace, r: ScheduleRecipient, origin = DEFAULT_ORIGIN): RenderedEmail {
  const lang: AlertLang = r.lang === 'en' ? 'en' : 'ko';
  const t = L[lang];
  const name = nameOf(race, lang);
  const subject = scheduleSubject(race, lang);
  const place = lang === 'ko' ? [race.city_ko, race.country_ko].filter(Boolean).join(', ') : '';
  const official = safeUrl(race.official_url ?? '');
  const detail = detailUrl(origin, race.race_id, lang);
  const stop = unsubscribeUrl(origin, r.unsubscribe_tokens, lang);
  const rows = scheduleRows(race, lang);
  const head = isAnnouncement(race) ? t.announced : t.updated;

  const text = [
    t.intro,
    '',
    `■ ${name}${place ? ` (${place})` : ''} — ${head}`,
    ...rows.map((x) => `  ${x.label}: ${x.changed && x.before !== x.after ? `${x.before} → ${x.after}` : x.after}`),
    ...(official ? [`  ${t.entry}: ${official}`] : []),
    `  ${t.detail}: ${detail}`,
    '',
    t.check,
    '',
    t.info,
    `${t.stop}: ${stop}`,
  ].join('\n');

  const htmlRows = rows
    .map((x) => {
      const val =
        x.changed && x.before !== x.after
          ? `<span style="color:#888;text-decoration:line-through">${esc(x.before ?? '')}</span> → <strong>${esc(x.after)}</strong>`
          : esc(x.after);
      return `<tr><td style="padding:6px 12px 6px 0;font-size:14px;color:#666;white-space:nowrap;vertical-align:top">${esc(x.label)}</td><td style="padding:6px 0;font-size:15px;color:#111">${val}</td></tr>`;
    })
    .join('\n');

  const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f6f6f6"><div style="max-width:560px;margin:0 auto;padding:24px 16px;font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic',sans-serif">
<div style="background:#fff;border-radius:12px;padding:24px">
<div style="font-size:13px;font-weight:700;color:#666">${esc(t.brand)}</div>
<p style="font-size:15px;color:#111;margin:8px 0 16px">${esc(t.intro)}</p>
<div style="font-size:17px;font-weight:700;color:#111">${esc(name)} — ${esc(head)}</div>
${place ? `<div style="font-size:13px;color:#666;margin-top:2px">${esc(place)}</div>` : ''}
<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-top:12px">${htmlRows}</table>
<div style="font-size:14px;margin-top:14px">${official ? `<a href="${esc(official)}" style="color:#0b57d0">${esc(t.entry)}</a> &nbsp;·&nbsp; ` : ''}<a href="${esc(detail)}" style="color:#0b57d0">${esc(t.detail)}</a></div>
<p style="font-size:13px;color:#666;margin:16px 0 0">${esc(t.check)}</p>
</div>
<p style="font-size:12px;color:#888;line-height:1.6;margin:16px 4px 0">${esc(t.info)}<br><a href="${esc(stop)}" style="color:#888">${esc(t.stop)}</a></p>
</div></body></html>`;

  return { subject, html, text, listUnsubscribe: stop };
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (iso: string | null, lang: AlertLang) => {
  if (!isDate(iso)) return L[lang].none;
  const [, m, d] = iso.split('-').map(Number);
  return lang === 'en' ? `${MON[m - 1]} ${d}` : `${m}월 ${d}일`;
};

/** 휴대폰 알림 문구. 누르면 대회 상세 */
export function renderSchedulePush(race: ScheduleRace, lang: AlertLang): PushPayload & { url: string } {
  const t = L[lang];
  const what = isAnnouncement(race) ? t.announced : t.updated;
  const name = nameOf(race, lang);
  const conf = t.conf[race.date_confidence] ? ` (${t.conf[race.date_confidence]})` : '';
  const entry = isDate(race.entry_opens) || isDate(race.entry_closes)
    ? lang === 'en'
      ? ` · Entry ${shortDate(race.entry_opens, lang)}–${shortDate(race.entry_closes, lang)}`
      : ` · 접수 ${shortDate(race.entry_opens, lang)}~${shortDate(race.entry_closes, lang)}`
    : '';
  const body = `${t.raceDay} ${shortDate(race.race_date, lang)}${conf}${entry}. ${t.tap}`;
  const id = encodeURIComponent(race.race_id);
  return {
    title: lang === 'en' ? `${name}: ${what}` : `${name} ${what}`,
    body,
    url: `${lang === 'en' ? '/en' : ''}/r/${id}`,
    tag: `${race.race_id}:schedule`,
    lang,
  };
}

/** 같은 사람·같은 변경 묶음이면 같은 키 → 기록이 실패해 다시 보내도 Resend 가 24시간 안 중복을 막는다 */
export async function scheduleIdempotencyKey(race: ScheduleRace, email: string): Promise<string> {
  const ids = [...race.change_ids].sort((a, b) => a - b).join(',');
  return `schedule-${(await sha256Hex(`${email.toLowerCase()}#${race.race_id}#${ids}`)).slice(0, 48)}`;
}

// ── 보내기 ──────────────────────────────────────────────────────────────────────────────────
export interface ScheduleSummary {
  emailed: number;
  pushed: number;
  /** 주소 오류 등 영구 실패(기록) + 푸시 실패 */
  failed: number;
  retryLater: number;
  skippedNoToken: number;
  stopped?: string;
}

async function sendEmails(env: ScheduleEnv, deps: ScheduleDeps, sum: ScheduleSummary): Promise<void> {
  const missing = missingEnv(env as unknown as Record<string, unknown>, ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'AUTOMATION_KEY', 'RESEND_API_KEY']);
  if (missing.length) {
    sum.stopped = `missing env: ${missing.join(', ')}`;
    console.error('[schedule] 메일 설정 없음 → 보내지 않음:', missing.join(', '));
    return;
  }
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const origin = (env.SITE_ORIGIN || DEFAULT_ORIGIN).replace(/\/+$/, '');
  const limit = Math.max(0, Number(env.ALERT_DAILY_LIMIT) || 100);
  const batch = await fetchScheduleChanges(env, 'email', deps.limit ?? 50, deps);
  let budget = limit - (batch.sent_today || 0);
  let first = true;

  outer: for (const race of batch.races) {
    for (const r of dedupeRecipients(race.recipients)) {
      if (!r.unsubscribe_tokens.length) {
        // 수신 거부 링크 없이 보내지 않는다 (주소는 로그에 남기지 않음)
        sum.skippedNoToken++;
        continue;
      }
      if (budget <= 0) {
        sum.stopped = sum.stopped ?? 'daily limit';
        break outer;
      }
      if (!first) await sleep(deps.gapMs ?? 600); // Resend 기본 초당 2건
      first = false;
      const mail = renderScheduleEmail(race, r, origin);
      const res = await resendPost(
        env as EmailEnv,
        { to: r.email, lang: r.lang === 'en' ? 'en' : 'ko', key: await scheduleIdempotencyKey(race, r.email), tag: 'race_schedule' },
        mail,
        deps,
      );
      const mark = (status: 'sent' | 'failed', message_id: string | null) =>
        markSchedule(env, [{ email: r.email, race_id: race.race_id, change_ids: race.change_ids, status, message_id }], 'email', deps);
      if (res.ok) {
        budget--;
        sum.emailed++;
        try {
          await mark('sent', res.id);
        } catch (e) {
          // 보냈는데 기록 실패 → 여기서 멈춘다 (같은 묶음은 Idempotency-Key 로 24시간 중복 방지)
          console.error(`[schedule] 기록 실패 → 메일 멈춤 (${maskEmail(r.email)}):`, e instanceof Error ? e.message : 'error');
          sum.stopped = 'mark failed';
          break outer;
        }
        continue;
      }
      console.error(`[schedule] 보내기 실패 ${maskEmail(r.email)}: ${res.kind} ${res.status} ${res.name}`);
      if (res.kind === 'quota' || res.kind === 'auth') {
        sum.stopped = res.kind === 'quota' ? 'resend quota' : 'resend auth';
        sum.retryLater++;
        break outer;
      }
      if (res.kind === 'invalid') {
        sum.failed++;
        try {
          await mark('failed', null);
        } catch {
          /* 다음 실행에 다시 실패하면 그때 기록 */
        }
      } else {
        sum.retryLater++;
      }
    }
  }
  if (sum.skippedNoToken) console.error(`[schedule] 수신 거부 토큰 없는 받는 사람 ${sum.skippedNoToken}명 건너뜀`);
}

async function sendPushes(env: ScheduleEnv, deps: ScheduleDeps, sum: ScheduleSummary): Promise<void> {
  const missing = missingEnv(env as unknown as Record<string, unknown>, [
    'SUPABASE_URL',
    'SUPABASE_SECRET_KEY',
    'AUTOMATION_KEY',
    'VAPID_PUBLIC_KEY',
    'VAPID_PRIVATE_KEY',
    'VAPID_SUBJECT',
  ]);
  if (missing.length) {
    console.log('[schedule] 푸시 설정 없음 → 보내지 않음:', missing.join(', '));
    return;
  }
  const batch = await fetchScheduleChanges(env, 'push', deps.limit ?? 50, deps);
  // 푸시는 회원(user_id 있음)만
  const jobs = batch.races.flatMap((race) => dedupeRecipients(race.recipients).filter((r) => r.user_id).map((r) => ({ race, r })));
  if (!jobs.length) return;
  const store =
    deps.store ??
    supabasePushStore(
      { SUPABASE_URL: env.SUPABASE_URL, SUPABASE_SERVICE_KEY: env.SUPABASE_SECRET_KEY, ALERTS_AUTOMATION_KEY: env.AUTOMATION_KEY },
      (deps.fetch as typeof fetch | undefined) ?? fetch,
    );
  const targets = await store.targets([...new Set(jobs.map((j) => j.r.user_id!))], []);
  const vapid = env as VapidEnv;
  const gone = new Set<string>();
  const marks: ScheduleMark[] = [];
  for (const { race, r } of jobs) {
    let ok = false;
    for (const t of targets.filter((x) => x.user_id === r.user_id)) {
      if (gone.has(t.endpoint)) continue;
      const res = await sendPush(
        { endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } },
        renderSchedulePush(race, t.lang === 'en' ? 'en' : 'ko'),
        vapid,
        { ...deps.push, fetch: deps.push?.fetch ?? (deps.fetch as typeof fetch | undefined) },
      );
      if (res.ok) {
        ok = true;
        sum.pushed++;
      } else {
        sum.failed++;
        if (res.gone) gone.add(t.endpoint);
      }
    }
    // 기기 하나 이상에 보낸 것만 기록 (기기 없음·전부 실패는 다음 실행에 다시)
    if (ok) marks.push({ email: r.email, race_id: race.race_id, change_ids: race.change_ids, status: 'sent', message_id: null });
  }
  if (gone.size) await store.remove([...gone]).catch(() => 0);
  if (marks.length) {
    try {
      await markSchedule(env, marks, 'push', deps);
    } catch (e) {
      console.error('[schedule] 푸시 기록 실패:', e instanceof Error ? e.message : 'error');
    }
  }
}

/** 일정 발표·변경 알림: 메일 → 휴대폰. 예외를 던지지 않고 요약을 돌려준다 (cron 이 로그로 남김) */
export async function sendScheduleAlerts(env: Partial<ScheduleEnv>, deps: ScheduleDeps = {}): Promise<ScheduleSummary> {
  const sum: ScheduleSummary = { emailed: 0, pushed: 0, failed: 0, retryLater: 0, skippedNoToken: 0 };
  const e = env as ScheduleEnv;
  try {
    await sendEmails(e, deps, sum);
  } catch (err) {
    sum.stopped = 'email error';
    console.error('[schedule] 메일 실행 실패:', err instanceof Error ? err.message : 'error');
  }
  try {
    await sendPushes(e, deps, sum);
  } catch (err) {
    console.error('[schedule] 푸시 실행 실패:', err instanceof Error ? err.message : 'error');
  }
  console.log(`[schedule] 끝: ${JSON.stringify(sum)}`);
  return sum;
}
