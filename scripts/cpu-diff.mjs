/**
 * main(배포 중인 origin/main)과 이 브랜치의 응답 비교: 상태코드·본문 바이트·헤더.
 *   node scripts/cpu-diff.mjs --prepare-main     # origin/main 을 .duo-data/cpu-main 에 풀고(git archive) 빌드까지
 *   node scripts/cpu-diff.mjs                    # 먼저 이 브랜치 npm run build. 비교 → .duo-data/cpu-diff.md
 *   node scripts/cpu-diff.mjs --tests .duo-data/cpu-main --out .duo-data/tests-main.json   # 기존 테스트·oxlint·tsc 결과 기록
 * 옵션: --main-dist <dir>(기본 .duo-data/cpu-main/dist)  --new-dist <dir>(기본 dist)  --out <md>
 *
 * - 두 dist 를 복사본(.duo-data/cpu-diff-run/{main,new})으로 떠서 각각 다른 포트의 wrangler pages dev 로 띄운다
 *   (HTMLRewriter·_routes.json·_headers·Cache API 까지 실제와 같게). 다른 세션이 빌드로 dist 를 덮어써도 안 섞인다.
 * - 러닝톡은 진짜 Supabase 대신 127.0.0.1 가짜 서버(빈 목록·없는 글)를 두 쪽에 똑같이 넣는다.
 * - 엣지 캐시 대상 경로는 새 쪽에 두 번 요청해 첫(미적중)·둘째(적중) 응답이 같은지도 본다.
 * - 끝나면(실패해도) wrangler 둘과 가짜 서버를 끈다. .duo-data 는 git 무시 폴더.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';

const root = new URL('../', import.meta.url).pathname;
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const mainDir = resolve(root, '.duo-data/cpu-main');

// ── main 준비: git archive origin/main → .duo-data/cpu-main, node_modules 링크, 빌드 ──
if (args.includes('--prepare-main')) {
  rmSync(mainDir, { recursive: true, force: true });
  mkdirSync(mainDir, { recursive: true });
  const tar = execFileSync('git', ['archive', '--format=tar', 'origin/main'], { cwd: root, maxBuffer: 1 << 30 });
  execFileSync('tar', ['-xf', '-', '-C', mainDir], { input: tar });
  // node_modules 는 링크하지 않는다: 모듈·npx 는 상위 폴더(이 저장소)의 node_modules 로 풀린다.
  // 링크를 두면 git 저장소가 아닌 이 복사본에선 Tailwind 가 .gitignore 를 안 쓰고 node_modules 까지 훑어 CSS(→ JS 해시)가 달라진다.
  // Supabase 주소·키 파일이 있으면 같은 조건이 되게 복사 (값은 출력하지 않는다)
  for (const f of ['.duo-data/snap.env', '.env']) {
    if (existsSync(join(root, f))) {
      mkdirSync(join(mainDir, '.duo-data'), { recursive: true });
      cpSync(join(root, f), join(mainDir, f));
    }
  }
  console.log(`main(${execFileSync('git', ['rev-parse', '--short', 'origin/main'], { cwd: root }).toString().trim()}) 빌드 중: ${mainDir}`);
  execFileSync('npm', ['run', 'build'], { cwd: mainDir, stdio: ['ignore', 'ignore', 'inherit'] });
  console.log('main 빌드 끝');
  process.exit(0);
}

// ── 기존 테스트·oxlint·tsc 결과를 JSON 으로 (cpu-tests.md 의 main/새 코드 비교용) ──
//   node scripts/cpu-diff.mjs --tests <폴더> --out <json>   (폴더 기본: 이 저장소)
if (args.includes('--tests')) {
  const dir = resolve(root, opt('--tests', '.') ?? '.');
  const out = resolve(root, opt('--out', '.duo-data/tests-new.json'));
  const sh = (cmd, a) => {
    const r = spawnSyncSafe(cmd, a, dir);
    return { status: r.status, lines: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split('\n').filter(Boolean) };
  };
  const res = {};
  const { readdirSync } = await import('node:fs');
  for (const f of readdirSync(join(dir, 'scripts')).filter((x) => x.endsWith('-test.mjs')).sort()) {
    const r = sh('node', [`scripts/${f}`]);
    res[f] = { exit: r.status, last: (r.lines.at(-1) ?? '').slice(0, 100) };
    console.log(`${f}: ${r.status} ${res[f].last}`);
  }
  const al = sh('node', ['--test', 'worker/alerts/']);
  res['node --test worker/alerts/'] = { exit: al.status, last: al.lines.filter((l) => /^# (pass|fail) \d+/.test(l)).join(' ') };
  // oxlint: 경고 수 + 경고가 난 파일 중 origin/main 과 달라진 파일(= 새 경고 후보).
  // .duo-data 아래 main 복사본은 저장소 .gitignore 에 걸려 oxlint 가 파일을 못 찾는다 → 그때는 "측정 불가" 로 남긴다
  const ox = sh('npx', ['oxlint']);
  const warnLines = ox.lines.filter((l) => /^\S.*:\d+:\d+: (warning|error)/.test(l));
  if (ox.lines.some((l) => /No files found to lint/.test(l))) res['npx oxlint'] = { exit: ox.status, last: '측정 불가(상위 .gitignore 에 걸린 복사본)' };
  else {
    const changed = new Set(spawnSyncSafe('git', ['diff', '--name-only', 'origin/main'], dir).stdout?.split('\n').filter(Boolean) ?? []);
    for (const f of (spawnSyncSafe('git', ['ls-files', '--others', '--exclude-standard'], dir).stdout ?? '').split('\n').filter(Boolean)) changed.add(f);
    const files = [...new Set(warnLines.map((l) => l.split(':')[0]))];
    const fresh = files.filter((f) => changed.has(f));
    res['npx oxlint'] = { exit: ox.status, last: `경고·오류 ${warnLines.length}건, 바뀐 파일의 경고 ${fresh.length ? fresh.join(',') : '0'}` };
  }
  const tsc = sh('npx', ['tsc', '-b']);
  res['npx tsc -b'] = { exit: tsc.status, last: `${tsc.lines.filter((l) => /error TS/.test(l)).length} errors` };
  for (const k of ['node --test worker/alerts/', 'npx oxlint', 'npx tsc -b']) console.log(`${k}: ${res[k].exit} ${res[k].last}`);
  mkdirSync(resolve(out, '..'), { recursive: true });
  writeFileSync(out, JSON.stringify(res, null, 1));
  process.exit(0);
}
function spawnSyncSafe(cmd, a, cwd) {
  return spawnSync(cmd, a, { cwd, encoding: 'utf8', timeout: 300000, maxBuffer: 1 << 28, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' } });
}

const mainDist = resolve(root, opt('--main-dist', '.duo-data/cpu-main/dist'));
const newDist = resolve(root, opt('--new-dist', 'dist'));
const outMd = resolve(root, opt('--out', '.duo-data/cpu-diff.md'));
for (const [n, d] of [['main', mainDist], ['new', newDist]]) {
  if (!existsSync(join(d, '_worker.js'))) {
    console.error(`${n} dist 에 _worker.js 가 없습니다: ${d}${n === 'main' ? ' (먼저 --prepare-main)' : ' (먼저 npm run build)'}`);
    process.exit(1);
  }
}
const run = resolve(root, '.duo-data/cpu-diff-run');
rmSync(run, { recursive: true, force: true });
cpSync(mainDist, join(run, 'main'), { recursive: true });
cpSync(newDist, join(run, 'new'), { recursive: true });

// ── 샘플 대회: 여러 경우가 섞이게 ──
const races = JSON.parse(readFileSync(join(root, 'public/data.json'), 'utf8')).races;
const CANCEL = /^\s*\[(취소|중단)\]\s*/;
const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const pickers = [
  ['한국 대회', (r) => r.country_code === 'KR' && r.race_date >= today],
  ['메이저', (r) => r.is_major],
  ['취소·중단', (r) => r.notes_ko && CANCEL.test(r.notes_ko)],
  ['날짜 예상', (r) => r.date_confidence === 'expected'],
  ['날짜 미정(tbc)', (r) => r.date_confidence === 'tbc'],
  ['매진', (r) => r.sold_out_on],
  ['트레일', (r) => r.discipline === 'trail'],
  ['지난 대회', (r) => r.race_date < today],
  ['긴 id', (r) => r.id.length > 30],
  ['숫자로 시작 id', (r) => /^\d/.test(r.id)],
  ['영문명 빈칸', (r) => !r.name_en?.trim()],
  ['접수 중', (r) => r.entry_opens && r.entry_closes && r.entry_opens <= today && today <= r.entry_closes],
  ['해외 일본', (r) => r.country_code === 'JP'],
  ['해외 미국', (r) => r.country_code === 'US'],
  ['유럽', (r) => r.region === 'europe'],
  ['기념품 정보', (r) => r.souvenir_status],
  ['고도 정보', (r) => r.elevation_gain],
  ['참가비 있음', (r) => r.entry_fee],
  ['메모 영어', (r) => r.notes_en?.trim()],
  ['아무거나', () => true],
];
const used = new Set();
const sample = [];
for (const [why, f] of pickers) {
  const r = races.find((x) => !used.has(x.id) && f(x)) ?? races.find((x) => !used.has(x.id));
  used.add(r.id);
  sample.push({ why: races.some((x) => f(x)) ? why : `${why}(해당 없음→대체)`, id: r.id });
}

const SAME = (base) => ({ 'Sec-Fetch-Site': 'same-origin', Referer: `${base}/` });
/** [이름, 경로, 헤더 만드는 함수?, 캐시 대상(두 번 요청)?] */
const cases = [
  ['홈 ko', '/'],
  ['홈 en', '/en/'],
  ...sample.slice(0, 12).map((s) => [`대회 ko · ${s.why}`, `/r/${s.id}`, null, true]),
  ...sample.slice(12).map((s) => [`대회 en · ${s.why}`, `/en/r/${s.id}`, null, true]),
  ['대회 ko · 쿠키 있음(캐시 우회)', `/r/${sample[0].id}`, () => ({ Cookie: '_ga=GA1.1.1' })],
  ['대회 en · 영어 대체', `/en/r/${sample[0].id}`, null, true],
  ['대회 쿼리 붙음', `/r/${sample[1].id}?utm_source=x`, null, true],
  ['없는 대회 ko (404 페이지)', '/r/no-such-race-zz', null, true],
  ['없는 대회 en (404 페이지)', '/en/r/no-such-race-zz', null, true],
  ['끝 슬래시 301', `/r/${sample[0].id}/`],
  ['en 끝 슬래시 301', `/en/r/${sample[0].id}/`],
  ['대회 상세 JSON (사이트 안)', `/r/${sample[0].id}.json`, SAME],
  ['대회 상세 JSON (외부 → 403)', `/r/${sample[0].id}.json`],
  ['캘린더 .ics', `/cal/${sample[0].id}.ics`],
  ['/sitemap.xml', '/sitemap.xml'],
  ['/robots.txt', '/robots.txt'],
  ['/runners', '/runners'],
  ['/thanks', '/thanks'],
  ['/terms', '/terms'],
  ['/rss.xml', '/rss.xml'],
  ['/llms.txt', '/llms.txt'],
  ['없는 정적 경로', '/no-such-page-zz'],
  ['/data.json (404)', '/data.json'],
  ['/api/push/key', '/api/push/key'],
  ['/api/nope', '/api/nope'],
  ['/api/community (외부 → 403)', '/api/community'],
  ['/api/community (사이트 안)', '/api/community', SAME],
  ['/api/admin/ga (토큰 없음)', '/api/admin/ga?range=7d'],
  ['/api/admin/thanks-mail (토큰 없음)', '/api/admin/thanks-mail'],
  ['/unsubscribe (토큰 없음)', '/unsubscribe'],
  ['러닝톡 목록', '/community', null, true],
  ['러닝톡 en 목록', '/en/community', null, true],
  ['러닝톡 없는 글', '/community/00000000-0000-4000-8000-000000000003', null, true],
  ['러닝톡 끝 슬래시 301', '/community/'],
];

// 목록 파일(/d/<hash>.json): 두 빌드의 파일 이름이 같아야 같은 데이터 — 각자 _worker.js 의 경로로 요청
const listPathOf = (dir) => readFileSync(join(dir, '_worker.js'), 'utf8').match(/"(\/d\/[0-9a-f]{8,}\.json)"/)?.[1] ?? null;
const lpMain = listPathOf(join(run, 'main'));
const lpNew = listPathOf(join(run, 'new'));

// ── 가짜 Supabase (러닝톡) ──
const sb = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/rest/v1/rpc/community_list') return res.end('[]');
    if (req.url === '/rest/v1/rpc/community_post') return res.end('null');
    res.statusCode = 404;
    res.end('{}');
  });
});
await new Promise((r) => sb.listen(0, '127.0.0.1', r));
const sbPort = sb.address().port;

const procs = [];
function startPages(dir, port, persist) {
  const p = spawn(
    'npx',
    ['wrangler', 'pages', 'dev', dir, '--port', String(port), '--inspector-port', String(port + 1000), '--ip', '127.0.0.1', '--persist-to', persist, '--binding', `COMMUNITY_SUPABASE_URL=http://127.0.0.1:${sbPort}`],
    { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GA_SERVICE_ACCOUNT: '' } },
  );
  p.log = '';
  p.stdout.on('data', (d) => (p.log += d));
  p.stderr.on('data', (d) => (p.log += d));
  procs.push(p);
  return p;
}
function stopAll() {
  for (const p of procs) {
    try {
      process.kill(-p.pid, 'SIGTERM');
    } catch {
      /* 이미 꺼짐 */
    }
  }
  sb.close();
}
process.on('SIGINT', () => {
  stopAll();
  process.exit(130);
});

const PM = Number(process.env.CPU_DIFF_PORT || 8871);
const PN = PM + 1;
const BM = `http://127.0.0.1:${PM}`;
const BN = `http://127.0.0.1:${PN}`;
// 비교에서 빼는 헤더: 요청마다 달라지는 값·로컬 서버 표시
const SKIP_H = new Set(['date', 'age', 'cf-ray', 'cf-cache-status', 'server', 'report-to', 'nel', 'connection', 'keep-alive', 'transfer-encoding']);
const headObj = (h) => Object.fromEntries([...h].filter(([k]) => !SKIP_H.has(k) && !k.startsWith('cf-')).sort(([a], [b]) => a.localeCompare(b)));
async function get(base, path, headers = {}) {
  const r = await fetch(base + path, { headers, redirect: 'manual' });
  const buf = Buffer.from(await r.arrayBuffer());
  const h = headObj(r.headers);
  // 리다이렉트 Location 은 포트만 다르므로 기준 주소를 지운다
  if (h.location) h.location = h.location.replace(base, '<base>');
  return { status: r.status, body: buf, h, hit: r.headers.get('cf-cache-status') };
}
/**
 * 허용 차이: 빌드할 때마다 바뀌는 값(코드와 무관) — 이것만 지운 뒤 같으면 "같음(허용)".
 * RSS 의 <lastBuildDate> 는 scripts/rss.mjs 가 빌드 시각을 넣는다 (그래서 ETag 도 달라진다).
 */
const ALLOWED = [{ path: /^\/rss\.xml$/, why: 'RSS lastBuildDate = 빌드 시각', body: (b) => b.toString('utf8').replace(/<lastBuildDate>[^<]*<\/lastBuildDate>/, ''), headers: ['etag'] }];
const sha = (b) => createHash('sha1').update(b).digest('hex').slice(0, 10);
function firstDiff(a, b) {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  const s = (x) => x.subarray(Math.max(0, i - 60), i + 80).toString('utf8').replace(/\s+/g, ' ').replace(/\|/g, '\\|');
  return `@${i}: main「${s(a)}」 / new「${s(b)}」`;
}
function headDiff(a, b) {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  return keys.filter((k) => a[k] !== b[k]).map((k) => `${k}: ${a[k] ?? '(없음)'} → ${b[k] ?? '(없음)'}`);
}

const rows = [];
let same = 0;
let diff = 0;
const notes = [];
try {
  startPages(join(run, 'main'), PM, join(run, 'state-main'));
  startPages(join(run, 'new'), PN, join(run, 'state-new'));
  for (const [i, base] of [BM, BN].entries()) {
    let up = false;
    for (let t = 0; t < 180 && !up; t++) {
      await new Promise((r) => setTimeout(r, 500));
      up = await fetch(`${base}/robots.txt`).then((r) => r.ok, () => false);
    }
    if (!up) throw new Error(`wrangler pages dev(${i ? 'new' : 'main'}) 가 안 떴습니다:\n${procs[i].log.slice(-2000)}`);
  }

  const all = [...cases];
  if (lpMain && lpMain === lpNew) all.push(['목록 /d/<list>.json (사이트 안)', lpMain, SAME], ['목록 /d/<list>.json (외부 → 403)', lpMain]);
  else notes.push(`목록 파일 경로가 다름 main=${lpMain} new=${lpNew} — 데이터가 달라 비교 생략`);

  for (const [name, path, hdr, cacheable] of all) {
    const m = await get(BM, path, hdr ? hdr(BM) : {});
    const n = await get(BN, path, hdr ? hdr(BN) : {});
    // Referer 의 포트 차이는 응답에 안 섞인다 (sameSite 는 자기 주소와 비교)
    const hd = headDiff(m.h, n.h);
    const bodySame = m.body.equals(n.body);
    let second = '';
    let secondOk = true;
    if (cacheable) {
      const n2 = await get(BN, path, hdr ? hdr(BN) : {});
      const hd2 = headDiff(n.h, n2.h);
      secondOk = n2.status === n.status && n2.body.equals(n.body) && !hd2.length;
      second = `${secondOk ? '같음' : `다름 ${n2.status} ${hd2.join('; ')}${n2.body.equals(n.body) ? '' : ' 본문 ' + firstDiff(n.body, n2.body)}`} (${n2.hit ?? 'CF-Cache-Status 없음'})`;
    }
    let verdict = m.status === n.status && bodySame && !hd.length && secondOk ? '같음' : '다름';
    const al = ALLOWED.find((a) => a.path.test(path));
    if (verdict === '다름' && al && m.status === n.status && secondOk && al.body(m.body) === al.body(n.body) && hd.every((x) => al.headers.includes(x.split(':')[0])))
      verdict = `같음(허용: ${al.why})`;
    const ok = verdict.startsWith('같음');
    if (ok) same++;
    else diff++;
    rows.push({ name, path, ms: m.status, ns: n.status, len: `${m.body.length}/${n.body.length}`, hash: bodySame ? sha(m.body) : `${sha(m.body)}≠${sha(n.body)}`, hd, bodyNote: bodySame ? '' : firstDiff(m.body, n.body), second, ok, verdict });
    console.log(`${ok ? 'SAME' : 'DIFF'} ${m.status}/${n.status} ${path}${verdict !== '같음' ? ` ${verdict}` : ''}${ok ? '' : `  ${hd.join('; ')} ${bodySame ? '' : firstDiff(m.body, n.body).slice(0, 200)}`}${second ? ` [2nd ${second}]` : ''}`);
  }
} catch (e) {
  diff++;
  notes.push(`실행 실패: ${e instanceof Error ? e.message : e}`);
  console.error(e);
} finally {
  stopAll();
}

const esc = (s) => String(s).replace(/\|/g, '\\|');
const md = [
  '# main 대비 응답 비교 (cpu-diff)',
  '',
  `- 실행: ${new Date().toISOString()} · \`node scripts/cpu-diff.mjs\``,
  `- main: \`${mainDist.replace(root, '')}\` (origin/main 빌드) · new: \`${newDist.replace(root, '')}\` — 둘 다 \`wrangler pages dev\` (HTMLRewriter·_routes.json·_headers·Cache API 포함)`,
  '- 비교: 상태코드 · 본문 바이트(sha1) · 헤더(빼는 것: Date·Age·CF-*·Server·Report-To·NEL·연결 헤더, 301 Location 의 포트)',
  '- 러닝톡 Supabase 는 두 쪽 모두 같은 가짜(빈 목록·없는 글). "2번째" = 새 쪽에 같은 요청을 한 번 더 보낸 응답이 첫 응답과 같은지 + 그 응답의 CF-Cache-Status(HIT = 엣지 캐시 적중, siteFetch 안 돎).',
  '- 허용 차이: 빌드 시각처럼 코드와 무관하게 빌드마다 바뀌는 값만 (RSS lastBuildDate·그 ETag).',
  '',
  `**결과: ${rows.length}개 중 같음 ${same} · 다름 ${diff - (notes.some((x) => x.startsWith('실행 실패')) ? 1 : 0)}**`,
  ...notes.map((x) => `- ⚠ ${x}`),
  '',
  '| # | 경우 | 경로 | 상태 main/new | 바이트 main/new | 본문 sha1 | 헤더 차이 | 2번째(캐시) | 판정 |',
  '|---|---|---|---|---|---|---|---|---|',
  ...rows.map((r, i) => `| ${i + 1} | ${esc(r.name)} | \`${esc(r.path)}\` | ${r.ms}/${r.ns} | ${r.len} | ${r.hash} | ${esc(r.hd.join('; ') || '없음')} | ${esc(r.second || '—')} | ${r.ok ? r.verdict : '**다름**'} |`),
  '',
  ...(rows.some((r) => r.bodyNote) ? ['## 본문 차이 (첫 지점)', '', ...rows.filter((r) => r.bodyNote).map((r) => `- \`${esc(r.path)}\` ${r.bodyNote}`), ''] : []),
];
mkdirSync(resolve(outMd, '..'), { recursive: true });
writeFileSync(outMd, md.join('\n'));
rmSync(run, { recursive: true, force: true });
console.log(`\n${rows.length}개 중 같음 ${same}, 다름 ${diff} → ${outMd.replace(root, '')}`);
process.exit(diff ? 1 : 0);
