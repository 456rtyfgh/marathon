/**
 * 관리 화면 '후원자' 탭 (한국어 전용 — 관리 화면은 i18n 을 쓰지 않는다)
 *  - 추가: 표시 닉네임(필수, 명예의 전당에 그대로 보임) · 이메일(선택) · 메모(선택, 관리자만 봄).
 *    이메일이 있거나 닉네임이 가입 회원 닉네임과 정확히 같으면 감사 메일을 보낸다(worker /api/admin/thanks-mail). 메일이 실패해도 등록은 남는다.
 *  - 목록: 숨기기/보이기 · 삭제 · (아직 못 보냈으면) 감사 메일 보내기.
 * 데이터: lib/thanks.ts (rpc 0030). 개발 서버에서 ?tmock 이면 가짜 값.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Field, Input, Note, inputCls } from './ui';
import {
  NAME_MAX, addSupporter, deleteSupporter, fetchAdminSupporters, looksLikeEmail, mailResultText, normalizeSupporterName, sendThanksMail,
  setSupporterHidden, thanksError, type Supporter, type ThanksMailResult,
} from '../lib/thanks';

const fmt = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
};

const MAIL_LABEL: Record<string, string> = { sent: '메일 보냄', failed: '메일 실패', skipped: '메일 안 보냄' };

export function AdminThanks() {
  const [list, setList] = useState<Supporter[] | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [memo, setMemo] = useState('');
  const [busy, setBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [formErr, setFormErr] = useState('');
  const [result, setResult] = useState<{ tone: 'ok' | 'info' | 'error'; text: string } | null>(null);

  const reload = useCallback(async () => {
    try {
      setList(await fetchAdminSupporters());
      setLoadErr('');
    } catch (e) {
      setLoadErr(thanksError(e));
    }
  }, []);
  useEffect(() => {
    // 처음 한 번 목록을 받아 온다 (서버와 맞추기)
    let alive = true;
    fetchAdminSupporters()
      .then((l) => alive && setList(l))
      .catch((e) => alive && setLoadErr(thanksError(e)));
    return () => {
      alive = false;
    };
  }, []);

  const mailNote = (r: ThanksMailResult) => ({ tone: r.status === 'sent' ? ('ok' as const) : r.status === 'failed' || r.status === 'unconfigured' ? ('error' as const) : ('info' as const), text: mailResultText(r) });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const nick = normalizeSupporterName(name);
    const mail = email.trim();
    if (!nick) return setFormErr(`표시 닉네임을 1~${NAME_MAX}자로 적어 주세요.`);
    if (mail && !looksLikeEmail(mail)) return setFormErr('이메일 모양이 올바르지 않습니다.');
    setFormErr('');
    setResult(null);
    setBusy(true);
    try {
      const { id, mailTarget } = await addSupporter(nick, mail, memo);
      setName('');
      setEmail('');
      setMemo('');
      await reload();
      if (!mailTarget) {
        setResult({ tone: 'info', text: `"${nick}" 님을 등록했습니다. 이메일이 없고 닉네임이 가입 회원과 같지 않아 감사 메일은 보내지 않았습니다.` });
      } else {
        const r = await sendThanksMail(id);
        await reload();
        const n = mailNote(r);
        setResult({ tone: n.tone, text: `"${nick}" 님을 등록했습니다. ${n.text}` });
      }
    } catch (err) {
      setFormErr(thanksError(err));
    } finally {
      setBusy(false);
    }
  };

  const act = async (id: string, fn: () => Promise<void>) => {
    setRowBusy(id);
    setResult(null);
    try {
      await fn();
      await reload();
    } catch (err) {
      setResult({ tone: 'error', text: thanksError(err) });
    } finally {
      setRowBusy(null);
    }
  };

  const resend = async (s: Supporter) => {
    setRowBusy(s.id);
    setResult(null);
    const r = await sendThanksMail(s.id);
    await reload();
    setRowBusy(null);
    const n = mailNote(r);
    setResult({ tone: n.tone, text: `"${s.displayName}" — ${n.text}` });
  };

  return (
    <div className="space-y-8">
      <section>
        <h3 className="text-[18px] font-bold">후원자 추가</h3>
        <p className="mt-1 text-[14px] leading-relaxed text-ink-2">
          카카오페이 송금 메모의 닉네임·이메일을 보고 직접 넣어 주세요. 표시 닉네임만 명예의 전당에 공개되고, 이메일·메모는 여기서만 보입니다. 금액은 저장하지 않습니다.
        </p>
        <form onSubmit={submit} className="mt-4 grid gap-4 sm:grid-cols-2" noValidate>
          <Field label="표시 닉네임" hint="필수" wide>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" placeholder="명예의 전당에 보일 이름" />
          </Field>
          <Field label="이메일" hint="선택 · 있으면 감사 메일">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" placeholder="가입한 이메일" />
          </Field>
          <Field label="메모" hint="선택 · 관리자만 봄">
            <textarea value={memo} onChange={(e) => setMemo(e.target.value)} rows={2} maxLength={500} className={`${inputCls} py-2`} />
          </Field>
          {formErr && (
            <div className="sm:col-span-2">
              <Note tone="error">{formErr}</Note>
            </div>
          )}
          <div className="sm:col-span-2">
            <Button type="submit" disabled={busy}>
              {busy ? '등록 중' : '등록하고 감사 메일 보내기'}
            </Button>
            <p className="mt-2 text-[13px] leading-relaxed text-ink-3">
              이메일이 있거나, 닉네임이 가입 회원 닉네임과 정확히 같을 때만 메일이 나갑니다. 같은 주소에는 두 번 보내지 않습니다.
            </p>
          </div>
        </form>
        {result && (
          <div className="mt-4" role="status">
            <Note tone={result.tone}>{result.text}</Note>
          </div>
        )}
      </section>

      <section>
        <h3 className="text-[18px] font-bold">
          후원자 목록 {list && <span className="num text-[14px] font-normal text-ink-3">({list.length})</span>}
        </h3>
        {loadErr ? (
          <div className="mt-3">
            <Note tone="error">{loadErr}</Note>
          </div>
        ) : list === null ? (
          <p className="mt-3 text-[14px] text-ink-3">불러오는 중</p>
        ) : list.length === 0 ? (
          <p className="mt-3 text-[14px] text-ink-3">아직 없습니다.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line rounded-box border border-line bg-surface">
            {list.map((s) => (
              <li key={s.id} className="px-4 py-3">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="min-w-0 break-words text-[16px] font-semibold">{s.displayName}</span>
                  {s.hidden && <span className="rounded-ctl border border-line px-1.5 py-0.5 text-[12px] font-semibold text-ink-3">숨김</span>}
                  {s.mailStatus && <span className="rounded-ctl border border-line px-1.5 py-0.5 text-[12px] font-semibold text-ink-2">{MAIL_LABEL[s.mailStatus]}</span>}
                  <span className="num text-[12px] text-ink-3">{fmt(s.createdAt)}</span>
                </div>
                {s.email && <p className="mt-1 text-[13px] break-all text-ink-2">{s.email}</p>}
                {s.memo && <p className="mt-1 text-[13px] break-words text-ink-3">메모: {s.memo}</p>}
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button tone="quiet" size="sm" disabled={rowBusy === s.id} onClick={() => act(s.id, () => setSupporterHidden(s.id, !s.hidden))}>
                    {s.hidden ? '다시 보이기' : '숨기기'}
                  </Button>
                  {s.mailStatus !== 'sent' && (
                    <Button tone="quiet" size="sm" disabled={rowBusy === s.id} onClick={() => resend(s)}>
                      감사 메일 보내기
                    </Button>
                  )}
                  <Button
                    tone="danger"
                    size="sm"
                    disabled={rowBusy === s.id}
                    onClick={() => {
                      if (window.confirm(`"${s.displayName}" 님을 삭제할까요? 명예의 전당에서 사라지고 되돌릴 수 없습니다. (숨기기는 되돌릴 수 있어요)`)) void act(s.id, () => deleteSupporter(s.id));
                    }}
                  >
                    삭제
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default AdminThanks;
