/**
 * '러너' 화면 스크린샷: node scripts/rank-shots.mjs [http://localhost:5199]
 * 개발 서버(npm run dev -- --port 5199)를 먼저 띄운다. 가짜 데이터(?rmock=1)와 로그인 흉내(?amock=member|admin)로 찍는다.
 * 브라우저는 agent-browser CLI (이 저장소엔 playwright 패키지가 없어 같은 Chromium 자동화 도구를 쓴다).
 * 결과: .duo-data/rank-<무엇>-<ko|en>-<폭>.png  +  폭마다 가로 넘침 검사(창·문서 scrollWidth > clientWidth 면 실패 목록에 적는다).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const BASE = (process.argv[2] ?? 'http://localhost:5199').replace(/\/+$/, '');
const OUT = new URL('../.duo-data/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const SESSION = 'rank-shots';
const ab = (...args) => execFileSync('agent-browser', ['--session', SESSION, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evalJs = (js) => ab('eval', js);

const WIDTHS = [360, 390, 1280];
const LANGS = ['ko', 'en'];
const overflow = [];

/** 열린 창(dialog)과 문서의 가로 넘침 */
const OVERFLOW_JS = `(() => {
  const d = document.querySelector('dialog[open]');
  const bad = [];
  if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) bad.push('document');
  if (d && d.scrollWidth > d.clientWidth + 1) bad.push('dialog');
  // 창 안에서 오른쪽 끝을 넘는 요소 (가로로 밀어 보는 칩 줄 안은 뺀다)
  if (d) {
    const right = d.getBoundingClientRect().right + 1;
    for (const el of d.querySelectorAll('*')) {
      // 가로로 밀어 보는 칩·탭 줄, svg 안(확대한 지도 밖 나라 모양은 svg 가 잘라 보인다)은 뺀다
      if (el.closest('[role=group],[role=tablist]') || (el instanceof SVGElement && !(el instanceof SVGSVGElement))) continue;
      const r = el.getBoundingClientRect();
      if (r.width && r.right > right) { bad.push((el.className && String(el.className).slice(0, 60)) || el.tagName); break; }
    }
  }
  return JSON.stringify(bad);
})()`;

/** 글자로 버튼 누르기. 창이 열려 있으면 창 안에서만 찾고, 아직 안 그려졌으면 3초까지 다시 찾는다 */
async function clickText(text, sel = 'button') {
  for (let i = 0; i < 15; i++) {
    const ok = evalJs(
      `(() => { const root = document.querySelector('dialog[open]') ?? document; const b = [...root.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.trim().startsWith(${JSON.stringify(text)}) && x.offsetParent !== null); if (b) b.click(); return !!b; })()`,
    );
    if (ok === 'true') return true;
    await sleep(200);
  }
  console.warn(`  (못 찾음: ${text})`);
  return false;
}

/** 창 안을 내려 아랫부분도 찍는다 (390px 만) */
async function shotDown(name, lang, w) {
  if (w !== 390) return;
  for (const [i, y] of [[1, 650], [2, 1300]]) {
    evalJs(`(() => { const d = document.querySelector('dialog[open]'); if (d) d.scrollTop = ${y}; return true; })()`);
    await shot(`${name}-down${i}`, lang, w);
  }
  evalJs(`(() => { const d = document.querySelector('dialog[open]'); if (d) d.scrollTop = 0; return true; })()`);
}

async function shot(name, lang, w) {
  await sleep(900);
  const bad = JSON.parse(JSON.parse(evalJs(OVERFLOW_JS)));
  if (bad.length) overflow.push(`${name}-${lang}-${w}: ${bad.join(', ')}`);
  const file = `${OUT}rank-${name}-${lang}-${w}.png`;
  ab('screenshot', file);
  console.log('📸', file.replace(OUT, '.duo-data/'), bad.length ? `⚠ 넘침 ${bad.join(',')}` : '');
}

async function open(path, w) {
  ab('set', 'viewport', String(w), w >= 1280 ? '900' : '780');
  ab('open', `${BASE}${path}`);
  await sleep(1800);
}

const T = {
  ko: { runners: '많이 뛴 러너', all: '전체 (미인증 표시)', overall: '종합', bars: '막대', world: '세계', admin: '관리', adminTab: '러너' },
  en: { runners: 'Most-raced runners', all: 'All (unverified marked)', overall: 'Overall', bars: 'Bars', world: 'World', admin: '관리', adminTab: '러너' },
};

try {
  // 흉내 기록·설정을 비우고 시작 (rmock=reset)
  await open('/runners?tab=region&rmock=reset&amock=member', 390);
  for (const w of WIDTHS)
    for (const lang of LANGS) {
      const p = lang === 'en' ? '/en' : '';
      const q = 'rmock=1&amock=member&nick=%EB%9F%AC%EB%84%88%EB%B3%B8%EC%9D%B8';
      await open(`${p}/runners?tab=region&${q}`, w);
      await shot('region', lang, w);
      await shotDown('region', lang, w);
      if (w === 390) {
        await clickText(T[lang].bars);
        await shot('region-bars', lang, w);
      }
      await open(`${p}/runners?tab=map&${q}`, w);
      await shot('mymap', lang, w);
      await shotDown('mymap', lang, w);
      if (w !== 1280) {
        await clickText(T[lang].world);
        await sleep(2000); // 세계 지도 파일(800KB) 받는 시간
        await shot('mymap-world', lang, w);
      }
      await clickText(T[lang].runners);
      await shot('runners', lang, w);
      // 1위 러너 지도
      evalJs(`(() => { const b = document.querySelector('dialog[open] ol button'); if (b) b.click(); return !!b; })()`);
      await shot('runner-map', lang, w);
      await open(`${p}/runners?tab=rank&${q}`, w);
      await shot('rank', lang, w);
      await shotDown('rank', lang, w);
      await clickText(T[lang].all);
      await clickText(T[lang].overall);
      await shot('rank-all', lang, w);
      await open(`${p}/runners?tab=settings&${q}`, w);
      await shot('settings', lang, w);
      // 공개 켜기: 출생연도 적고 스위치
      evalJs(`(() => { const i = document.querySelector('dialog[open] input[inputmode=numeric]'); if (!i) return false; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, '1984'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
      await sleep(200);
      evalJs(`(() => { const s = document.querySelector('dialog[open] [role=switch]'); if (s && s.getAttribute('aria-checked') !== 'true') s.click(); return !!s; })()`);
      await shot('settings-on', lang, w);
      await shotDown('settings-on', lang, w);
    }
  // 비로그인 완주 지도 · 관리자 지역 통계 (관리 화면은 한국어만)
  await open('/runners?tab=map&rmock=1', 390);
  await shot('map-loggedout', 'ko', 390);
  for (const w of WIDTHS) {
    await open('/?rmock=1&amock=admin', w);
    if (w >= 768) await clickText(T.ko.admin);
    else {
      evalJs(`(() => { const b = document.querySelector('header button[aria-haspopup], header button[aria-expanded]'); if (b) b.click(); return !!b; })()`);
      await sleep(400);
      evalJs(`(() => { const b = document.querySelector('[data-menu-item=admin] button, [data-menu-item=admin]'); if (b) b.click(); return !!b; })()`);
    }
    await sleep(1200);
    await clickText(T.ko.adminTab, '[role=tab]');
    await shot('admin', 'ko', w);
    await shotDown('admin', 'ko', w);
  }
} finally {
  try {
    ab('close');
  } catch {
    /* 이미 닫힘 */
  }
}
if (overflow.length) {
  console.log('\n가로 넘침:\n' + overflow.join('\n'));
  process.exitCode = 1;
} else console.log('\n가로 넘침 없음');
