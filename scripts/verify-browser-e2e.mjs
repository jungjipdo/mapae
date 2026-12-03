#!/usr/bin/env node
/**
 * Real Headless Chrome Interactive Browser E2E Verification Suite for Mapae.
 * Executes real clicks, form inputs, drawers, dialogs, keyboard shortcuts, reloads,
 * one-time proxy token checkout, and polling-stability assertions directly on live Cloudflare HTTPS.
 *
 * Usage: node scripts/verify-browser-e2e.mjs https://mapae.web-three.net
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE_URL = (process.argv[2] || process.env.MAPAE_LIVE_URL || 'https://mapae.web-three.net').replace(/\/+$/, '');
const PROOF_DIR = process.env.E2E_PROOF_DIR || '/tmp/mapae-browser-e2e';
fs.mkdirSync(PROOF_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.method === 'Runtime.exceptionThrown') {
        const desc = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'Uncaught exception';
        this.pageErrors.push(desc);
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const txt = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        this.consoleErrors.push(txt);
      }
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

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval error');
    }
    return res.result?.value;
  }

  async waitFor(predicateExpr, label, timeoutMs = 15_000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const ok = await this.eval(`Boolean(${predicateExpr})`);
      if (ok) return;
      await sleep(180);
    }
    const bodyPreview = await this.eval(`(document.body?.innerText || '').slice(0, 600)`);
    throw new Error(`Timed out waiting for [${label}] at ${await this.eval('location.href')}\nBody preview:\n${bodyPreview}`);
  }

  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const out = path.join(PROOF_DIR, `${name}.png`);
    fs.writeFileSync(out, Buffer.from(data, 'base64'));
    return out;
  }

  close() {
    this.ws.close();
  }
}

async function run() {
  console.log(`\n=== Mapae Real Interactive Browser E2E (${BASE_URL}) ===`);

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mapae-e2e-chrome-'));
  const port = 9444 + Math.floor(Math.random() * 200);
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
    assert.ok(wsUrl, 'Chrome CDP failed to start');

    const cdp = new CdpClient(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 2,
      mobile: false,
    });

    // 1. Landing Page + ManifestoBeat ($108 removed EN/KO) + StoryDeck $90 cap preset + 1->4 slides
    await cdp.send('Page.navigate', { url: `${BASE_URL}/` });
    await cdp.waitFor(`document.querySelector('h1') && document.body.innerText.includes('Give your AI a pass')`, 'Landing EN load');

    await cdp.eval(`(() => {
      localStorage.setItem('mapae-theme', 'light');
      localStorage.setItem('mapae-locale', 'en');
    })()`);
    await cdp.send('Page.reload');
    await cdp.waitFor(`document.querySelector('[aria-label="Core philosophy"]')`, 'Manifesto EN');

    const manifestoEn = await cdp.eval(`document.querySelector('[aria-label="Core philosophy"]').innerText`);
    assert.ok(!manifestoEn.includes('$108') && !manifestoEn.includes('108'), `Manifesto EN still contains 108: ${manifestoEn}`);
    assert.ok(!manifestoEn.includes('0 keys'), `Manifesto EN still contains 0 keys pill: ${manifestoEn}`);
    assert.ok(manifestoEn.includes('single-task pass'), `Manifesto EN missing expected text: ${manifestoEn}`);

    // Switch to KO via header toggle & capture proof screenshot of ManifestoBeat
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === 'KO').click()`);
    await cdp.waitFor(`document.querySelector('[aria-label="핵심 가치"]') && document.documentElement.lang === 'ko'`, 'Manifesto KO');
    await cdp.eval(`document.querySelector('[aria-label="핵심 가치"]').scrollIntoView({ behavior: 'instant', block: 'center' })`);
    await sleep(500);
    const manifestoKo = await cdp.eval(`document.querySelector('[aria-label="핵심 가치"]').innerText`);
    assert.ok(!manifestoKo.includes('$108') && !manifestoKo.includes('108'), `Manifesto KO still contains 108: ${manifestoKo}`);
    assert.ok(!manifestoKo.includes('0 키'), `Manifesto KO still contains 0 키 pill: ${manifestoKo}`);
    assert.ok(manifestoKo.includes('1회용 결제 패스'), `Manifesto KO missing expected text: ${manifestoKo}`);
    const manifestoShot = await cdp.shot('ko-manifesto-verified');

    // Back to EN -> StoryDeck step 2 -> click $90 cap button -> verify aria-pressed="true"!
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === 'EN').click()`);
    await cdp.waitFor(`document.querySelector('#how-it-works')`, 'StoryDeck EN');
    await cdp.eval(`document.querySelector('#how-it-works').scrollIntoView({ behavior: 'instant', block: 'start' })`);
    await sleep(300);

    await cdp.eval(`document.querySelector('#how-it-works button[aria-label^="Next step"]').click()`);
    await cdp.waitFor(`document.querySelector('#how-it-works').innerText.includes('2 / 4')`, 'StoryDeck step 2');
    await cdp.eval(`(() => {
      const btn90 = Array.from(document.querySelectorAll('#how-it-works button')).find(b => b.innerText.trim() === '$90');
      if (!btn90) throw new Error('$90 preset button missing');
      btn90.click();
    })()`);
    await cdp.waitFor(`(() => {
      const btn90 = Array.from(document.querySelectorAll('#how-it-works button')).find(b => b.innerText.trim() === '$90');
      return btn90 && btn90.getAttribute('aria-pressed') === 'true';
    })()`, 'StoryDeck $90 button pressed');

    // Advance to step 3 -> step 4 -> click Test one-tap freeze
    for (const step of [3, 4]) {
      await cdp.eval(`document.querySelector('#how-it-works button[aria-label^="Next step"]').click()`);
      await cdp.waitFor(`document.querySelector('#how-it-works').innerText.includes('${step} / 4')`, `StoryDeck step ${step}`);
    }
    await cdp.eval(`Array.from(document.querySelectorAll('#how-it-works button')).find(b => b.innerText.includes('Test one-tap freeze')).click()`);
    await cdp.waitFor(`document.querySelector('#how-it-works').innerText.includes('Frozen') && document.querySelector('#how-it-works').innerText.includes('Restore active pass')`, 'StoryDeck freeze active');
    console.log(`[1/10] Landing + ManifestoBeat ($108 gone -> ${manifestoShot}) + StoryDeck $90 preset & 1->4 slides -> PASS`);

    // 2. Open Console & verify document.title is per-view ('Overview — Mapae'), never clobbered by I18nProvider!
    await cdp.eval(`Array.from(document.querySelectorAll('header button')).find(b => b.innerText.includes('Open Console')).click()`);
    await cdp.waitFor(`location.pathname === '/app' && document.body.innerText.includes('Settled spend')`, 'Console Overview load');
    const overviewTitle = await cdp.eval(`document.title`);
    assert.ok(overviewTitle.startsWith('Overview'), `Expected per-view title starting with Overview, got: ${overviewTitle}`);
    await sleep(500);
    console.log(`[2/10] Console Overview + Per-View Title ("${overviewTitle}") + Isolated Session Bootstrap -> PASS`);

    // 3. Assistants & MCP: Configure drawer (all 4 tabs + isolated ?ws= URL) -> Run request -> Approve -> One-Time Token Handoff + Live Payment + 5s Poll Stability + Reload Persistence!
    await cdp.eval(`Array.from(document.querySelectorAll('aside nav button')).find(b => b.innerText.includes('Assistants')).click()`);
    await cdp.waitFor(`location.pathname === '/app/connections' && document.body.innerText.includes('Claude Duet')`, 'Assistants & MCP view');

    await cdp.eval(`(() => {
      const firstRow = document.querySelector('ul.divide-y > li');
      Array.from(firstRow.querySelectorAll('button')).find(b => b.innerText.includes('Configure')).click();
    })()`);
    await cdp.waitFor(`document.querySelector('dialog[open]') && document.querySelector('dialog[open]').innerText.includes('${BASE_URL}/mcp?ws=')`, 'Configure drawer isolated live MCP URL');
    // Cycle all 4 tabs cleanly
    for (let tIdx = 1; tIdx <= 3; tIdx++) {
      await cdp.eval(`document.querySelector('dialog[open] #config-tab-${tIdx}').click()`);
      await sleep(120);
    }
    await cdp.waitFor(`document.querySelector('dialog[open] pre').innerText.includes('${BASE_URL}')`, 'OpenAPI tab live server URL');
    await cdp.eval(`document.querySelector('dialog[open] button[aria-label="Close"]').click()`);
    await sleep(200);

    // Click 'Run request' -> jump to Mandates -> Approve -> capture real one-time mpt_ token!
    await cdp.eval(`(() => {
      const firstRow = document.querySelector('ul.divide-y > li');
      const runBtn = Array.from(firstRow.querySelectorAll('button')).find(b => b.innerText.includes('Run request'));
      if (!runBtn) throw new Error('Run request button not found');
      runBtn.click();
    })()`);
    await cdp.waitFor(`location.pathname === '/app/mandates' && document.body.innerText.includes('Merchant quote review')`, 'Run request -> Mandates');

    await cdp.eval(`(() => {
      const queue = document.querySelector('section[aria-labelledby="approval-queue"]');
      const row = Array.from(queue.querySelectorAll('li')).find(li => li.innerText.includes('Merchant quote review'));
      row.querySelector('button[type="submit"]').click();
    })()`);
    await cdp.waitFor(`document.querySelector('[data-issued-proxy-token]')`, 'One-time proxy token handoff bar');
    const issuedToken = await cdp.eval(`document.querySelector('[data-issued-proxy-token]').getAttribute('data-issued-proxy-token')`);
    assert.ok(issuedToken?.startsWith('mpt_'), `Expected mpt_ one-time token, got: ${issuedToken}`);

    // Wait 5s (past a 4s poll tick) to prove epoch/revision guard prevents revert!
    await sleep(5000);
    const stillActiveAfterPoll = await cdp.eval(`document.querySelector('section[aria-labelledby="mandate-history"]')?.innerText.includes('Merchant quote review')`);
    assert.equal(stillActiveAfterPoll, true, 'Approved mandate reverted after background poll!');

    // Prove the browser-issued one-time token actually settles a strict 2-step HTTP 402 ReviewPulse call inside the SAME isolated workspace cookie!
    const livePayStatus = await cdp.eval(`(async () => {
      const challengeRes = await fetch('/merchants/reviewpulse/noise-bench', {
        credentials: 'same-origin',
      });
      const challenge = await challengeRes.json();
      if (challengeRes.status !== 402 || !challenge.quote?.orderId) {
        return { status: challengeRes.status, decision: 'missing_402_challenge' };
      }
      const r = await fetch('/merchants/reviewpulse/noise-bench', {
        credentials: 'same-origin',
        headers: {
          'X-Mapae-Token': ${JSON.stringify(issuedToken)},
          'X-Mapae-Order-Id': challenge.quote.orderId,
        },
      });
      const j = await r.json();
      return { status: r.status, decision: j.receipt?.decision };
    })()`);
    assert.equal(livePayStatus.status, 200);
    assert.equal(livePayStatus.decision, 'auto_settled');

    await cdp.send('Page.reload');
    await cdp.waitFor(`document.querySelector('section[aria-labelledby="mandate-history"]')?.innerText.includes('Merchant quote review')`, 'Reload persistence of approved mandate');
    console.log('[3/10] Configure (4 tabs + ?ws=) -> Run request -> 1-Tap Approve -> One-Time mpt_ Live Pay -> 5s Poll + Reload -> PASS');

    // 4. Mandates: New Mandate dialog + 5s poll input-preservation check + toastCreated
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('New mandate')).click()`);
    await cdp.waitFor(`document.querySelector('dialog[open]')`, 'New mandate dialog');
    await cdp.eval(`(() => {
      const dlg = document.querySelector('dialog[open]');
      const missionInput = dlg.querySelector('input[maxlength="120"]');
      const capInput = dlg.querySelector('input[type="number"]');
      const setNative = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setNative(missionInput, 'Browser E2E Audit Pass');
      setNative(capInput, '45');
    })()`);
    await sleep(4500);
    const inputPreserved = await cdp.eval(`document.querySelector('dialog[open] input[maxlength="120"]').value === 'Browser E2E Audit Pass'`);
    assert.equal(inputPreserved, true, 'Polling clobbered open New mandate form input!');
    await cdp.eval(`document.querySelector('dialog[open] button[type="submit"]').click()`);
    await cdp.waitFor(`document.querySelector('section[aria-labelledby="approval-queue"]')?.innerText.includes('Browser E2E Audit Pass')`, 'New mandate created');
    await cdp.waitFor(`document.querySelector('[role="status"]')?.innerText.includes('Mandate created')`, 'Mandate created toast');
    console.log('[4/10] New Mandate Dialog (input preserved across 4s poll) + Toast -> PASS');

    // 5. Activity: Held filter -> Drawer 7-step trace -> Approve drift real EIP-712 settlement -> Reload Persistence
    await cdp.eval(`Array.from(document.querySelectorAll('aside nav button')).find(b => b.innerText.includes('Activity')).click()`);
    await cdp.waitFor(`location.pathname === '/app/activity' && document.body.innerText.includes('Dedicated Trace Add-on (Burst)')`, 'Activity view');

    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === 'Held').click()`);
    await sleep(150);
    await cdp.eval(`(() => {
      const row = Array.from(document.querySelectorAll('tbody tr')).find(r => r.innerText.includes('Dedicated Trace Add-on (Burst)'));
      row.click();
    })()`);
    await cdp.waitFor(`document.querySelector('dialog[open]') && document.querySelectorAll('dialog[open] ol li').length === 7`, 'Activity drawer 7 HSP steps');
    await cdp.eval(`Array.from(document.querySelectorAll('dialog[open] button')).find(b => b.innerText.includes('Approve drift')).click()`);
    await cdp.waitFor(`document.querySelector('dialog[open]')?.innerText.includes('Settled')`, 'Drawer transitioned to Settled');
    const drawerDigest = await cdp.eval(`document.querySelector('dialog[open]').innerText`);
    assert.match(drawerDigest, /0x[0-9a-f]{64}/, 'Expected real 64-hex EIP-712 digest in settled drawer');

    await cdp.send('Page.reload');
    await cdp.waitFor(`document.body.innerText.includes('Dedicated Trace Add-on (Burst)') && !document.body.innerText.includes('Held · Drift')`, 'Reload persistence of drift settlement');
    console.log('[5/10] Activity Held Filter + 7-Step Drawer + Real EIP-712 Drift Settlement + Reload -> PASS');

    // 6. Wallets & Rails: Connect + Top-up ($2,150 -> $2,300) + Rail Standby Toggle + Reload Persistence
    await cdp.eval(`Array.from(document.querySelectorAll('aside nav button')).find(b => b.innerText.includes('Wallets')).click()`);
    await cdp.waitFor(`location.pathname === '/app/wallets' && document.body.innerText.includes('Base Settlement Pool')`, 'Wallets view');

    await cdp.eval(`(() => {
      const row = Array.from(document.querySelectorAll('section[aria-labelledby="connected-wallets"] li')).find(li => li.innerText.includes('Base Settlement Pool'));
      Array.from(row.querySelectorAll('button')).find(b => b.innerText.includes('Connect')).click();
    })()`);
    await cdp.waitFor(`(() => {
      const row = Array.from(document.querySelectorAll('section[aria-labelledby="connected-wallets"] li')).find(li => li.innerText.includes('Base Settlement Pool'));
      return row && row.innerText.includes('Top up');
    })()`, 'Base wallet connected');

    await cdp.eval(`(() => {
      const row = Array.from(document.querySelectorAll('section[aria-labelledby="connected-wallets"] li')).find(li => li.innerText.includes('Base Settlement Pool'));
      Array.from(row.querySelectorAll('button')).find(b => b.innerText.includes('Top up')).click();
    })()`);
    await cdp.waitFor(`document.querySelector('dialog[open] input[type="number"]')`, 'Top up dialog');
    await cdp.eval(`(() => {
      const inp = document.querySelector('dialog[open] input[type="number"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(inp, '150');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(120);
    await cdp.eval(`document.querySelector('dialog[open] button[type="submit"]').click()`);
    await cdp.waitFor(`document.body.innerText.includes('$2,300.00')`, 'Wallet topped up to $2,300.00');

    await cdp.eval(`Array.from(document.querySelectorAll('button[role="switch"]')).find(b => (b.getAttribute('aria-label') || '').includes('Chainlink CCIP')).click()`);
    await cdp.waitFor(`Array.from(document.querySelectorAll('button[role="switch"]')).find(b => (b.getAttribute('aria-label') || '').includes('Chainlink CCIP')).getAttribute('aria-checked') === 'false'`, 'Rail toggled Standby');

    await cdp.send('Page.reload');
    await cdp.waitFor(`document.body.innerText.includes('$2,300.00')`, 'Reload persistence of wallet balance');
    const railStillStandby = await cdp.eval(`Array.from(document.querySelectorAll('button[role="switch"]')).find(b => (b.getAttribute('aria-label') || '').includes('Chainlink CCIP')).getAttribute('aria-checked') === 'false'`);
    assert.equal(railStillStandby, true, 'Standby rail did not persist');
    console.log('[6/10] Wallets Connect + Top-Up ($2,300) + Rail Toggle + Hard Reload Persistence -> PASS');

    // 7. Second independent browser profile isolation proof (Visitor B gets own workspace; never sees Visitor A's $2,300 wallet or Standby CCIP!)
    const userDataDirB = fs.mkdtempSync(path.join(os.tmpdir(), 'mapae-e2e-chrome-b-'));
    const portB = port + 7;
    const chromeB = spawn(
      CHROME,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        `--remote-debugging-port=${portB}`,
        `--user-data-dir=${userDataDirB}`,
        'about:blank',
      ],
      { stdio: 'ignore' },
    );
    try {
      let wsUrlB = null;
      for (let i = 0; i < 40; i++) {
        try {
          const targets = await fetch(`http://127.0.0.1:${portB}/json/list`).then((r) => r.json());
          const page = targets.find((t) => t.type === 'page');
          if (page?.webSocketDebuggerUrl) {
            wsUrlB = page.webSocketDebuggerUrl;
            break;
          }
        } catch {}
        await sleep(150);
      }
      assert.ok(wsUrlB, 'Second Chrome profile failed to start');
      const cdpB = new CdpClient(wsUrlB);
      await cdpB.send('Page.enable');
      await cdpB.send('Runtime.enable');
      await cdpB.send('Page.navigate', { url: `${BASE_URL}/app/wallets` });
      await cdpB.waitFor(`document.body.innerText.includes('Base Settlement Pool')`, 'Visitor B wallets load');
      await sleep(600);
      const visitorBIsolated = await cdpB.eval(`(() => {
        const text = document.body.innerText;
        const ccipSwitch = Array.from(document.querySelectorAll('button[role="switch"]')).find(b => (b.getAttribute('aria-label') || '').includes('Chainlink CCIP'));
        return {
          hasOriginal2150: text.includes('$2,150.00'),
          hasLeaked2300: text.includes('$2,300.00'),
          ccipActive: ccipSwitch?.getAttribute('aria-checked') === 'true',
        };
      })()`);
      assert.equal(visitorBIsolated.hasOriginal2150, true, 'Visitor B missing pristine $2,150.00 wallet');
      assert.equal(visitorBIsolated.hasLeaked2300, false, 'Visitor A $2,300.00 mutation leaked into Visitor B!');
      assert.equal(visitorBIsolated.ccipActive, true, 'Visitor A Standby rail leaked into Visitor B!');
      cdpB.close();
      console.log('[7/10] Multi-Browser Visitor Isolation (Visitor B pristine $2,150 & Active CCIP) -> PASS');
    } finally {
      chromeB.kill('SIGTERM');
      await sleep(300);
      try {
        fs.rmSync(userDataDirB, { recursive: true, force: true, maxRetries: 3 });
      } catch {}
    }

    // 8. Mandates mp_94a1 2-Step CCIP Revoke Cascade to Manus Cue (mp_94a2)
    await cdp.eval(`Array.from(document.querySelectorAll('aside nav button')).find(b => b.innerText.includes('Mandates')).click()`);
    await cdp.waitFor(`location.pathname === '/app/mandates' && document.body.innerText.includes('mp_94a1')`, 'Mandates view');

    await cdp.eval(`(() => {
      const row = Array.from(document.querySelectorAll('section[aria-labelledby="mandate-history"] li')).find(li => li.innerText.includes('mp_94a1'));
      Array.from(row.querySelectorAll('button')).find(b => b.innerText.trim() === 'Revoke').click();
    })()`);
    await sleep(150);
    await cdp.eval(`(() => {
      const row = Array.from(document.querySelectorAll('section[aria-labelledby="mandate-history"] li')).find(li => li.innerText.includes('mp_94a1'));
      Array.from(row.querySelectorAll('button')).find(b => b.innerText.trim() === 'Confirm').click();
    })()`);
    await cdp.waitFor(`(() => {
      const childRow = Array.from(document.querySelectorAll('section[aria-labelledby="mandate-history"] li')).find(li => li.innerText.includes('mp_94a2'));
      return childRow && childRow.innerText.includes('Revoked') && childRow.innerText.includes('Sepolia · Mirrored');
    })()`, 'CCIP Revoke cascaded to mp_94a2');
    console.log('[8/10] Mandates mp_94a1 2-Step CCIP Revoke -> Cascaded to Manus Cue (mp_94a2) -> PASS');

    // 9. Cmd+K Keyboard Execution (type 'humid' + Enter -> Live Mission) + 2-Step Reset Confirmation
    await cdp.eval(`document.querySelector('aside button[title="⌘K"]').click()`);
    await cdp.waitFor(`document.querySelector('dialog[open] input[type="search"]')`, 'Cmd+K open');
    await cdp.eval(`(() => {
      const inp = document.querySelector('dialog[open] input[type="search"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(inp, 'humid');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(150);
    await cdp.eval(`document.querySelector('dialog[open] input[type="search"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    await cdp.waitFor(`location.pathname === '/app/activity' && document.body.innerText.includes('Top 20 humidifier review lookup API')`, 'Cmd+K Enter executed live humidifier mission');

    // 2-Step Reset via Cmd+K (first click asks to confirm; second click restores cleanly!)
    await cdp.eval(`document.querySelector('aside button[title="⌘K"]').click()`);
    await cdp.waitFor(`document.querySelector('dialog[open]')`, 'Cmd+K reset open');
    await cdp.eval(`Array.from(document.querySelectorAll('dialog[open] button')).find(b => b.innerText.includes('Reset workspace state')).click()`);
    await cdp.waitFor(`document.querySelector('dialog[open]')?.innerText.includes('Confirm reset')`, 'Reset 2-step confirmation prompt');
    await cdp.eval(`Array.from(document.querySelectorAll('dialog[open] button')).find(b => b.innerText.includes('Confirm reset')).click()`);
    await cdp.waitFor(`document.body.innerText.includes('Held · Drift')`, 'Workspace reset restored held drift');
    console.log('[9/10] Cmd+K Keyboard Enter (Live Mission) + 2-Step Reset Confirmation -> PASS');

    // 10. Mobile 400px PWA + Service Worker + Zero Console/Page Errors
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 400,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/app/mandates` });
    await cdp.waitFor(`document.body.innerText.includes('CI GPU runners & audit feeds')`, 'Mobile Mandates load');
    await sleep(600);
    const mobileAudit = await cdp.eval(`(async () => {
      const regs = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistrations() : [];
      return {
        overflow: document.documentElement.scrollWidth > 400,
        scrollWidth: document.documentElement.scrollWidth,
        swCount: regs.length,
        swScripts: regs.map(r => r.active?.scriptURL || r.installing?.scriptURL || r.waiting?.scriptURL || ''),
      };
    })()`);
    assert.equal(mobileAudit.overflow, false, `Mobile overflow detected: ${mobileAudit.scrollWidth}`);
    assert.ok(mobileAudit.swCount >= 1, 'Expected Service Worker (/sw.js) registered on HTTPS');
    assert.equal(cdp.pageErrors.length, 0, `Uncaught page errors: ${cdp.pageErrors.join('; ')}`);
    assert.equal(cdp.consoleErrors.length, 0, `Console errors: ${cdp.consoleErrors.join('; ')}`);
    console.log(`[10/10] Mobile 400px PWA (overflow=false, sw=${mobileAudit.swScripts[0]}) + 0 console/page errors -> PASS\n`);

    cdp.close();
  } finally {
    chrome.kill('SIGTERM');
    await sleep(300);
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 });
    } catch {}
  }
}

run().catch((err) => {
  console.error('\nBROWSER E2E FAIL:', err);
  process.exit(1);
});
