#!/usr/bin/env node
/**
 * Visual QA & Layout Audit runner for Mapae web app (Landing + 5 App views).
 * Uses local Google Chrome CDP (zero external browser deps).
 * Captures 1440px & 400px light/dark screenshots and checks horizontal overflow + forbidden defensive copy.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE_URL = process.env.QA_URL || 'http://127.0.0.1:4173';
const OUT_DIR = process.env.QA_OUT || path.resolve('qa-shots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const FORBIDDEN_EN = [
  /\bdemo\b/i,
  /\bmock\b/i,
  /\bsample\b/i,
  /\bsimulated\b/i,
  /for illustration/i,
  /coming soon/i,
  /no real money/i,
  /[가-힣]/,
];

const FORBIDDEN_KO = [
  /\bdemo\b/i,
  /\bmock\b/i,
  /\bsample\b/i,
  /\bsimulated\b/i,
  /데모/,
  /모의/,
  /샘플/,
  /출시 예정/,
  /실제 결제.*아/,
];

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    this.ws.close();
  }
}

async function run() {
  const preview =
    process.env.QA_URL
      ? null
      : spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort'], {
          stdio: 'ignore',
        });

  if (preview) {
    let up = false;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(BASE_URL);
        if (res.ok) {
          up = true;
          break;
        }
      } catch {}
      await sleep(150);
    }
    if (!up) {
      preview.kill('SIGTERM');
      throw new Error('Vite preview server failed to start');
    }
  }

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapae-qa-chrome-'));
  const port = 9333 + Math.floor(Math.random() * 200);
  const chrome = spawn(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  try {
    let wsUrl = null;
    for (let i = 0; i < 40; i++) {
      try {
        const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
        const page = targets.find((t) => t.type === 'page');
        if (page?.webSocketDebuggerUrl) {
          wsUrl = page.webSocketDebuggerUrl;
          break;
        }
      } catch {}
      await sleep(150);
    }
    if (!wsUrl) throw new Error('Chrome CDP failed to start');

    const cdp = new CdpClient(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    const shots = [
      // EN checks (1440px, 1152px/125% zoom, 960px/150% zoom, 400px mobile)
      { name: 'landing-hero-1440-light', path: '/', w: 1440, h: 900, theme: 'light', locale: 'en', scrollRatio: 0 },
      { name: 'landing-story1-1440-light', path: '/', w: 1440, h: 900, theme: 'light', locale: 'en', selector: '#how-it-works' },
      { name: 'landing-story2-1440-light', path: '/', w: 1440, h: 900, theme: 'light', locale: 'en', selector: '#how-it-works', clickText: '2' },
      { name: 'landing-story3-1440-light', path: '/', w: 1440, h: 900, theme: 'light', locale: 'en', selector: '#how-it-works', clickText: '3' },
      { name: 'landing-story4-1440-light', path: '/', w: 1440, h: 900, theme: 'light', locale: 'en', selector: '#how-it-works', clickText: '4' },
      { name: 'landing-mosaic-1440-light', path: '/', w: 1440, h: 900, theme: 'light', locale: 'en', selector: '#architecture' },
      { name: 'landing-hero-1440-dark', path: '/', w: 1440, h: 900, theme: 'dark', locale: 'en', scrollRatio: 0 },
      { name: 'landing-zoom125-1152-light', path: '/', w: 1152, h: 720, theme: 'light', locale: 'en', selector: '#how-it-works' },
      { name: 'landing-zoom150-960-light', path: '/', w: 960, h: 640, theme: 'light', locale: 'en', selector: '#how-it-works' },
      { name: 'landing-hero-400-light', path: '/', w: 400, h: 844, theme: 'light', locale: 'en', scrollRatio: 0 },
      { name: 'app-overview-1440-light', path: '/app', w: 1440, h: 900, theme: 'light', locale: 'en', scrollRatio: 0 },
      { name: 'app-overview-1440-dark', path: '/app', w: 1440, h: 900, theme: 'dark', locale: 'en', scrollRatio: 0.55 },
      // KO checks (full Korean UI, zero defensive copy, zero overflow, zero inner scrollbars)
      { name: 'ko-landing-hero-1440-light', path: '/', w: 1440, h: 900, theme: 'light', locale: 'ko', scrollRatio: 0 },
      { name: 'ko-landing-story1-1440-light', path: '/', w: 1440, h: 900, theme: 'light', locale: 'ko', selector: '#how-it-works' },
      { name: 'ko-landing-story4-1440-light', path: '/', w: 1440, h: 900, theme: 'light', locale: 'ko', selector: '#how-it-works', clickText: '4' },
      { name: 'ko-landing-mosaic-1440-light', path: '/', w: 1440, h: 900, theme: 'light', locale: 'ko', selector: '#architecture' },
      { name: 'ko-landing-zoom150-960-light', path: '/', w: 960, h: 640, theme: 'light', locale: 'ko', selector: '#how-it-works' },
      { name: 'ko-landing-hero-400-light', path: '/', w: 400, h: 844, theme: 'light', locale: 'ko', scrollRatio: 0 },
      { name: 'ko-app-overview-1440-dark', path: '/app', w: 1440, h: 900, theme: 'dark', locale: 'ko', scrollRatio: 0.65 },
      { name: 'ko-app-activity-1440-light', path: '/app/activity', w: 1440, h: 900, theme: 'light', locale: 'ko', scrollRatio: 0 },
      { name: 'ko-app-wallets-1440-light', path: '/app/wallets', w: 1440, h: 900, theme: 'light', locale: 'ko', scrollRatio: 0 },
      { name: 'ko-app-connections-1440-light', path: '/app/connections', w: 1440, h: 900, theme: 'light', locale: 'ko', scrollRatio: 0 },
      { name: 'ko-app-mandates-1440-light', path: '/app/mandates', w: 1440, h: 900, theme: 'light', locale: 'ko', scrollRatio: 0 },
    ];

    const summary = [];
    for (const s of shots) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: s.w,
        height: s.h,
        deviceScaleFactor: 2,
        mobile: s.w <= 480,
      });
      await cdp.send('Page.navigate', { url: `${BASE_URL}${s.path}` });
      await sleep(450);

      // Set theme & locale before reloading cleanly so React reads localStorage
      await cdp.send('Runtime.evaluate', {
        expression: `(() => {
          localStorage.setItem('mapae-theme', '${s.theme}');
          localStorage.setItem('mapae-locale', '${s.locale}');
          document.documentElement.setAttribute('data-theme', '${s.theme}');
        })()`,
      });
      await cdp.send('Page.reload');
      await sleep(750);

      await cdp.send('Runtime.evaluate', {
        expression: `(() => {
          const sel = ${s.selector ? JSON.stringify(s.selector) : 'null'};
          if (sel) {
            const target = document.querySelector(sel);
            if (target) target.scrollIntoView({ behavior: 'instant', block: 'start' });
          } else {
            const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
            window.scrollTo(0, Math.round(maxScroll * ${s.scrollRatio ?? 0}));
          }
          const clickText = ${s.clickText ? JSON.stringify(s.clickText) : 'null'};
          if (clickText) {
            const btns = Array.from(document.querySelectorAll('#how-it-works [role="tab"], #how-it-works button'));
            const match = btns.find((b) => (b.innerText || '').trim().startsWith(clickText));
            if (match) match.click();
          }
          window.dispatchEvent(new Event('scroll'));
        })()`,
      });
      await sleep(650);

      const auditRes = await cdp.send('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => {
          const text = document.body.innerText || '';
          const innerScrollbars = [];
          for (const el of document.querySelectorAll('*')) {
            const st = getComputedStyle(el);
            if ((st.overflowX === 'auto' || st.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 2) {
              innerScrollbars.push(el.tagName + '.' + String(el.className || '').slice(0, 40));
            }
          }
          const trailingPeriods = [];
          for (const el of document.querySelectorAll('h1,h2,h3,p,blockquote,dt,dd,button,li')) {
            if (el.children.length > 0 && el.tagName !== 'P' && el.tagName !== 'H1' && el.tagName !== 'H2' && el.tagName !== 'H3') continue;
            const t = (el.innerText || '').trim();
            if (t && /\\.$/.test(t) && !/(\\.\\.\\.|…|Inc\\.|sol\\.|v\\d+\\.)$/.test(t)) {
              trailingPeriods.push(el.tagName + ': ' + t.slice(0, 60));
            }
          }
          return {
            lang: document.documentElement.lang,
            overflow: document.documentElement.scrollWidth > ${s.w} || window.innerWidth > ${s.w},
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            innerScrollbars,
            trailingPeriods: [...new Set(trailingPeriods)],
            textLen: text.length,
            text,
          };
        })()`,
      });

      const audit = auditRes.result.value;
      const patterns = s.locale === 'ko' ? FORBIDDEN_KO : FORBIDDEN_EN;
      const forbiddenHits = patterns.filter((re) => re.test(audit.text)).map((re) => re.toString());

      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const outPath = path.join(OUT_DIR, `${s.name}.png`);
      fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
      summary.push({
        name: s.name,
        locale: s.locale,
        lang: audit.lang,
        overflow: audit.overflow,
        innerScrollbars: audit.innerScrollbars,
        trailingPeriods: audit.trailingPeriods,
        scrollWidth: audit.scrollWidth,
        innerWidth: audit.innerWidth,
        forbiddenHits,
        file: outPath,
      });
    }

    cdp.close();
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    chrome.kill('SIGTERM');
    if (preview) preview.kill('SIGTERM');
    await sleep(300);
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 });
    } catch {}
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
