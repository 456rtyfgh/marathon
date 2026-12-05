/**
 * '러너' 화면(RunnersRegion · RunnersMap · RunnersRanking · RankingSettings)이 같이 쓰는 작은 조각:
 * 칩(켜짐 = 테두리, 검정 꽉 채움 아님) · 지도 모양 읽기 · 진하기 지도 + 핀 · 안내 줄.
 * 지도 진하기는 기존 지도 단계색(--map-1..5, lib/mapColor) 그대로 — 주황·새 색 없음.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { mapFill } from '../lib/mapColor';
import koreaUrl from '../maps/korea.json?url';
import worldUrl from '../maps/world.json?url';
import koreaBoxes from '../maps/korea-boxes.json';
import worldBoxes from '../maps/world-boxes.json';

const chipBase =
  'inline-flex h-11 items-center gap-1 rounded-ctl px-3 text-[15px] font-semibold whitespace-nowrap transition-colors active:translate-y-px sm:h-9';
const OFF = 'border border-line bg-surface text-ink-2 hover:bg-sunken hover:text-ink';
const ON = 'border border-ink bg-surface text-ink';

export function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={`${chipBase} ${on ? ON : OFF}`}>
      {children}
    </button>
  );
}

/** 칩 한 줄: 휴대폰은 가로로 밀어 보고(줄바꿈 없음), 640px 부터 줄바꿈 */
export function ChipRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 py-0.5 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 [&>*]:shrink-0"
    >
      {children}
    </div>
  );
}

/** 처음 불러오는 동안의 빈 줄 모양 (순위 목록과 같은 칸·높이, 회색 막대만). 이전 결과가 있으면 이것 대신 흐리게 둔다 */
export function ListSkeleton({ rows = 6, className = '' }: { rows?: number; className?: string }) {
  return (
    <div aria-busy="true" className={`divide-y divide-line rounded-box border border-line ${className}`}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex min-h-14 animate-pulse items-center gap-3 px-4 py-2" aria-hidden>
          <span className="h-4 w-4 shrink-0 rounded-tag bg-sunken" />
          <span className="min-w-0 flex-1 space-y-1.5">
            <span className="block h-4 rounded-tag bg-sunken" style={{ width: `${40 + ((i * 17) % 30)}%` }} />
            <span className="block h-3 w-3/5 rounded-tag bg-sunken" />
          </span>
          <span className="h-4 w-14 shrink-0 rounded-tag bg-sunken" />
        </div>
      ))}
    </div>
  );
}

/** 새 결과를 기다리는 동안 이전 결과를 흐리게 (지우지 않아 깜빡이지 않는다) */
export function Dim({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <div aria-busy={on} className={`transition-opacity duration-150 ${on ? 'pointer-events-none opacity-50' : ''}`}>
      {children}
    </div>
  );
}

/* ── 지도 모양 ─────────────────────────────────────────── */

type Shape = { viewBox: string; locations: { id: string; d: string }[] };
type Scope = 'kr' | 'world';
const URLS: Record<Scope, string> = { kr: koreaUrl, world: worldUrl };
const BOXES: Record<Scope, Record<string, number[]>> = { kr: koreaBoxes as Record<string, number[]>, world: worldBoxes as Record<string, number[]> };
const shapes: Partial<Record<Scope, Promise<Shape>>> = {};

/** 지도 모양을 받아 둔다 (같은 파일은 한 번만 받는다). 받는 중이면 null, 실패하면 'error' */
function useShape(scope: Scope): Shape | null | 'error' {
  const [s, setS] = useState<{ scope: Scope; v: Shape | 'error' } | null>(null);
  useEffect(() => {
    let alive = true;
    const p = (shapes[scope] ??= fetch(URLS[scope]).then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.json() as Promise<Shape>;
    }));
    p.then(
      (v) => alive && setS({ scope, v }),
      () => {
        delete shapes[scope];
        if (alive) setS({ scope, v: 'error' });
      },
    );
    return () => {
      alive = false;
    };
  }, [scope]);
  return s?.scope === scope ? s.v : null;
}

export interface MapPin {
  id: string;
  count: number;
}

/**
 * 진하기 지도 + 핀. fill(id) 가 단계(0~5)를 준다. 핀은 그 곳(시·도/나라) 상자 가운데에 숫자(완주 횟수)와 함께.
 * world 는 핀이 있으면 핀들이 다 보이게 확대한다(최소 크기는 넉넉히).
 */
export function ShapeMap({
  scope,
  step,
  pins = [],
  label,
  className = '',
}: {
  scope: Scope;
  step: (id: string) => number;
  pins?: MapPin[];
  label: string;
  className?: string;
}) {
  const shape = useShape(scope);
  if (shape === 'error') return null;
  if (!shape) return <div className={`w-full animate-pulse rounded-box bg-sunken ${className}`} />;
  const boxes = BOXES[scope];
  const [, , vw, vh] = shape.viewBox.split(/\s+/).map(Number);
  let viewBox = shape.viewBox;
  if (scope === 'world' && pins.length) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const p of pins) {
      const b = boxes[p.id];
      if (!b) continue;
      x1 = Math.min(x1, b[0]); y1 = Math.min(y1, b[1]); x2 = Math.max(x2, b[0] + b[2]); y2 = Math.max(y2, b[1] + b[3]);
    }
    if (Number.isFinite(x1)) {
      // 화면 비율(5:4)에 맞추고 최소 260×208 — 한두 나라만 있어도 주변이 보이게
      let w = Math.max(260, (x2 - x1) * 1.3), h = Math.max(208, (y2 - y1) * 1.3);
      if (w / h > 1.25) h = w / 1.25;
      else w = h * 1.25;
      const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
      const x = Math.min(Math.max(0, cx - w / 2), Math.max(0, vw - w));
      const y = Math.min(Math.max(0, cy - h / 2), Math.max(0, vh - h));
      viewBox = `${x.toFixed(1)} ${y.toFixed(1)} ${Math.min(w, vw).toFixed(1)} ${Math.min(h, vh).toFixed(1)}`;
    }
  }
  // 핀 크기는 보이는 범위(viewBox 폭)에 비례 — 확대한 세계 지도에서도 화면에서 같은 크기로
  const vbW = Number(viewBox.split(/\s+/)[2]);
  const scale = vbW / (scope === 'kr' ? 524 : 1010);
  const r = scope === 'kr' ? 10.5 : vbW * 0.024;
  return (
    <svg viewBox={viewBox} role="img" aria-label={label} className={`block w-full ${className}`}>
      {shape.locations.map((l) => (
        <path key={l.id} d={l.d} fill={mapFill(step(l.id))} stroke="var(--surface)" strokeWidth={scope === 'kr' ? 1 : 0.3 * Math.max(0.35, scale)} />
      ))}
      {pins.map((p) => {
        const b = boxes[p.id];
        if (!b) return null;
        const cx = b[0] + b[2] / 2, cy = b[1] + b[3] / 2;
        return (
          <g key={p.id} aria-hidden>
            <circle cx={cx} cy={cy} r={r} fill="var(--ink)" stroke="var(--surface)" strokeWidth={r * 0.15} />
            <text x={cx} y={cy} dy="0.35em" textAnchor="middle" fontSize={r * (p.count > 99 ? 0.8 : 1.05)} fontWeight={700} fill="var(--bg)" className="num">
              {p.count}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** 단계 범례 '적음 ■■■■■ 많음' (숫자 없음) */
export function StepLegend({ less, more }: { less: string; more: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-[13px] leading-none text-ink-2 sm:text-[12px]" aria-hidden>
      <span>{less}</span>
      <span className="flex gap-px">
        {[1, 2, 3, 4, 5].map((s) => (
          <span key={s} className="h-2.5 w-3.5 first:rounded-l-tag last:rounded-r-tag" style={{ background: mapFill(s) }} />
        ))}
      </span>
      <span>{more}</span>
    </span>
  );
}
