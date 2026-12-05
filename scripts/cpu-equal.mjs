/**
 * 데이터 경로를 바꾼 워커가 main 워커와 같은 응답을 내는지 대회 전부(ko·en)로 확인한다.
 *   node scripts/cpu-equal.mjs --a /tmp/cpu-main/dist --b dist [--limit 0]
 * 두 dist 의 _worker.js 에 같은 요청을 넣고 비교: /r/<id>, /en/r/<id> (HTMLRewriter 가 하는 일을 기록하는 가짜로 — 제목·메타·본문·구조화 데이터 문자열까지),
 * /r/<id>.json, 없는 대회, 끝 슬래시, /cal/<id>.ics(비로그인). 상태코드·헤더·본문이 다르면 실패.
 * 진짜 HTMLRewriter 의 변환 자체는 양쪽 같은 코드라 비교 대상이 아니다 (우리가 바꾸지 않았다).
 */
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const root = new URL('../', import.meta.url).pathname;
const A = resolve(arg('a', '/tmp/cpu-main/dist'));
const B = resolve(arg('b', join(root, 'dist')));
const LIMIT = Number(arg('limit', 0));

// HTMLRewriter 가 부르는 일을 기록해 문자열로 돌려주는 가짜
globalThis.HTMLRewriter = class {
  constructor() {
    this.rules = [];
  }
  on(sel, h) {
    this.rules.push([sel, h]);
    return this;
  }
  transform(res) {
    const log = [];
    const el = (sel) => ({
      setInnerContent: (c, o) => log.push([sel, 'inner', c, !!o?.html]),
      setAttribute: (k, v) => log.push([sel, 'attr', k, v]),
      getAttribute: (k) => (k === 'hreflang' ? 'en' : null),
      append: (c, o) => log.push([sel, 'append', c, !!o?.html]),
      remove: () => log.push([sel, 'remove']),
    });
    for (const [sel, h] of this.rules) h.element?.(el(sel));
    return new Response(JSON.stringify({ status: res.status, log }), { status: res.status, headers: res.headers });
  }
};

function mkEnv(dist) {
  const cache = new Map();
  return {
    ASSETS: {
      async fetch(req) {
        const u = new URL(typeof req === 'string' ? req : req.url);
        let p = decodeURIComponent(u.pathname);
        if (p.endsWith('/')) p += 'index.html';
        const f = join(dist, p);
        if (!existsSync(f) || !statSync(f).isFile()) return new Response('Not found', { status: 404 });
        if (!cache.has(f)) cache.set(f, readFileSync(f));
        return new Response(cache.get(f));
      },
    },
  };
}
const load = async (dist) => (await import(pathToFileURL(join(dist, '_worker.js')).href + `?d=${encodeURIComponent(dist)}`)).default;
const [wa, wb] = [await load(A), await load(B)];
const [ea, eb] = [mkEnv(A), mkEnv(B)];

const listFile = (d) => readdirSync(join(d, 'd')).find((f) => /^[0-9a-f]{16}\.json$/.test(f));
const races = JSON.parse(readFileSync(join(B, 'd', listFile(B)), 'utf8')).races;
const SAME = { Referer: 'https://marathon82.com/', 'Sec-Fetch-Site': 'same-origin' };

async function snap(w, env, path, headers) {
  const r = await w.fetch(new Request('https://marathon82.com' + path, { headers }), env, { waitUntil() {} });
  const hd = [...r.headers].filter(([k]) => !['date'].includes(k)).sort();
  return JSON.stringify({ status: r.status, hd, body: await r.text() });
}

let n = 0;
const bad = [];
const check = async (path, headers = {}) => {
  n++;
  const [x, y] = await Promise.all([snap(wa, ea, path, headers), snap(wb, eb, path, headers)]);
  if (x !== y) {
    bad.push(path);
    if (bad.length === 1) {
      let i = 0;
      while (i < x.length && x[i] === y[i]) i++;
      console.log(`첫 차이 ${path} @${i}\n A: ${x.slice(Math.max(0, i - 60), i + 100)}\n B: ${y.slice(Math.max(0, i - 60), i + 100)}`);
    }
  }
};
const list = LIMIT ? races.slice(0, LIMIT) : races;
for (const r of list) {
  await check(`/r/${r.id}`);
  await check(`/en/r/${r.id}`);
  await check(`/r/${r.id}.json`, SAME);
}
for (const p of ['/r/no-such-race', '/en/r/no-such-race', '/r/no-such-race.json', '/r/a', '/r/' + races[0].id + '/', '/en/r/' + races[0].id + '/', '/cal/' + races[0].id + '.ics', '/d/f-nothing.json', '/api/push/key', '/api/zzz', '/data.json']) {
  await check(p, SAME);
}
console.log(`${n}건 비교, 다름 ${bad.length}건`);
if (bad.length) {
  console.log(bad.slice(0, 15).join('\n'));
  process.exit(1);
}
