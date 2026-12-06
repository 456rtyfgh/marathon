/**
 * 지역별 방문 집계 — POST /api/visit
 * 브라우저가 탭 하나(세션)당 한 번, 아무 내용 없이 부른다(src/lib/analytics.ts). 지역은 클라이언트가 보내지 않고 이 워커가
 * Cloudflare 가 붙여 준 request.cf(country · regionCode · region)만으로 정한다.
 *   한국 → 'KR-11' 같은 시·도 키(17개), 시·도를 못 알아내면 'KR' / 그 밖 나라 → 두 글자 나라 코드('JP') / 알 수 없으면 세지 않는다.
 * 저장하는 것은 DB(stat_daily 'visit_region')의 일별 합계뿐. IP·도시·좌표·UA 는 저장하지 않는다.
 * IP 는 하루 20번 한도를 세는 데만 쓰고, 그것도 해시(64자)로만 DB 에 보낸다(0029 stat_region_hit 의 p_client — rate_take 와 같은 방식).
 * DB 함수는 비밀 토큰(env.REGION_STAT_TOKEN, Pages 비밀값)이 맞을 때만 센다 → 누가 직접 불러 부풀릴 수 없다.
 * 토큰·Supabase 주소가 없거나 DB 가 실패해도 응답은 늘 204 (방문자 화면에 영향 없음).
 */

// 시·도 코드 (ISO 3166-2:KR 두 자리 — supabase/migrations/0029_ranking.sql 의 stat_region_hit 키 규칙과 같다)
export const KR_REGION_CODES = ['11', '26', '27', '28', '29', '30', '31', '36', '41', '42', '43', '44', '45', '46', '47', '48', '50'] as const;

// cf.region 이름(영어)으로 찾을 때: 영문자만 남긴 소문자 이름에 이 낱말이 들어 있으면 그 시·도 (위에서부터 먼저 맞는 것)
const KR_NAME_HINTS: [string, string][] = [
  ['chungcheongbuk', '43'], ['northchungcheong', '43'], ['chungbuk', '43'],
  ['chungcheongnam', '44'], ['southchungcheong', '44'], ['chungnam', '44'],
  ['jeollabuk', '45'], ['northjeolla', '45'], ['jeonbuk', '45'],
  ['jeollanam', '46'], ['southjeolla', '46'], ['jeonnam', '46'],
  ['gyeongsangbuk', '47'], ['northgyeongsang', '47'], ['gyeongbuk', '47'],
  ['gyeongsangnam', '48'], ['southgyeongsang', '48'], ['gyeongnam', '48'],
  ['seoul', '11'], ['busan', '26'], ['daegu', '27'], ['incheon', '28'], ['gwangju', '29'], ['daejeon', '30'], ['ulsan', '31'],
  ['sejong', '36'], ['gyeonggi', '41'], ['gangwon', '42'], ['jeju', '50'],
];

export interface CfGeo {
  country?: string;
  regionCode?: string;
  region?: string;
}

/** request.cf → 지역 키 ('KR-11' · 'KR' · 'JP' …) 또는 null(세지 않음) */
export function regionKey(cf: CfGeo | null | undefined): string | null {
  const country = typeof cf?.country === 'string' ? cf.country.trim().toUpperCase() : '';
  if (!/^[A-Z]{2}$/.test(country)) return null;
  // XX = 알 수 없음, T1 = Tor — 나라가 아니다
  if (country === 'XX' || country === 'T1') return null;
  if (country !== 'KR') return country;
  const code = (typeof cf?.regionCode === 'string' ? cf.regionCode : '').trim().toUpperCase().replace(/^KR-/, '');
  if ((KR_REGION_CODES as readonly string[]).includes(code)) return `KR-${code}`;
  const name = (typeof cf?.region === 'string' ? cf.region : '').toLowerCase().replace(/[^a-z]/g, '');
  if (name) for (const [hint, c] of KR_NAME_HINTS) if (name.includes(hint)) return `KR-${c}`;
  return 'KR';
}

// 봇·미리보기 클라이언트는 세지 않는다 (브라우저는 JS 를 돌려 이 주소를 부르지만, 헤드리스·크롤러 표시는 거른다)
const BOT_UA = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|python-requests|curl\//i;

// 공개 값(브라우저에도 들어 있는 publishable key) — gaRoute.ts 의 PUBLIC_SB 와 같다
declare const __SUPABASE_URL__: string;
declare const __SUPABASE_ANON_KEY__: string;
const PUBLIC_SB = { url: 'https://zhwmfvkwtmakieatlqtz.supabase.co', key: 'sb_publishable_uOBwP5-BbK7keBuq3gsMAg_Oil1yg6O' };
const BUILT_SB_URL = PUBLIC_SB.url || (typeof __SUPABASE_URL__ === 'string' ? __SUPABASE_URL__ : '');
const BUILT_SB_KEY = PUBLIC_SB.key || (typeof __SUPABASE_ANON_KEY__ === 'string' ? __SUPABASE_ANON_KEY__ : '');

export interface RegionEnv {
  /** Pages 비밀값. 있어야만 센다 (DB private_settings 의 해시와 맞아야 함) */
  REGION_STAT_TOKEN?: string;
  /** 있으면 빌드 값 대신 (로컬 확인용) */
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
}
type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;
const netFetch: FetchFn = (input, init) => fetch(input, init);
export interface WaitCtx {
  waitUntil(p: Promise<unknown>): void;
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
/** rate_take 와 같은 모양의 IP 해시 (원본 IP 는 DB 로 보내지 않는다). IP 를 모르면 null */
async function clientHash(req: Request): Promise<string | null> {
  const ip = req.headers.get('cf-connecting-ip')?.trim();
  if (!ip) return null;
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${ip}:marathon-calendar-region`)));
}

const noContent = () => new Response(null, { status: 204, headers: { 'Cache-Control': 'private, no-store' } });

/**
 * POST /api/visit 처리. fromSite = 우리 사이트 안에서 부른 요청인가(site.ts 의 sameSite) — 아니면 세지 않는다.
 * ctx 가 있으면 응답을 먼저 보내고 뒤에서 센다(waitUntil), 없으면(테스트·로컬) 기다렸다 센다.
 */
export async function visitRoute(
  req: Request,
  env: RegionEnv,
  ctx: WaitCtx | undefined,
  fromSite: boolean,
  fetchFn: FetchFn = netFetch,
): Promise<Response> {
  try {
    if (req.method !== 'POST' || !fromSite) return noContent();
    const token = env.REGION_STAT_TOKEN?.trim();
    const sbUrl = BUILT_SB_URL || env.SUPABASE_URL || '';
    const sbKey = BUILT_SB_KEY || env.SUPABASE_ANON_KEY || '';
    if (!token || !sbUrl || !sbKey) return noContent();
    if (BOT_UA.test(req.headers.get('User-Agent') ?? '')) return noContent();
    const key = regionKey((req as unknown as { cf?: CfGeo }).cf);
    if (!key) return noContent();
    const client = await clientHash(req);
    const job = fetchFn(`${sbUrl.replace(/\/+$/, '')}/rest/v1/rpc/stat_region_hit`, {
      method: 'POST',
      headers: { apikey: sbKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_key: key, p_token: token, p_client: client }),
    }).then(
      () => undefined,
      () => undefined,
    );
    if (ctx) ctx.waitUntil(job);
    else await job;
  } catch {
    // 집계 실패는 방문자에게 보이지 않는다
  }
  return noContent();
}
