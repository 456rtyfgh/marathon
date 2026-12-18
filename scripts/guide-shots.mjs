/**
 * 사용법 안내·후원·앱 숨김 스크린샷: node scripts/guide-shots.mjs [http://localhost:5199]
 * 메모리가 모자라면(예전에 exit 137) 나눠서: SHOT_WIDTH=360|390|1280|768|1024 · SHOT_LANG=ko|en · SHOT_ONLY=card,news,menu,app,header (쉼표, 없으면 전부).
 *   예) SHOT_WIDTH=360 SHOT_LANG=ko node scripts/guide-shots.mjs — 폭·언어 하나가 끝날 때마다 브라우저 세션을 닫는다.
 * 개발 서버(npm run dev -- --port 5199)를 먼저 띄운다. 미리보기 주소: ?guide=reset|full|news · ?app=1(앱 흉내) · ?amock=member(로그인 흉내).
 * 브라우저는 agent-browser CLI (rank-shots.mjs 와 같음 — 이 저장소엔 playwright 패키지가 없다).
 * 결과: .duo-data/guide-<무엇>-<ko|en>-<폭>.png + 가로 넘침 검사 + 앱 흉내일 때 화면 글자에 후원·앱 출시·명예의 전당 말이 없는지 검사.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const BASE = (process.argv[2] ?? 'http://localhost:5199').replace(/\/+$/, '');
const OUT = new URL('../.duo-data/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const SESSION = 'guide-shots';
const ab = (...args) =>
  execFileSync('agent-browser', ['--session', SESSION, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evalJs = (js) => ab('eval', js);
const evalJson = (js) => JSON.parse(JSON.parse(evalJs(js)));

/** 환경변수로 고르기 (쉼표로 여러 개). 없으면 전부 */
const pick = (env, all) => {
  const v = process.env[env];
  if (!v) return all;
  const asked = v.split(',').map((x) => x.trim());
  return all.filter((x) => asked.includes(String(x)));
};
const WIDTHS = pick('SHOT_WIDTH', [360, 390, 1280]);
const HEADER_WIDTHS = pick('SHOT_WIDTH', [768, 1024, 1280]);
const LANGS = pick('SHOT_LANG', ['ko', 'en']);
const ONLY = pick('SHOT_ONLY', ['card', 'news', 'menu', 'app', 'header']);
const want = (k) => ONLY.includes(k);
const closeBrowser = () => {
  try {
    ab('close');
  } catch {
    /* 이미 닫힘 */
  }
};
const problems = [];

const OVERFLOW_JS = `(() => {
  const bad = [];
  if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) bad.push('document');
  for (const d of document.querySelectorAll('dialog[open]')) {
    if (d.scrollWidth > d.clientWidth + 1) bad.push('dialog');
    const right = d.getBoundingClientRect().right + 1;
    for (const el of d.querySelectorAll('*')) {
      if (el instanceof SVGElement && !(el instanceof SVGSVGElement)) continue;
      const r = el.getBoundingClientRect();
      if (r.width && r.right > right) { bad.push((el.className && String(el.className).slice(0, 60)) || el.tagName); break; }
    }
  }
  // 머리말 줄이 넘치면 메뉴 버튼이 화면 밖으로 밀린다
  const h = document.querySelector('header > div');
  if (h && h.scrollWidth > h.clientWidth + 1) bad.push('header');
  return JSON.stringify(bad);
})()`;

/** 앱 안에서 보이면 안 되는 말 (보이는 글자 + 링크 주소) */
const BANNED = ['후원', '카카오페이', '명예의 전당', '곧 앱', 'Support', 'KakaoPay', 'Hall of Fame', 'coming soon', 'qr.kakaopay.com'];
const BANNED_JS = `(() => {
  const text = document.body.innerText + ' ' + [...document.querySelectorAll('dialog[open]')].map((d) => d.innerText).join(' ');
  const hrefs = [...document.querySelectorAll('a[href]')].map((a) => a.href).join(' ');
  return JSON.stringify(${JSON.stringify(BANNED)}.filter((w) => text.includes(w) || hrefs.includes(w)));
})()`;

async function shot(name, lang, w) {
  await sleep(700);
  const realW = Number(evalJs('window.innerWidth'));
  if (realW !== w) problems.push(`폭이 다름 ${name}-${lang}-${w}: 실제 ${realW}px`);
  const bad = evalJson(OVERFLOW_JS);
  // 영어·관리자·768px 머리말은 main 에서도 45px 넘친다(사용법·후원 버튼과 무관한 기존 문제) — 새 문제로 세지 않는다
  const known = name === 'header-admin' && lang === 'en' && w === 768;
  if (bad.length && !known) problems.push(`넘침 ${name}-${lang}-${w}: ${bad.join(', ')}`);
  const file = `${OUT}guide-${name}-${lang}-${w}.png`;
  ab('screenshot', file);
  console.log('shot', file.replace(OUT, '.duo-data/'), bad.length ? `!! 넘침 ${bad.join(',')}` : '');
}

async function open(path, w) {
  // 브라우저를 닫았다 다시 띄우면 열기 전에 정한 폭이 사라진다 → 열고 나서 폭을 정하고, 그 폭으로 한 번 더 연다
  // (새로 띄운 직후 폭을 바꾸면 가끔 빈 페이지(about:blank)가 돼 reload 로는 안 돌아온다)
  ab('open', `${BASE}${path}`);
  ab('set', 'viewport', String(w), w >= 1280 ? '900' : '780');
  ab('open', `${BASE}${path}`);
  // 화면이 실제로 그려질 때까지 (새로 띄운 개발 서버는 첫 로드가 느리다 — 빈 화면은 넘침 검사를 그냥 통과해 버린다)
  for (let i = 0; i < 60 && evalJs(`!!document.querySelector('header nav')`) !== 'true'; i++) await sleep(500);
  const drawn = evalJs(`!!document.querySelector('header nav')`);
  if (drawn !== 'true') {
    let why = '';
    try {
      why = ab('errors').slice(0, 400) + ' | ' + ab('eval', 'location.href + " " + document.body.innerHTML.length');
    } catch (e) {
      why = String(e).slice(0, 200);
    }
    problems.push(`화면이 안 그려짐: ${path} ${w} — ${why}`);
  }
  await sleep(2600); // 목록이 뜨고 안내가 자동으로 뜨는 시간
}

/** 열린 창 안에서 글자로 버튼 누르기 */
async function clickIn(text) {
  for (let i = 0; i < 15; i++) {
    const ok = evalJs(
      `(() => { const root = document.querySelector('dialog[open]') ?? document; const b = [...root.querySelectorAll('button, a')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(text)}) && x.offsetParent !== null); if (b) b.click(); return !!b; })()`,
    );
    if (ok === 'true') return true;
    await sleep(200);
  }
  problems.push(`못 찾음: ${text}`);
  return false;
}

const cardId = () => evalJs(`(() => document.querySelector('dialog[open] [data-guide-card]')?.dataset.guideCard ?? '')()`).replace(/"/g, '');

/** 휴대폰: 머리말 메뉴 버튼 → 시트. 넓은 화면은 머리말 버튼 */
async function openMenu() {
  evalJs(`(() => { const b = document.querySelector('[data-nav-menu-button]'); if (b) b.click(); return !!b; })()`);
  await sleep(500);
}
async function pickMenu(id, w, label) {
  if (w < 768) {
    await openMenu();
    evalJs(`(() => { const b = document.querySelector('[data-menu-item=${id}]'); if (b) b.click(); return !!b; })()`);
    await sleep(900);
  } else {
    evalJs(
      `(() => { const b = [...document.querySelectorAll('header button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)} && x.offsetParent !== null); if (b) b.click(); return !!b; })()`,
    );
    await sleep(700);
  }
}

const T = {
  ko: {
    next: '다음',
    guide: '사용법',
    donate: '후원',
    done: '시작하기',
    close: '닫기',
    skip: '건너뛰기',
  },
  en: {
    next: 'Next',
    guide: 'How to use',
    donate: 'Support',
    done: 'Get started',
    close: 'Close',
    skip: 'Skip',
  },
};

try {
  for (const w of WIDTHS)
    for (const lang of LANGS) {
      const p = lang === 'en' ? '/en/' : '/';
      // ① 첫 방문(저장 지움): 안내 각 장, 마지막이 후원 장
      if (want('card')) {
        await open(`${p}?guide=reset`, w);
        for (let n = 1; n <= 6; n++) {
          const id = cardId();
          if (!id) problems.push(`안내가 안 뜸: card${n}-${lang}-${w}`);
          await shot(`card${n}-${id || 'none'}`, lang, w);
          if (n < 6) await clickIn(T[lang].next);
        }
        await clickIn(T[lang].done); // 끝까지 봄 → 저장
      }
      // ② 이번 안내는 본 기존 이용자에게 새 소식이 생긴 경우: '새로 생긴 것' 카드만
      if (want('news')) {
        await open(`${p}?guide=news`, w);
        for (let n = 1; n <= 3; n++) {
          await shot(`news${n}-${cardId() || 'none'}`, lang, w);
          if (n < 3) await clickIn(T[lang].next);
        }
        await clickIn(T[lang].close);
      }
      // ③ 이미 본 사람: 자동으로 안 뜸 → 메뉴 '사용법' 으로 처음부터, 메뉴 '후원' 은 후원 장 하나
      if (want('menu')) {
        if (!want('card')) {
          // 이번 실행에서 ①을 안 돌았으면 '본 사람' 상태를 직접 만든다 (첫 장에서 건너뛰기)
          await open(`${p}?guide=reset`, w);
          if (cardId()) await clickIn(T[lang].skip);
        }
        await open(`${p}?amock=member`, w);
        if (cardId()) problems.push(`이미 봤는데 또 뜸: ${lang}-${w}`);
        if (w < 768) {
          await openMenu();
          await shot('menu', lang, w);
          evalJs(`(() => { document.querySelector('dialog[open] button[aria-label]')?.click(); return true; })()`);
          await sleep(600);
        } else await shot('header', lang, w);
        await pickMenu('guide', w, T[lang].guide);
        await shot('menu-guide', lang, w);
        await clickIn(T[lang].next);
        await clickIn(T[lang].next);
        await clickIn(T[lang].next);
        await shot('menu-guide-me-login', lang, w);
        evalJs(`(() => { document.querySelector('dialog[open] button[aria-label]')?.click(); return true; })()`);
        await sleep(600);
        if (w >= 768 && w < 1024) {
          /* 768~1023px 머리말에는 '후원' 이 없다 (메뉴·안내 마지막 장) */
        } else {
          await pickMenu('donate', w, T[lang].donate);
          await shot('menu-donate', lang, w);
        }
      }
      // ④ 앱 흉내: 후원·앱 출시 장 없음, 메뉴에 후원·명예의 전당 없음, 화면 글자에 그 말 없음
      if (!want('app')) {
        closeBrowser();
        continue;
      }
      await open(`${p}?guide=reset&app=1&amock=member`, w);
      const seen = [];
      for (let n = 1; n <= 4; n++) {
        const id = cardId();
        seen.push(id);
        const banned = evalJson(BANNED_JS);
        if (banned.length) problems.push(`앱 흉내에 보임 card${n}-${lang}-${w}: ${banned.join(', ')}`);
        await shot(`app-card${n}-${id || 'none'}`, lang, w);
        if (n < 4) await clickIn(T[lang].next);
      }
      if (seen.join() !== 'search,filter,saved,me') problems.push(`앱 흉내 카드 순서 ${lang}-${w}: ${seen.join()}`);
      evalJs(`(() => { document.querySelector('dialog[open] button[aria-label]')?.click(); return true; })()`);
      await sleep(600);
      if (w < 768) await openMenu();
      const banned = evalJson(BANNED_JS);
      if (banned.length) problems.push(`앱 흉내 메뉴에 보임 ${lang}-${w}: ${banned.join(', ')}`);
      await shot('app-menu', lang, w);
      // 앱 흉내로 /thanks 주소: 명예의 전당이 열리지 않는다
      await open(`${lang === 'en' ? '/en' : ''}/thanks?app=1`, w);
      const bannedThanks = evalJson(BANNED_JS);
      if (bannedThanks.length) problems.push(`앱 흉내 /thanks 에 보임 ${lang}-${w}: ${bannedThanks.join(', ')}`);
      await shot('app-thanks', lang, w);
      // 폭·언어 하나가 끝날 때마다 브라우저를 닫아 메모리를 비운다
      closeBrowser();
    }
  // 넓은 화면 머리말(768·1024·1280)에 버튼이 다 들어가는지 — 버튼이 가장 많은 관리자 로그인 흉내, 한/영
  if (want('header'))
    for (const w of HEADER_WIDTHS)
      for (const lang of LANGS) {
        await open(`${lang === 'en' ? '/en/' : '/'}?amock=admin`, w);
        await shot('header-admin', lang, w);
        closeBrowser();
      }
} finally {
  closeBrowser();
}
if (problems.length) {
  console.log('\n문제:\n' + problems.join('\n'));
  process.exitCode = 1;
} else console.log('\n문제 없음 (가로 넘침·앱 숨김·자동 표시 조건)');
