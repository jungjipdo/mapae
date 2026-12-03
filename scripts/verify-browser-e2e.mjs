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

/** Plain cookieless JSON-RPC MCP call from the "AI assistant" side (never shares the browser's cookies). */
let rpcId = 1000;
async function mcp(name, args) {
  const res = await fetch(`${BASE_URL}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } }),
  });
  const text = await res.text();
  const jsonText = (res.headers.get('content-type') || '').includes('text/event-stream')
    ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).pop()
    : text;
  const rpc = JSON.parse(jsonText);
  if (rpc.error) {
    const err = new Error(`MCP ${name} error: ${rpc.error.message}`);
    err.rpcError = rpc.error;
    throw err;
  }
  return rpc.result?.structuredContent;
}

/** Opens a brand-new, cookie-isolated BrowserContext (fresh incognito-like profile) inside the same Chrome. */
async function openIsolatedContext(port, label) {
  const version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json());
  const browser = new CdpClient(version.webSocketDebuggerUrl);
  const { browserContextId } = await browser.send('Target.createBrowserContext', { disposeOnDetach: false });
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const page = new CdpClient(`ws://127.0.0.1:${port}/devtools/page/${targetId}`);
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  return {
    label,
    page,
    async dispose() {
      page.close();
      try {
        await browser.send('Target.disposeBrowserContext', { browserContextId });
      } catch {}
      browser.close();
    },
  };
}

function assertNoErrors(client, label) {
  assert.equal(client.pageErrors.length, 0, `[${label}] Uncaught page errors: ${client.pageErrors.join('; ')}`);
  assert.equal(client.consoleErrors.length, 0, `[${label}] Console errors: ${client.consoleErrors.join('; ')}`);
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

    // Advance to step 3 -> step 4 -> verify calm static explanatory Step 4 (no freeze test button!)
    for (const step of [3, 4]) {
      await cdp.eval(`document.querySelector('#how-it-works button[aria-label^="Next step"]').click()`);
      await cdp.waitFor(`document.querySelector('#how-it-works').innerText.includes('${step} / 4')`, `StoryDeck step ${step}`);
    }
    const step4Text = await cdp.eval(`document.querySelector('#how-it-works').innerText`);
    assert.ok(step4Text.includes('Cap & revoke'), `StoryDeck Step 4 tab title mismatch: ${step4Text}`);
    assert.ok(step4Text.includes('Pre-sign ceiling enforcement') && step4Text.includes('Cross-chain pass revocation'), `StoryDeck Step 4 static explanation missing: ${step4Text}`);
    assert.ok(!step4Text.includes('Test one-tap freeze'), `StoryDeck Step 4 should not render mock freeze toggle button`);
    console.log(`[1/14] Landing + ManifestoBeat ($108 gone -> ${manifestoShot}) + StoryDeck $90 preset & 1->4 static Cap & revoke -> PASS`);

    // 1b. 375px / 390px Landing: zero horizontal overflow and the header "Open Console" button fully on-screen
    for (const width of [375, 390]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 2, mobile: true });
      await cdp.send('Page.navigate', { url: `${BASE_URL}/` });
      await cdp.waitFor(`document.querySelector('[data-testid="landing-open-console"]')`, `Landing ${width}px header`);
      await sleep(500);
      const landingMobile = await cdp.eval(`(() => {
        const btn = document.querySelector('[data-testid="landing-open-console"]');
        const r = btn.getBoundingClientRect();
        return { scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, btnRight: r.right, btnWidth: r.width };
      })()`);
      assert.ok(landingMobile.scrollWidth <= landingMobile.innerWidth, `Landing ${width}px horizontal overflow: scrollWidth ${landingMobile.scrollWidth} > ${landingMobile.innerWidth}`);
      assert.ok(landingMobile.btnWidth > 0 && landingMobile.btnRight <= width, `Landing ${width}px Open Console clipped: right edge ${landingMobile.btnRight} > ${width}`);
      if (width === 390) {
        assert.ok(landingMobile.btnRight <= 390, `Open Console right edge ${landingMobile.btnRight} > 390`);
      }
    }
    const landingMobileShot = await cdp.shot('landing-mobile-390');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/` });
    await cdp.waitFor(`document.querySelector('[data-testid="landing-open-console"]')`, 'Landing 1440 reload');
    console.log(`[1b] Landing 375/390px zero overflow + Open Console right edge <= 390 (${landingMobileShot}) -> PASS`);

    // 2. Open Console & verify clean default state (0 fake spend, 0 fake connected assistants, guided 3-step workflow!)
    await cdp.eval(`Array.from(document.querySelectorAll('header button')).find(b => b.innerText.includes('Open Console')).click()`);
    await cdp.waitFor(`location.pathname === '/app' && document.body.innerText.includes('Available pass allowance') && document.querySelector('[data-testid="guided-workflow"]')`, 'Console Overview clean load');
    const overviewTitle = await cdp.eval(`document.title`);
    assert.ok(overviewTitle.startsWith('Overview'), `Expected per-view title starting with Overview, got: ${overviewTitle}`);
    const cleanAudit = await cdp.eval(`(() => {
      const txt = document.body.innerText;
      return {
        hasFakeSpend: txt.includes('$1,219.77'),
        hasZeroAllowance: txt.includes('$0.00'),
        hasZeroConnected: txt.includes('0 / 10'),
      };
    })()`);
    assert.equal(cleanAudit.hasFakeSpend, false, 'Clean workspace must NOT show fake $1,219.77 spend');
    assert.equal(cleanAudit.hasZeroAllowance, true, 'Clean workspace must show $0.00 available pass allowance');
    assert.equal(cleanAudit.hasZeroConnected, true, 'Clean workspace must show 0 / 10 connected assistants');
    await sleep(400);
    console.log(`[2/14] Console Clean Default ($0.00 allowance, 0/10 connected, 3-step guide) + Title ("${overviewTitle}") -> PASS`);

    // 2b. 390px Console: KPI #1 value (e.g. $1,219.77) never truncated
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(500);
    await cdp.waitFor(`document.querySelector('[data-testid="kpi-value"]')`, 'Console KPI value at 390px');
    const kpiAudit = await cdp.eval(`(() => {
      const el = document.querySelector('[data-testid="kpi-value"]');
      return { text: el.innerText, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, docOverflow: document.documentElement.scrollWidth > window.innerWidth };
    })()`);
    assert.ok(kpiAudit.scrollWidth <= kpiAudit.clientWidth, `KPI #1 "${kpiAudit.text}" truncated at 390px: scrollWidth ${kpiAudit.scrollWidth} > clientWidth ${kpiAudit.clientWidth}`);
    assert.equal(kpiAudit.docOverflow, false, 'Console overview overflows horizontally at 390px');
    const kpiShot = await cdp.shot('console-kpi-mobile-390');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    await sleep(300);
    console.log(`[2b] Console 390px KPI #1 "${kpiAudit.text}" not truncated (${kpiShot}) -> PASS`);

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

    // Click 'Simulate request' -> jump to Mandates -> Approve -> capture real one-time mpt_ token!
    await cdp.eval(`(() => {
      const firstRow = document.querySelector('ul.divide-y > li');
      const runBtn = firstRow.querySelector('[data-testid="simulate-request"]');
      if (!runBtn) throw new Error('Simulate request button not found');
      runBtn.click();
    })()`);
    await cdp.waitFor(`location.pathname === '/app/mandates' && document.body.innerText.includes('Merchant quote review')`, 'Simulate request -> Mandates');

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
    console.log('[3/14] Configure (4 tabs + ?ws=) -> Run request -> 1-Tap Approve -> One-Time mpt_ Live Pay -> 5s Poll + Reload -> PASS');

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
    console.log('[4/14] New Mandate Dialog (input preserved across 4s poll) + Toast -> PASS');

    // 5. Opt-in Sample Demo toggle -> Activity Held filter -> Drawer 7-step trace -> Approve drift real EIP-712 settlement -> Reload Persistence
    await cdp.eval(`document.querySelector('[data-testid="toggle-sample-mode"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="sample-data-pill"]')`, 'Sample demo enabled');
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
    console.log('[5/14] Activity Held Filter + 7-Step Drawer + Real EIP-712 Drift Settlement + Reload -> PASS');

    // 6. Wallets & Rails: Connect + Top-up ($2,150 -> $2,300) + Rail Standby Toggle + Reload Persistence
    await cdp.eval(`Array.from(document.querySelectorAll('aside nav button')).find(b => b.innerText.includes('Wallets')).click()`);
    await cdp.waitFor(`location.pathname === '/app/wallets' && document.body.innerText.includes('Base Settlement Pool')`, 'Wallets view');

    await cdp.eval(`(() => {
      const row = Array.from(document.querySelectorAll('section[aria-labelledby="connected-wallets"] li')).find(li => li.innerText.includes('Base Settlement Pool'));
      Array.from(row.querySelectorAll('button')).find(b => b.innerText.includes('Connect')).click();
    })()`);
    await cdp.waitFor(`(() => {
      const row = Array.from(document.querySelectorAll('section[aria-labelledby="connected-wallets"] li')).find(li => li.innerText.includes('Base Settlement Pool'));
      return row && (row.innerText.includes('Adjust Sandbox Limit') || row.innerText.includes('Top up'));
    })()`, 'Base wallet connected');

    await cdp.eval(`(() => {
      const row = Array.from(document.querySelectorAll('section[aria-labelledby="connected-wallets"] li')).find(li => li.innerText.includes('Base Settlement Pool'));
      Array.from(row.querySelectorAll('button')).find(b => b.innerText.includes('Adjust Sandbox Limit') || b.innerText.includes('Top up')).click();
    })()`);
    await cdp.waitFor(`document.querySelector('dialog[open] input[type="number"]')`, 'Adjust sandbox limit dialog');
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
    console.log('[6/14] Wallets Connect + Top-Up ($2,300) + Rail Toggle + Hard Reload Persistence -> PASS');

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
      console.log('[7/14] Multi-Browser Visitor Isolation (Visitor B pristine $2,150 & Active CCIP) -> PASS');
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
      return childRow && childRow.innerText.includes('Revoked');
    })()`, 'CCIP Revoke cascaded to mp_94a2');
    // Expand mp_94a2 row to verify CCIP details moved cleanly into progressive disclosure panel
    await cdp.eval(`(() => {
      const childRow = Array.from(document.querySelectorAll('section[aria-labelledby="mandate-history"] li')).find(li => li.innerText.includes('mp_94a2'));
      childRow.querySelector('button[aria-expanded]').click();
    })()`);
    await cdp.waitFor(`(() => {
      const childRow = Array.from(document.querySelectorAll('section[aria-labelledby="mandate-history"] li')).find(li => li.innerText.includes('mp_94a2'));
      return childRow && (childRow.innerText.includes('Sepolia · Simulated (Sandbox)') || childRow.innerText.includes('Sepolia · Mirrored'));
    })()`, 'Expanded mp_94a2 shows CCIP status');
    console.log('[8/14] Mandates mp_94a1 2-Step CCIP Revoke -> Cascaded to Manus Cue (mp_94a2) -> PASS');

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
    await cdp.waitFor(`document.body.innerText.includes('No payment activity recorded yet')`, 'Workspace reset restored clean empty state');
    console.log('[9/14] Cmd+K Keyboard Enter (Live Mission) + 2-Step Clean Reset Confirmation -> PASS');

    // 10. (a) Sandbox honesty sweep: no fake on-chain claims anywhere in the Sandbox Console
    for (const view of ['/app', '/app/activity', '/app/mandates', '/app/wallets', '/app/connections']) {
      await cdp.send('Page.navigate', { url: `${BASE_URL}${view}` });
      await cdp.waitFor(`location.pathname === '${view}' && document.querySelector('[data-testid="sandbox-proof-strip"]')`, `Console ${view} for honesty sweep`);
      await sleep(400);
      const dishonest = await cdp.eval(`(() => {
        const text = document.body.innerText;
        return (text.match(/HSK anchored|swept_to_owner|revoked_swept/gi) || []);
      })()`);
      assert.equal(dishonest.length, 0, `Sandbox Console ${view} shows dishonest on-chain text: ${dishonest.join(', ')}`);
    }
    console.log('[10a] Sandbox Console honesty sweep (0 "HSK anchored" / "swept_to_owner" across 5 views) -> PASS');

    // 10. (b) Live Verified Proof Inspector modal (DC-0 v2 correlated proof) opens & closes cleanly
    await cdp.send('Page.navigate', { url: `${BASE_URL}/app` });
    await cdp.waitFor(`location.pathname === '/app' && document.querySelector('[data-testid="sandbox-proof-strip"]')`, 'Sandbox strip in Console');
    await cdp.eval(`Array.from(document.querySelectorAll('[data-testid="sandbox-proof-strip"] button')).find(b => b.innerText.includes('Inspect Live Verified Proof')).click()`);
    await cdp.waitFor(`(() => {
      const d = document.querySelector('dialog[open][data-testid="live-proof-dialog"]');
      if (!d) return false;
      const txt = d.innerText;
      return txt.includes('0x149fe66c') && txt.includes('8e8aebdb-4d66') && txt.includes('OrderAlreadyConsumed')
        && txt.includes('ParentChainInactive') && txt.includes('100,041') && txt.includes('Z3I63VAI')
        && txt.includes('node scripts/verify-proofs.mjs');
    })()`, 'Live proof dialog DC-0 v2 content');
    const proofAudit = await cdp.eval(`(() => {
      const d = document.querySelector('dialog[open][data-testid="live-proof-dialog"]');
      return {
        mandateId: d.querySelector('[data-proof-mandate-id]')?.getAttribute('data-proof-mandate-id'),
        flowId: d.querySelector('[data-proof-flow-id]')?.getAttribute('data-proof-flow-id'),
        attribution: d.querySelector('[data-proof-attribution-verified]')?.getAttribute('data-proof-attribution-verified'),
        owner: d.querySelector('[data-proof-owner]')?.getAttribute('data-proof-owner'),
        agentSigner: d.querySelector('[data-proof-agent-signer]')?.getAttribute('data-proof-agent-signer'),
        reverts: d.querySelectorAll('[data-proof-revert]').length,
        architecture: Boolean(d.querySelector('[data-testid="proof-architecture-note"]')),
        links: Array.from(d.querySelectorAll('a')).map(a => a.href),
      };
    })()`);
    assert.equal(proofAudit.mandateId, '0x149fe66c4da3fc990d8d4e381c44e5c85230797275cfbb0d2c05d97fa8ce2a00', 'DC-0 v2 mandateId missing');
    assert.equal(proofAudit.flowId, '8e8aebdb-4d66-4bf0-a72d-2afc7cf643f7', 'DC-0 v2 flowId missing');
    assert.equal(proofAudit.attribution, 'false', 'Flow 8e8aebdb must never be shown as attribution_verified: true');
    assert.notEqual(proofAudit.owner?.toLowerCase(), proofAudit.agentSigner?.toLowerCase(), 'Owner and agentSigner must be distinct');
    assert.equal(proofAudit.reverts, 6, `Expected 6 live revert proofs, got ${proofAudit.reverts}`);
    assert.equal(proofAudit.architecture, true, 'Missing cross-chain architecture note');
    assert.ok(proofAudit.links.some((h) => h.startsWith('https://hsk.blockscout.com/tx/0x2f73711969645024')), 'Missing consume() Blockscout link');
    assert.ok(proofAudit.links.some((h) => h.includes('/tx/0x66650301a24079a0')), 'Missing Sepolia settlement tx link');
    assert.ok(proofAudit.links.some((h) => h.includes('/tx/0x8a8b56933b7060c0')), 'Missing Sepolia MapaeMirror wiring tx link');
    assert.ok(proofAudit.links.some((h) => h.includes('merchant-qa.hashkeymerchant.com/api/v1/payment/flow/8e8aebdb')), 'Missing HSP QA flow link');
    const proofShot = await cdp.shot('live-proof-inspector');
    await cdp.eval(`document.querySelector('dialog[open][data-testid="live-proof-dialog"] button[aria-label="Close"]').click()`);
    await cdp.waitFor(`!document.querySelector('dialog[open]')`, 'Live proof dialog closed');
    console.log(`[10/14] Live Verified Proof Inspector DC-0 v2 (mandateId 0x149fe66c, flowId 8e8aebdb, 6 reverts, attribution honest -> ${proofShot}) -> PASS`);

    // 11. (b) Cross-browser CIBA: agent mapae_request -> owner 1-tap approve in Chrome -> agent poll/quote/pay/idempotent retry/close
    const cibaReq = await mcp('mapae_request', { assistantName: 'Claude Duet', task: 'Browser E2E CIBA scoped pass', capUsd: 150 });
    assert.ok(cibaReq.approvalUrl?.includes('/approve/req_'), `Expected approvalUrl, got ${JSON.stringify(cibaReq)}`);
    assert.match(cibaReq.disposablePassAddress, /^0x[0-9a-fA-F]{40}$/);
    assert.match(cibaReq.pollToken, /^mpp_/);
    const pendingPoll = await mcp('mapae_poll_approval', { requestId: cibaReq.requestId, pollToken: cibaReq.pollToken });
    assert.equal(pendingPoll.status, 'pending');

    const approvePath = new URL(cibaReq.approvalUrl).pathname;
    const ctxD = await openIsolatedContext(port, 'D');
    try {
      const pageD = ctxD.page;
      await pageD.send('Page.navigate', { url: `${BASE_URL}${approvePath}` });
      await pageD.waitFor(`document.querySelector('[data-pass-address="${cibaReq.disposablePassAddress}"]') && document.querySelector('[data-testid="approve-issue"]') && document.querySelector('[data-testid="owner-signin-card"]')`, 'Fresh browser sees unauthenticated approve page + owner sign-in card');
      const unauthAudit = await pageD.eval(`(() => ({
        issueDisabled: document.querySelector('[data-testid="approve-issue"]').disabled,
        mode: document.querySelector('[data-testid="approve-mode-badge"]')?.getAttribute('data-hsp-mode'),
        requesterVerified: document.querySelector('[data-testid="requester-provenance"]')?.getAttribute('data-requester-verified'),
        hasSandboxBypassButton: Boolean(document.querySelector('[data-testid="init-sandbox-owner-session"]')),
        merchantBoxes: document.querySelectorAll('[data-testid="merchant-scope"] input[type="checkbox"]').length,
        scopeRoot: document.querySelector('[data-scope-root]')?.getAttribute('data-scope-root') || null,
      }))()`);
      assert.equal(unauthAudit.issueDisabled, true, 'Approve must be disabled until the owner is authenticated');
      assert.equal(unauthAudit.mode, 'SANDBOX', `Expected Sandbox mode badge, got ${unauthAudit.mode}`);
      assert.equal(unauthAudit.requesterVerified, 'false', 'No-auth MCP requester must be shown as unverified');
      assert.equal(unauthAudit.hasSandboxBypassButton, false, 'Unauthenticated browser must NOT have an anonymous self-session bypass button');
      assert.ok(unauthAudit.merchantBoxes >= 1, 'Missing merchant scope selector');
      assert.match(unauthAudit.scopeRoot ?? '', /^0x[0-9a-f]{64}$/, 'Missing merchant scope Merkle root');
      assert.notEqual(unauthAudit.scopeRoot, `0x${'0'.repeat(64)}`, 'Merchant scope root must never be unrestricted bytes32(0)');
      // The mount must NOT have minted a session on its own
      const stillUnauth = await pageD.eval(`fetch('/api/v1/owner/check', { credentials: 'same-origin' }).then(r => r.json()).then(j => j.authenticated)`);
      assert.equal(stillUnauth, false, '/approve mount must never auto-create an owner session');
      const approveDesktopShot = await pageD.shot('approve-pass-desktop-1440');

      await pageD.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      await sleep(400);
      const approveMobile = await pageD.eval(`(() => {
        const el = document.querySelector('[data-pass-address="${cibaReq.disposablePassAddress}"]');
        const r = el.getBoundingClientRect();
        return { overflow: document.documentElement.scrollWidth > 390, scrollWidth: document.documentElement.scrollWidth, visible: r.width > 0 && r.right <= 390 + 1 };
      })()`);
      assert.equal(approveMobile.overflow, false, `Approve page 390px overflow: ${approveMobile.scrollWidth}`);
      assert.equal(approveMobile.visible, true, 'Pass address not visible within 390px viewport');
      const approveMobileShot = await pageD.shot('approve-pass-mobile-390');

      // Pair Context D inline with pre-existing Owner Console (Context A) -> Approve unlocks in place!
      const ownerPairCodeForCiba = await cdp.eval(`(async () => {
        const r = await fetch('/api/v1/pair/create', { method: 'POST', credentials: 'same-origin' });
        return (await r.json()).code;
      })()`);
      assert.match(ownerPairCodeForCiba, /^pair_/);
      await pageD.eval(`(() => {
        const inp = document.querySelector('#owner-pair-code');
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(inp, ${JSON.stringify(ownerPairCodeForCiba)});
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await sleep(120);
      await pageD.eval(`document.querySelector('[data-testid="owner-pair-submit"]').click()`);
      await pageD.waitFor(`!document.querySelector('[data-testid="owner-signin-card"]') && document.querySelector('[data-testid="approve-issue"]') && !document.querySelector('[data-testid="approve-issue"]').disabled`, 'Approve enabled after pairing pre-existing owner workspace', 20_000);
      await pageD.eval(`document.querySelector('[data-testid="approve-issue"]').click()`);
      await pageD.waitFor(`document.querySelector('[data-testid="approve-active"]') && document.querySelector('[data-testid="approve-active"]').innerText.includes('Pass active')`, 'Pass active confirmation', 20_000);
      await pageD.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

      const approvedPoll = await mcp('mapae_poll_approval', { requestId: cibaReq.requestId, pollToken: cibaReq.pollToken });
      assert.equal(approvedPoll.status, 'approved');
      assert.match(approvedPoll.proxyToken, /^mpt_/);
      assert.equal(approvedPoll.disposablePassAddress, cibaReq.disposablePassAddress);
      const cibaToken = approvedPoll.proxyToken;

      const cibaQuote = await mcp('mapae_quote', { merchantId: 'homecraft', sku: 'hc-mist-400', proxyToken: cibaToken });
      const idemKey = `idem_browser_e2e_${Date.now()}`;
      const pay1 = await mcp('mapae_pay', { orderId: cibaQuote.orderId, proxyToken: cibaToken, idempotencyKey: idemKey });
      assert.ok(['settled', 'auto_settled'].includes(pay1.decision), `Expected settled pay, got ${pay1.decision}: ${pay1.reason ?? ''}`);
      const pay2 = await mcp('mapae_pay', { orderId: cibaQuote.orderId, proxyToken: cibaToken, idempotencyKey: idemKey });
      assert.equal(pay2.idempotentReplay, true, 'Idempotent retry did not replay');
      assert.equal(pay2.receiptId, pay1.receiptId, 'Idempotent retry returned a different receipt');
      const cibaStatus = await mcp('mapae_status', { proxyToken: cibaToken });
      const expectedSpent = pay1.amountKrw ?? cibaQuote.amountKrw;
      assert.equal(cibaStatus.mapae.spentKrw, expectedSpent, `Double charge detected: spent ${cibaStatus.mapae.spentKrw} != ${expectedSpent}`);

      const cibaClosed = await mcp('mapae_close', { proxyToken: cibaToken });
      assert.equal(cibaClosed.status, 'closed');
      const postCloseQuote = await mcp('mapae_quote', { merchantId: 'reviewpulse', sku: 'reviews-top20' });
      let postCloseRejected = false;
      try {
        const postClosePay = await mcp('mapae_pay', { orderId: postCloseQuote.orderId, proxyToken: cibaToken });
        postCloseRejected = String(postClosePay.decision).startsWith('blocked');
      } catch {
        postCloseRejected = true;
      }
      assert.equal(postCloseRejected, true, 'Post-close mapae_pay was not rejected');

      // The pass lives in Context D's (sandbox owner) workspace under the "Pass Addresses" tab
      await pageD.send('Page.navigate', { url: `${BASE_URL}/app/wallets` });
      await pageD.waitFor(`Array.from(document.querySelectorAll('[role="tab"]')).some(b => b.innerText.includes('Pass Addresses'))`, 'Wallets Pass Addresses tab');
      await pageD.eval(`Array.from(document.querySelectorAll('[role="tab"]')).find(b => b.innerText.includes('Pass Addresses')).click()`);
      await pageD.waitFor(`(() => {
        const sec = document.querySelector('[data-testid="scoped-passes"]');
        if (!sec) return false;
        const row = Array.from(sec.querySelectorAll('li')).find(li => li.querySelector('[data-pass-address="${cibaReq.disposablePassAddress}"]'));
        return row && row.innerText.includes('Authority sealed');
      })()`, 'Closed pass shows authority sealed in Wallets', 20_000);
      assertNoErrors(pageD, 'Context D (CIBA)');
      console.log(`[11/14] CIBA: mapae_request -> fresh browser unauthenticated (Approve locked, Sandbox badge, unverified requester, scope root) -> explicit Sandbox owner session -> approve (1440 ${approveDesktopShot} + 390 ${approveMobileShot}) -> poll mpt_ -> pay -> idempotent replay -> close -> post-close rejected -> PASS`);
    } finally {
      await ctxD.dispose();
    }

    // 12. (c) Cross-device pairing: Context A generates QR -> brand-new Context B claims -> same workspaceId; re-claim 410
    await cdp.send('Page.navigate', { url: `${BASE_URL}/app/connections` });
    await cdp.waitFor(`document.querySelector('[data-testid="cross-device-sync"]') && document.querySelector('[data-workspace-id]')`, 'Connections sync card + workspace id');
    const workspaceA = await cdp.eval(`document.querySelector('[data-workspace-id]').getAttribute('data-workspace-id')`);
    await cdp.eval(`Array.from(document.querySelectorAll('[data-testid="cross-device-sync"] button')).find(b => b.innerText.includes('Generate Mobile Pair QR')).click()`);
    await cdp.waitFor(`document.querySelector('[data-pair-url]') && document.querySelector('[data-testid="pair-qr-panel"] img')?.getAttribute('src')?.startsWith('data:image/png')`, 'Pair QR rendered');
    const pairUrl = await cdp.eval(`document.querySelector('[data-pair-url]').getAttribute('data-pair-url')`);
    const pairPath = new URL(pairUrl).pathname;
    assert.match(pairPath, /^\/pair\/pair_/, `Unexpected pairing URL ${pairUrl}`);
    const pairCode = pairPath.split('/').pop();

    const ctxB = await openIsolatedContext(port, 'B');
    try {
      await ctxB.page.send('Page.navigate', { url: `${BASE_URL}${pairPath}` });
      await ctxB.page.waitFor(`document.querySelector('[data-testid="pair-confirm-switch"]') && document.querySelector('[data-testid="confirm-pair-switch"]')`, 'Unauthenticated browser sees explicit pair confirmation (Login-CSRF guard)');
      await ctxB.page.eval(`document.querySelector('[data-testid="confirm-pair-switch"]').click()`);
      await ctxB.page.waitFor(`location.pathname === '/app' && document.querySelector('[data-workspace-id]')?.getAttribute('data-workspace-id') === ${JSON.stringify(workspaceA)}`, 'Context B paired into workspace A', 25_000);
      assertNoErrors(ctxB.page, 'Context B');
    } finally {
      await ctxB.dispose();
    }
    const reclaim = await fetch(`${BASE_URL}/api/v1/pair/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pairCode }),
    });
    assert.equal(reclaim.status, 410, `Re-claiming a used pairing code must be 410, got ${reclaim.status}`);
    console.log(`[12/14] Cross-Device Pairing: A QR -> clean Context B lands on /app with same workspace (${workspaceA}) + re-claim 410 -> PASS`);

    // 12b. Login-CSRF guard: an already signed-in browser never auto-claims a pairing link
    const ctxE = await openIsolatedContext(port, 'E');
    try {
      const pageE = ctxE.page;
      await pageE.send('Page.navigate', { url: `${BASE_URL}/app` });
      await pageE.waitFor(`document.querySelector('[data-workspace-id]')`, 'Context E own workspace');
      const workspaceE = await pageE.eval(`document.querySelector('[data-workspace-id]').getAttribute('data-workspace-id')`);
      const foreignCode = await cdp.eval(`(async () => {
        const r = await fetch('/api/v1/pair/create', { method: 'POST', credentials: 'same-origin' });
        return (await r.json()).code;
      })()`);
      assert.match(foreignCode, /^pair_/);
      await pageE.send('Page.navigate', { url: `${BASE_URL}/pair/${foreignCode}` });
      await pageE.waitFor(`document.querySelector('[data-testid="pair-confirm-switch"]') && document.querySelector('[data-testid="confirm-pair-switch"]')`, 'Signed-in browser sees pair confirmation card');
      await sleep(800);
      const stillOwnWorkspace = await pageE.eval(`fetch('/api/v1/owner/check', { credentials: 'same-origin' }).then(r => r.json()).then(j => j.workspaceId)`);
      assert.equal(stillOwnWorkspace, workspaceE, 'Pairing link silently switched a signed-in browser (login CSRF)');
      await pageE.eval(`document.querySelector('[data-testid="confirm-pair-switch"]').click()`);
      await pageE.waitFor(`document.querySelector('[data-testid="pair-success"]')`, 'Explicit confirm switches workspace', 20_000);
      assertNoErrors(pageE, 'Context E (pair confirm)');
      console.log('[12b] Signed-in browser: pairing link requires explicit "Confirm & Switch Workspace" (no auto-claim) -> PASS');
    } finally {
      await ctxE.dispose();
    }

    // 13. (d) Unpaired drift 401 recovery UI in clean Context C (then recover inline with a 1-time pairing code)
    const driftReq = await mcp('mapae_request', { assistantName: 'Codex', task: 'Browser E2E drift checkpoint', capUsd: 300 });
    const driftDecision = await cdp.eval(`(async () => {
      const r = await fetch('/api/v1/approve/${driftReq.requestId}/decision', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'approve' }),
      });
      return r.status;
    })()`);
    assert.equal(driftDecision, 200, 'Owner approval for drift pass failed');
    const driftPoll = await mcp('mapae_poll_approval', { requestId: driftReq.requestId, pollToken: driftReq.pollToken });
    const driftToken = driftPoll.proxyToken;
    assert.match(driftToken, /^mpt_/);
    const driftQuote = await mcp('mapae_quote', { merchantId: 'homecraft', sku: 'hc-mist-400-surge', proxyToken: driftToken });
    const held = await mcp('mapae_pay', { orderId: driftQuote.orderId, proxyToken: driftToken });
    assert.equal(held.decision, 'held_price_drift', `Expected held_price_drift, got ${held.decision}`);
    assert.ok(held.driftApprovalUrl?.includes('/approve/drift/drift_'), 'Missing driftApprovalUrl');

    const ctxC = await openIsolatedContext(port, 'C');
    try {
      await ctxC.page.send('Page.navigate', { url: `${BASE_URL}${new URL(held.driftApprovalUrl).pathname}` });
      await ctxC.page.waitFor(`document.querySelector('[data-testid="drift-approve"]') && document.querySelector('[data-testid="drift-price"]')?.innerText.includes('%')`, 'Drift approval page');
      await ctxC.page.waitFor(`document.querySelector('[data-testid="drift-unpaired-notice"]')`, 'Proactive owner recovery card before any Approve click');
      await ctxC.page.waitFor(`(() => {
        const n = document.querySelector('[data-testid="drift-unpaired-notice"]');
        return n && n.innerText.includes('Pair this device') && document.querySelector('#drift-pair-code')
          && Array.from(n.querySelectorAll('button')).some(b => b.innerText.includes('SIWE'));
      })()`, 'Unpaired 401 security notice with inline recovery');
      const unpairedShot = await ctxC.page.shot('drift-unpaired-401-notice');
      assertNoErrors(ctxC.page, 'Context C (unpaired 401)');

      // Inline recovery (a): paste a fresh 1-time pairing code from owner Context A, then approve & settle
      const recoveryCode = await cdp.eval(`(async () => {
        const r = await fetch('/api/v1/pair/create', { method: 'POST', credentials: 'same-origin' });
        return (await r.json()).code;
      })()`);
      assert.match(recoveryCode, /^pair_/);
      await ctxC.page.eval(`(() => {
        const inp = document.querySelector('#drift-pair-code');
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(inp, ${JSON.stringify(recoveryCode)});
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await sleep(120);
      await ctxC.page.eval(`document.querySelector('[data-testid="drift-unpaired-notice"] button[type="submit"]').click()`);
      await ctxC.page.waitFor(`document.querySelector('[data-testid="drift-settled"]')`, 'Drift settled after inline pairing', 25_000);
      assertNoErrors(ctxC.page, 'Context C (recovered)');
      const driftAfter = await mcp('mapae_poll_approval', { requestId: held.driftRequestId, pollToken: held.driftPollToken });
      assert.equal(driftAfter.status, 'approved');
      console.log(`[13/14] Unpaired Drift 401 -> inline security notice (${unpairedShot}) -> 1-time pairing code recovery -> settled -> PASS`);
    } finally {
      await ctxC.dispose();
    }

    // 14. Mobile 400px PWA + Service Worker + Zero Console/Page Errors
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 400,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/app/mandates` });
    await cdp.waitFor(`document.body.innerText.includes('Active & Historical Mandates')`, 'Mobile Mandates load');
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
    console.log(`[14/14] Mobile 400px PWA (overflow=false, sw=${mobileAudit.swScripts[0]}) + 0 console/page errors -> PASS\n`);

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
