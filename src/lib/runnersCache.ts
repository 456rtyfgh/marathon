/**
 * '러너' 화면(랭킹·지도·지역)의 메모리 캐시 + 뒤에서 미리 부르기. 순수 TS (supabase·import.meta 를 모른다).
 *  - get: 신선(FRESH_MS)하면 바로, 같은 키가 진행 중이면 그 Promise 를 같이 쓰고, 아니면 loader 를 한 번 부른다. 실패는 저장하지 않는다.
 *  - invalidate(접두사): 그 키들을 지우고, 진행 중이던 요청의 결과도 저장하지 않는다(늦게 온 옛 값이 되살아나지 않게).
 *  - prefetch: 동시 maxConcurrent(기본 2) · 인스턴스 평생 최대 maxJobs(기본 8) — rpc 하루 한도(rate_take 'ranking' 600)를 아끼려는 상한.
 * 캐시가 돌려주는 값은 호출한 쪽이 고치면 안 된다(같은 배열을 여럿이 본다).
 */

export const FRESH_MS = 5 * 60_000;

interface Entry {
  v: unknown;
  at: number;
}
interface Flight {
  p: Promise<unknown>;
}
interface Job {
  key: string;
  run: () => Promise<unknown>;
}

export class RunnersCache {
  private ttl: number;
  private now: () => number;
  private maxConcurrent: number;
  private maxJobs: number;
  private entries = new Map<string, Entry>();
  private flights = new Map<string, Flight>();
  private queue: Job[] = [];
  private queued = new Set<string>();
  private active = 0;
  private jobs = 0;

  constructor(opts: { ttlMs?: number; now?: () => number; maxConcurrent?: number; maxJobs?: number } = {}) {
    this.ttl = opts.ttlMs ?? FRESH_MS;
    this.now = opts.now ?? Date.now;
    this.maxConcurrent = Math.max(1, opts.maxConcurrent ?? 2);
    this.maxJobs = opts.maxJobs ?? 8;
  }

  peek<T>(key: string): T | undefined {
    const e = this.entries.get(key);
    if (!e) return undefined;
    if (this.now() - e.at >= this.ttl) {
      this.entries.delete(key);
      return undefined;
    }
    return e.v as T;
  }

  get<T>(key: string, loader: () => Promise<T>, opts: { force?: boolean } = {}): Promise<T> {
    if (!opts.force) {
      const hit = this.peek<T>(key);
      if (hit !== undefined) return Promise.resolve(hit);
    }
    const running = this.flights.get(key);
    if (running) return running.p as Promise<T>;
    const flight: Flight = { p: undefined as unknown as Promise<unknown> };
    this.flights.set(key, flight);
    flight.p = (async () => {
      try {
        const v = await loader();
        // invalidate 가 그 사이에 불렸으면(진행 목록에서 빠졌으면) 저장하지 않는다
        if (this.flights.get(key) === flight) this.entries.set(key, { v, at: this.now() });
        return v;
      } finally {
        if (this.flights.get(key) === flight) this.flights.delete(key);
      }
    })();
    return flight.p as Promise<T>;
  }

  invalidate(prefix: string): void {
    for (const k of [...this.entries.keys()]) if (k.startsWith(prefix)) this.entries.delete(k);
    for (const k of [...this.flights.keys()]) if (k.startsWith(prefix)) this.flights.delete(k);
  }

  prefetch<T>(key: string, loader: () => Promise<T>): boolean {
    if (this.jobs >= this.maxJobs) return false;
    if (this.queued.has(key) || this.flights.has(key) || this.peek(key) !== undefined) return false;
    this.jobs++;
    this.queued.add(key);
    this.queue.push({ key, run: () => this.get(key, loader) });
    this.pump();
    return true;
  }

  cancelPrefetch(): void {
    // 아직 나가지 않은 것만 취소 — 쓰지 않은 횟수는 돌려준다
    this.jobs -= this.queue.length;
    this.queue = [];
    this.queued.clear();
  }

  private pump(): void {
    while (this.active < this.maxConcurrent && this.queue.length > 0) {
      const job = this.queue.shift() as Job;
      this.queued.delete(job.key);
      this.active++;
      job
        .run()
        .catch(() => {}) // 미리 부르기 실패는 조용히 — 화면이 직접 부를 때 다시 시도한다
        .finally(() => {
          this.active--;
          this.pump();
        });
    }
  }
}
