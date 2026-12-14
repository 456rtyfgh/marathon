/**
 * 대회 데이터 나누기. 원본 public/data.json(DB 사본, scripts/snapshot.mjs)은 빌드 입력으로만 쓰고
 *  - 목록 파일 /d/<hash>.json  : 첫 화면·목록·지도·검색에 필요한 필드만 (앱이 받는다)
 *  - 전체 파일 /d/f-<hash>.json: 원본 전체 (워커만 env.ASSETS 로 읽는다 — 공개 요청은 404, worker/site.ts)
 * 로 dist/d/ 에 쓴다. 이름은 내용 sha256 앞 16자라 데이터가 바뀌면 주소도 바뀐다.
 * 같은 입력 → 같은 이름이라 vite.config.ts·prerender.mjs·pages.mjs 가 따로 불러도 값이 같다.
 *
 * 워커 CPU 줄이기: 워커가 요청마다 9.6MB 전체 파일을 파싱하지 않게, 같은 내용을 작은 조각으로도 dist/d/x-<전체 파일 해시>/ 에 쓴다 (buildParts).
 *  - s<NN>.json : 대회 id 해시(shardOf)로 나눈 전체 필드 대회 묶음 {races}   — 대회 상세 SSR·/r/<id>.json·/cal 이 id 하나에 한 묶음만 읽는다
 *  - meta.json  : {agencies, packages, costs} (전부 합쳐 17KB)
 *  - names.json : [{id,name_ko,name_en}] 전 대회 (러닝톡 페이지가 대회 이름 표시에만 쓴다)
 *  - g-<kr|국가코드|YYYY-MM>.json : '관련 대회' 후보 (줄에 쓰는 필드만 + 원래 순서 i). 같은 지역(국내는 한 묶음, 해외는 나라)·같은 달
 * 조각 이름이 전체 파일 해시를 품고 있어 데이터가 바뀌면 이름도 바뀐다 → 워커 안 메모리 캐시를 시간으로 만료시킬 필요가 없다.
 * /d/ 아래는 워커가 목록 파일 말고는 공개 요청에 404 를 주고, 워커 자신은 env.ASSETS 로 읽는다.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_NOTICE } from '../src/lib/notice.ts';

/** 목록 파일에 남기는 대회 필드 (목록 줄·정렬·지도·검색·취소 표시가 쓰는 것) */
export const LIST_FIELDS = [
  'id',
  'name_ko',
  'name_en',
  'city_ko',
  'country_ko',
  'country_code',
  'region',
  'race_date',
  'date_confidence',
  'is_major',
  'entry_type',
  'entry_opens',
  'entry_closes',
  'entry_confidence',
  'entry_fee',
  'entry_fee_currency',
  'distances',
  'field_size',
  'flight_hours',
  'discipline',
  'elevation_gain',
  'sold_out_on',
  'subregion',
  // 기념품 글은 검색(색인)이 쓴다. 출처·확인일은 상세에서만.
  // 목록 '파일'에는 넣지 않고 따로 기념품 파일(/d/v-<hash>.json)로 낸다 — 목록 파일의 30% 라 첫 화면이 그만큼 늦게 떴다 (2026-12-14).
  // 메모리의 list(검사 스크립트용)에는 그대로 둔다. 앱은 목록을 그린 뒤 기념품 파일을 받아 합친다(src/lib/data.ts loadSouvenirs).
  'souvenir_status',
  'souvenir_ko',
  'souvenir_en',
];
/** 목록 파일에서 빼서 기념품 파일로 보내는 필드 */
export const SOUVENIR_FIELDS = ['souvenir_status', 'souvenir_ko', 'souvenir_en'];
/** 목록 파일에서 빠지는 대회 필드 (대회를 열 때 /r/<id>.json 으로 받는다). notes_ko 는 취소 태그만 남는다 */
export const DETAIL_FIELDS = ['official_url', 'source_url', 'notes_ko', 'notes_en', 'course', 'last_verified'];

/** src/lib/util.ts 의 CANCEL_TAG_RE 와 같은 규칙 */
const CANCEL_TAG_RE = /^\s*\[(취소|중단)\]/;

const hash16 = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);

function listRace(r) {
  const o = {};
  for (const k of LIST_FIELDS) if (k in r) o[k] = r[k];
  const tag = r.notes_ko?.match(CANCEL_TAG_RE);
  if (tag) o.notes_ko = `[${tag[1]}]`;
  return o;
}

/** 대회 id → 묶음 번호. worker/site.ts 의 shardOf 와 같은 식이어야 한다 (FNV-1a 32비트) */
export const SHARDS = 128;
export function shardOf(id) {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return h % SHARDS;
}
/** 전체 파일 이름(/d/f-<해시>.json) → 조각 폴더 (/d/x-<해시>) */
export const partsBase = (fullPath) => `/d/x-${fullPath.slice('/d/f-'.length, -'.json'.length)}`;
const shardName = (n) => `s${String(n).padStart(3, '0')}.json`;
/** '관련 대회' 묶음 이름: 국내는 kr, 해외는 국가 코드 소문자 (국가 코드가 없으면 없음), 달은 YYYY-MM */
export const areaKeyOf = (r) => (r.country_code === 'KR' ? 'kr' : r.country_code ? r.country_code.toLowerCase() : null);

/** '관련 대회' 줄(worker/site.ts relatedPick·raceLi·raceLiEn)이 읽는 필드만 */
const RELATED_FIELDS = ['id', 'name_ko', 'name_en', 'city_ko', 'country_ko', 'country_code', 'race_date'];
function relatedRace(r) {
  const o = {};
  for (const k of RELATED_FIELDS) if (k in r) o[k] = r[k];
  return o;
}

/** 워커용 조각들: { 파일이름: 내용(JSON 문자열) } */
export function buildParts(snap) {
  const out = {};
  const shards = Array.from({ length: SHARDS }, () => []);
  // '관련 대회' 후보는 relatedPick 이 실제로 쓸 수 있는 것만 둔다 (결과는 예전과 같다):
  //  - 취소·중단 대회는 어느 쪽에도 안 나온다(ok) → 뺀다
  //  - 지역 목록은 race_date >= 오늘 만 → 오늘은 데이터를 뜬 날(generated_at, UTC 날짜 ≤ 한국 날짜)보다 이르지 않으니 그 전 날짜는 뺀다
  //  - 같은 달 목록은 날짜순 앞 8개(자기 자신 1 + 위 지역 목록에 이미 나온 8개를 빼고도 8개가 남게 17개). 같은 날짜로 이어지는 건 모두 둔다
  const since = (snap.generated_at ?? '').slice(0, 10);
  const byDate = (a, b) => a.race_date.localeCompare(b.race_date) || a.name_ko.localeCompare(b.name_ko, 'ko');
  const area = new Map();
  const month = new Map();
  const push = (m, key, race) => {
    if (!m.has(key)) m.set(key, []);
    m.get(key).push(race);
  };
  snap.races.forEach((r, i) => {
    shards[shardOf(r.id)].push(r);
    // 후보가 하나도 없는 지역·달도 빈 묶음([])을 쓴다: 파일이 없으면 Pages 가 index.html(200)을 돌려줘
    // 워커가 그 대회 페이지를 열 때마다 HTML 을 받아 JSON 파싱에 실패하고(실패는 기억 안 함) 다시 시도하게 된다
    const a = areaKeyOf(r);
    const ym = r.race_date.slice(0, 7);
    if (a && !area.has(a)) area.set(a, []);
    if (!month.has(ym)) month.set(ym, []);
    if (CANCEL_TAG_RE.test(r.notes_ko ?? '')) return;
    const lr = { ...relatedRace(r), i };
    if (a && r.race_date >= since) push(area, a, lr);
    push(month, ym, lr);
  });
  const groups = new Map();
  for (const [k, v] of area) groups.set(`g-${k}.json`, v);
  for (const [k, v] of month) {
    v.sort(byDate);
    const edge = v.length ? v[Math.min(16, v.length - 1)].race_date : '';
    const keep = v.filter((x) => x.race_date <= edge);
    groups.set(`g-${k}.json`, keep);
  }
  shards.forEach((races, n) => (out[shardName(n)] = JSON.stringify({ races })));
  for (const [k, v] of groups) out[k] = JSON.stringify(v);
  out['meta.json'] = JSON.stringify({ agencies: snap.agencies ?? [], packages: snap.packages ?? [], costs: snap.costs ?? [] });
  out['names.json'] = JSON.stringify(snap.races.map((r) => ({ id: r.id, name_ko: r.name_ko, name_en: r.name_en })));
  return out;
}

export function splitData(snap) {
  const list = { _notice: DATA_NOTICE, generated_at: snap.generated_at, races: snap.races.map(listRace) };
  const full = { _notice: DATA_NOTICE, ...snap };
  // 목록 파일: 기념품 필드를 뺀 것. 기념품 파일: { id: [status, ko, en] } (값이 있는 대회만)
  const liteRaces = list.races.map((r) => {
    const o = { ...r };
    for (const k of SOUVENIR_FIELDS) delete o[k];
    return o;
  });
  const souv = {};
  for (const r of list.races) {
    if (!r.souvenir_status && !r.souvenir_ko && !r.souvenir_en) continue;
    souv[r.id] = [r.souvenir_status ?? null, r.souvenir_ko ?? null, r.souvenir_en ?? null];
  }
  const listJson = JSON.stringify({ ...list, races: liteRaces });
  const souvJson = JSON.stringify({ _notice: DATA_NOTICE, souvenirs: souv });
  const fullJson = JSON.stringify(full);
  return {
    list,
    full,
    listJson,
    souvJson,
    fullJson,
    listPath: `/d/${hash16(listJson)}.json`,
    souvPath: `/d/v-${hash16(souvJson)}.json`,
    fullPath: `/d/f-${hash16(fullJson)}.json`,
  };
}

export function readSplit() {
  return splitData(JSON.parse(readFileSync(new URL('../public/data.json', import.meta.url), 'utf8')));
}

/** dist/d/ 에 두 파일을 쓰고(예전 것은 지움) dist/data.json 을 지운다 */
export function writeSplit(distDir) {
  const s = readSplit();
  const dir = join(distDir, 'd');
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) rmSync(join(dir, f), { recursive: true });
  writeFileSync(join(distDir, s.listPath), s.listJson);
  writeFileSync(join(distDir, s.souvPath), s.souvJson);
  writeFileSync(join(distDir, s.fullPath), s.fullJson);
  // 워커용 작은 조각들 (위 머리말). 원본 스냅샷을 그대로 나눈다 — s.full 에서 _notice 만 뺀 것과 같다
  const base = partsBase(s.fullPath);
  mkdirSync(join(distDir, base), { recursive: true });
  const parts = buildParts(s.full);
  for (const [name, body] of Object.entries(parts)) writeFileSync(join(distDir, base, name), body);
  rmSync(join(distDir, 'data.json'), { force: true });
  return { listPath: s.listPath, souvPath: s.souvPath, fullPath: s.fullPath, partsBase: base, shards: SHARDS, partFiles: Object.keys(parts).length };
}
