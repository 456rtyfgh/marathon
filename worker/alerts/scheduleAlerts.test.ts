/** worker/alerts/scheduleAlerts.ts 시험 — 변경 RPC 결과 → 메일·푸시 렌더, 받는 사람 중복 제거, 기록. 가짜 Supabase·Resend·푸시 (네트워크 없음) */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { b64urlEncode } from './push.ts';
import type { PushTarget } from './pushAlerts.ts';
import {
  dedupeRecipients,
  isAnnouncement,
  renderScheduleEmail,
  renderSchedulePush,
  sendScheduleAlerts,
  type ScheduleBatch,
  type ScheduleRace,
  type ScheduleRecipient,
} from './scheduleAlerts.ts';

const rcp = (email: string, user_id: string | null = null, lang: 'ko' | 'en' = 'ko', toks = ['tok-' + email]): ScheduleRecipient => ({
  email,
  user_id,
  lang,
  unsubscribe_tokens: toks,
});

const race = (over: Partial<ScheduleRace> = {}): ScheduleRace => ({
  race_id: 'seoul-2027',
  name_ko: '서울마라톤',
  name_en: 'Seoul Marathon',
  city_ko: '서울',
  country_ko: '한국',
  official_url: 'https://example.com/seoul',
  race_date: '2027-03-21',
  date_confidence: 'confirmed',
  entry_opens: '2026-12-01',
  entry_closes: '2026-12-20',
  entry_confidence: 'confirmed',
  change_ids: [7, 8],
  changes: [
    { field: 'race_date', old_value: '2027-03-14', new_value: '2027-03-21' },
    { field: 'date_confidence', old_value: 'expected', new_value: 'confirmed' },
  ],
  recipients: [rcp('a@x.com', 'u1')],
  ...over,
});

const ENV = { SUPABASE_URL: 'https://db.example', SUPABASE_SECRET_KEY: 'sb_secret_x', AUTOMATION_KEY: 'k', RESEND_API_KEY: 're_x' };

test('isAnnouncement: 예상→확정·빈 날짜→날짜 = 발표, 확정끼리 날짜 이동 = 변경', () => {
  assert.equal(isAnnouncement(race()), true);
  assert.equal(isAnnouncement(race({ changes: [{ field: 'entry_opens', old_value: null, new_value: '2026-12-01' }] })), true);
  assert.equal(isAnnouncement(race({ changes: [{ field: 'race_date', old_value: '2027-03-14', new_value: '2027-03-21' }] })), false);
  assert.equal(isAnnouncement(race({ changes: [{ field: 'date_confidence', old_value: 'confirmed', new_value: 'expected' }] })), false);
});

test('메일(ko): 제목 발표, 이전→새 대회일·확정/예정, 접수일, 상세·수신거부 링크', () => {
  const m = renderScheduleEmail(race(), rcp('a@x.com', 'u1', 'ko', ['t1', 't2']), 'https://m.example');
  assert.equal(m.subject, '[마라톤 캘린더] 서울마라톤 일정이 발표됐어요');
  assert.match(m.text, /대회일: 2027년 3월 14일 \(일\) \(예정\) → 2027년 3월 21일 \(일\) \(확정\)/);
  assert.match(m.text, /접수 시작: 2026년 12월 1일 \(화\) \(확정\)/);
  assert.match(m.text, /접수 마감: 2026년 12월 20일 \(일\) \(확정\)/);
  assert.match(m.text, /https:\/\/m\.example\/r\/seoul-2027/);
  assert.equal(m.listUnsubscribe, 'https://m.example/unsubscribe?t=t1,t2');
  assert.ok(m.html.includes('https://m.example/unsubscribe?t=t1,t2'));
  assert.ok(m.html.includes('line-through'));
});

test('메일(en): 제목 변경, /en 링크, &lang=en', () => {
  const r = race({ changes: [{ field: 'race_date', old_value: '2027-03-14', new_value: '2027-03-21' }] });
  const m = renderScheduleEmail(r, rcp('b@x.com', null, 'en', ['t9']), 'https://m.example');
  assert.equal(m.subject, '[Marathon Calendar] Seoul Marathon: Schedule updated');
  assert.match(m.text, /Race day: Sun, Mar 14, 2027 \(confirmed\) → Sun, Mar 21, 2027 \(confirmed\)/);
  assert.match(m.text, /https:\/\/m\.example\/en\/r\/seoul-2027/);
  assert.equal(m.listUnsubscribe, 'https://m.example/unsubscribe?t=t9&lang=en');
});

test('메일: 접수일 미정 표시, 대회명 HTML 이스케이프, javascript: 공식 주소는 링크 안 함', () => {
  const r = race({ name_ko: '<b>서울</b>', entry_opens: null, entry_closes: null, official_url: 'javascript:alert(1)' });
  const m = renderScheduleEmail(r, rcp('a@x.com'));
  assert.ok(m.html.includes('&lt;b&gt;서울&lt;/b&gt;'));
  assert.ok(!m.html.includes('<b>서울'));
  assert.ok(!m.html.includes('javascript:'));
  assert.match(m.text, /접수 시작: 미정/);
});

test('푸시 문구: 제목·본문·상세 주소·tag', () => {
  const ko = renderSchedulePush(race(), 'ko');
  assert.equal(ko.title, '서울마라톤 일정이 발표됐어요');
  assert.match(ko.body, /대회일 3월 21일 \(확정\) · 접수 12월 1일~12월 20일/);
  assert.equal(ko.url, '/r/seoul-2027');
  assert.equal(ko.tag, 'seoul-2027:schedule');
  const en = renderSchedulePush(race(), 'en');
  assert.equal(en.title, 'Seoul Marathon: Schedule announced');
  assert.equal(en.url, '/en/r/seoul-2027');
});

test('받는 사람 중복 제거: 구독+저장 회원 같은 이메일, 대소문자·공백 다른 이메일', () => {
  const out = dedupeRecipients([
    rcp('a@x.com', null, 'ko', ['sub']),
    rcp(' A@X.com ', 'u1', 'ko', ['saved']),
    rcp('b@x.com', null),
  ]);
  assert.equal(out.length, 2);
  const a = out.find((r) => r.email === 'a@x.com')!;
  assert.equal(a.user_id, 'u1');
  assert.deepEqual(a.unsubscribe_tokens.sort(), ['saved', 'sub']);
});

/** 가짜 Supabase + Resend */
function fakes(batch: ScheduleBatch, resend: (to: string) => Response) {
  const rpc: { fn: string; body: Record<string, any> }[] = [];
  const sent: string[] = [];
  const f = (async (url: string, init: RequestInit) => {
    if (url.includes('api.resend.com')) {
      const b = JSON.parse(init.body as string);
      sent.push(b.to[0]);
      return resend(b.to[0]);
    }
    const fn = url.split('/rpc/')[1];
    const body = JSON.parse(init.body as string);
    rpc.push({ fn, body });
    if (fn === 'automation_schedule_changes') return new Response(JSON.stringify(batch));
    if (fn === 'automation_schedule_mark') return new Response(String(body.p_items.length));
    return new Response('?', { status: 404 });
  }) as unknown as typeof fetch;
  return { f, rpc, sent };
}

test('발송: 같은 사람은 한 통, 일부 실패(422)는 failed·성공은 sent, 잠깐 실패(500)는 기록 없음, 토큰 없는 사람은 건너뜀', async () => {
  const batch: ScheduleBatch = {
    date: '2026-12-08',
    sent_today: 0,
    races: [
      race({
        recipients: [rcp('a@x.com', 'u1'), rcp('A@x.com', null), rcp('bad@x.com'), rcp('slow@x.com'), rcp('none@x.com', null, 'ko', [])],
      }),
    ],
  };
  const { f, rpc, sent } = fakes(batch, (to) =>
    to === 'bad@x.com'
      ? new Response(JSON.stringify({ name: 'validation_error' }), { status: 422 })
      : to === 'slow@x.com'
        ? new Response('{}', { status: 500 })
        : new Response(JSON.stringify({ id: 'msg-1' })),
  );
  const r = await sendScheduleAlerts(ENV, { fetch: f, sleep: async () => {}, gapMs: 0 });
  assert.equal(sent.filter((x) => x === 'a@x.com').length, 1);
  assert.equal(r.emailed, 1);
  assert.equal(r.failed, 1);
  assert.equal(r.retryLater, 1);
  assert.equal(r.skippedNoToken, 1);
  assert.ok(!sent.includes('none@x.com'));
  const marks = rpc.filter((x) => x.fn === 'automation_schedule_mark').flatMap((x) => x.body.p_items.map((i: any) => [i.email, i.status, x.body.p_channel]));
  assert.deepEqual(marks, [
    ['a@x.com', 'sent', 'email'],
    ['bad@x.com', 'failed', 'email'],
  ]);
  assert.equal(rpc[0].body.p_channel, 'email');
});

test('두 번째 실행: RPC 가 이미 보낸 사람을 빼 주면 0통', async () => {
  const { f, sent } = fakes({ date: '2026-12-08', sent_today: 1, races: [race({ recipients: [] })] }, () => new Response('{}'));
  const r = await sendScheduleAlerts(ENV, { fetch: f, sleep: async () => {} });
  assert.equal(r.emailed, 0);
  assert.equal(sent.length, 0);
});

test('하루 한도: 오늘 이미 한도만큼 보냈으면 보내지 않는다', async () => {
  const { f, sent } = fakes({ date: '2026-12-08', sent_today: 100, races: [race()] }, () => new Response('{}'));
  const r = await sendScheduleAlerts(ENV, { fetch: f, sleep: async () => {} });
  assert.equal(sent.length, 0);
  assert.equal(r.stopped, 'daily limit');
});

test('Resend 키 없으면 메일은 DB 도 안 부르고 건너뛴다', async () => {
  const f = (async () => assert.fail('불리면 안 됨')) as unknown as typeof fetch;
  const r = await sendScheduleAlerts({ SUPABASE_URL: 'https://db.example', SUPABASE_SECRET_KEY: 's', AUTOMATION_KEY: 'k' }, { fetch: f });
  assert.match(r.stopped ?? '', /RESEND_API_KEY/);
  assert.equal(r.pushed, 0);
});

async function tempVapid() {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  return {
    VAPID_PUBLIC_KEY: b64urlEncode(await crypto.subtle.exportKey('raw', pair.publicKey)),
    VAPID_PRIVATE_KEY: (await crypto.subtle.exportKey('jwk', pair.privateKey)).d!,
    VAPID_SUBJECT: 'mailto:test@example.com',
  };
}
async function device(endpoint: string, user_id: string, lang: 'ko' | 'en' = 'ko'): Promise<PushTarget> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  return {
    user_id,
    email: `${user_id}@x.com`,
    endpoint,
    p256dh: b64urlEncode(await crypto.subtle.exportKey('raw', pair.publicKey)),
    auth: b64urlEncode(crypto.getRandomValues(new Uint8Array(16))),
    lang,
  };
}

test('푸시: 회원(user_id)만, 기기에 보낸 사람만 channel push 로 기록', async () => {
  const batch: ScheduleBatch = {
    date: '2026-12-08',
    races: [race({ recipients: [rcp('a@x.com', 'u1'), rcp('b@x.com', null), rcp('c@x.com', 'u3')] })],
  };
  const { f, rpc } = fakes({ date: '2026-12-08', sent_today: 0, races: [] }, () => new Response('{}'));
  const db = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    if (url.endsWith('automation_schedule_changes') && body.p_channel === 'push') {
      rpc.push({ fn: 'automation_schedule_changes', body });
      return new Response(JSON.stringify(batch));
    }
    return f(url, init);
  }) as unknown as typeof fetch;
  const devA = await device('https://push.example/a', 'u1');
  const devC = await device('https://push.example/c', 'u3');
  let askedIds: string[] = [];
  const store = {
    targets: async (ids: string[]) => {
      askedIds = ids;
      return [devA, devC].filter((d) => ids.includes(d.user_id));
    },
    remove: async () => 0,
  };
  const pushFetch = (async (url: string) => new Response('', { status: url.endsWith('/c') ? 500 : 201 })) as unknown as typeof fetch;
  const r = await sendScheduleAlerts({ ...ENV, ...(await tempVapid()) }, { fetch: db, store, push: { fetch: pushFetch }, sleep: async () => {} });
  assert.deepEqual(askedIds.sort(), ['u1', 'u3']);
  assert.equal(r.pushed, 1);
  const mark = rpc.find((x) => x.fn === 'automation_schedule_mark' && x.body.p_channel === 'push')!;
  assert.deepEqual(mark.body.p_items.map((i: any) => [i.email, i.race_id, i.change_ids, i.status]), [['a@x.com', 'seoul-2027', [7, 8], 'sent']]);
});
