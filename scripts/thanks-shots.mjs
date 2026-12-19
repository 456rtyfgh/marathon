/**
 * 명예의 전당·관리자 후원자 탭 스크린샷: node scripts/thanks-shots.mjs [http://localhost:5199]
 * 개발 서버(npm run dev -- --port 5199)를 먼저 띄운다. 가짜 데이터(?tmock, ?tmock=empty)로 찍는다 — 개발 서버 전용이라 실제 DB·메일은 안 건드린다.
 *   명예의 전당  : 미리보기 페이지 /thanks-preview.html?view=thanks  (그리고 App 에 연결돼 있으면 실제 주소 /thanks 도)
 *   관리자 탭    : /thanks-preview.html?view=admin  (AdminPanel 은 로그인이 필요해 같은 탭 본문을 Panel 에 직접 띄운다)
 * 브라우저는 agent-browser CLI (scripts/rank-shots.mjs 와 같음).
 * 결과: .duo-data/guide-thanks-<empty|list|admin|admin-added>-<ko|en>-<폭>.png (+ app-thanks-…) 와 폭마다 가로 넘침 검사.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const BASE = (process.argv[2] ?? 'http://localhost:5199').replace(/\/+$/, '');
const OUT = new URL('../.duo-data/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const SESSION = 'thanks-shots';
const ab = (...args) => execFileSync('agent-browser', ['--session', SESSION, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evalJs = (js) => ab('eval', js);

const WIDTHS = [360, 390, 1280];
const LANGS = ['ko', 'en'];
const overflow = [];

const OVERFLOW_JS = `(() => {
  const d = document.querySelector('dialog[open]');
  const bad = [];
  if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) bad.push('document');
  if (d && d.scrollWidth > d.clientWidth + 1) bad.push('dialog');
  if (d) {
    const right = d.getBoundingClientRect().right + 1;
    for (const el of d.querySelectorAll('*')) {
      if (el.closest('[role=tablist]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width && r.right > right) { bad.push((el.className && String(el.className).slice(0, 60)) || el.tagName); break; }
    }
  }
  return JSON.stringify(bad);
})()`;

async function shot(name, lang, w) {
  await sleep(700);
  const bad = JSON.parse(JSON.parse(evalJs(OVERFLOW_JS)));
  if (bad.length) overflow.push(`${name}-${lang}-${w}: ${bad.join(', ')}`);
  const file = `${OUT}guide-thanks-${name}-${lang}-${w}.png`;
  ab('screenshot', file);
  console.log('shot', file.replace(OUT, '.duo-data/'), bad.length ? `넘침 ${bad.join(',')}` : '');
}

async function open(path, w) {
  ab('set', 'viewport', String(w), w >= 1280 ? '900' : '780');
  ab('open', `${BASE}${path}`);
  await sleep(1500);
}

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

try {
  for (const w of WIDTHS)
    for (const lang of LANGS) {
      const lq = lang === 'en' ? '&lang=en' : '';
      await open(`/thanks-preview.html?view=thanks&tmock=empty${lq}`, w);
      await shot('empty', lang, w);
      await open(`/thanks-preview.html?view=thanks&tmock${lq}`, w);
      await shot('list', lang, w);
      await open(`/thanks-preview.html?view=admin&tmock${lq}`, w);
      await shot('admin', lang, w);
      if (w === 390) {
        // 등록 흐름: 닉네임 + 이메일 → 메일 결과 문구
        evalJs(`(() => {
          const set = (el, v) => { const p = Object.getPrototypeOf(el); Object.getOwnPropertyDescriptor(p, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
          const inputs = (document.querySelector('dialog[open]') ?? document).querySelectorAll('input'); set(inputs[0], '새후원자'); set(inputs[1], 'new@example.com'); return true; })()`);
        await clickText('등록하고');
        await sleep(900);
        await shot('admin-added', lang, w);
        // 닉네임만 (회원 아님) → 메일 안 보냄 안내
        evalJs(`(() => {
          const set = (el, v) => { const p = Object.getPrototypeOf(el); Object.getOwnPropertyDescriptor(p, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
          const inputs = (document.querySelector('dialog[open]') ?? document).querySelectorAll('input'); set(inputs[0], '닉네임만'); return true; })()`);
        await clickText('등록하고');
        await sleep(900);
        await shot('admin-nomail', lang, w);
      }
      // App 에 /thanks 가 연결돼 있으면 실제 주소로도 (없으면 그냥 홈이 찍힌다 — 이름에 app- 을 붙여 구분)
      const p = lang === 'en' ? '/en' : '';
      await open(`${p}/thanks?tmock`, w);
      await shot('route', lang, w);
    }
  console.log(overflow.length ? `\n가로 넘침 ${overflow.length}건:\n${overflow.join('\n')}` : '\n가로 넘침 없음');
} finally {
  try {
    ab('close');
  } catch {
    /* 이미 닫힘 */
  }
}
