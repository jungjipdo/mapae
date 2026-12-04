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
async function mcp(name, args, wsId = null) {
  const endpoint = wsId ? `${BASE_URL}/mcp?ws=${encodeURIComponent(wsId)}` : `${BASE_URL}/mcp`;
  const res = await fetch(endpoint, {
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

async function mcpInitialize(clientName, wsId) {
  const endpoint = wsId ? `${BASE_URL}/mcp?ws=${encodeURIComponent(wsId)}` : `${BASE_URL}/mcp`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: ++rpcId,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: clientName, version: '1.0.0' },
      },
    }),
  });
  const text = await res.text();
  const jsonText = (res.headers.get('content-type') || '').includes('text/event-stream')
    ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).pop()
    : text;
  const rpc = JSON.parse(jsonText);
  if (rpc.error) {
    throw new Error(`MCP initialize error: ${rpc.error.message}`);
  }
  return rpc.result;
}

async function closeGuideIfOpen(page, forever = false) {
  await sleep(150);
  const isOpen = await page.eval(`Boolean(document.querySelector('[data-testid="console-guide-dialog"][open]'))`);
  if (!isOpen) return false;
  const btnTestId = forever ? 'guide-dismiss-forever' : 'guide-close';
  await page.eval(`document.querySelector('[data-testid="${btnTestId}"]').click()`);
  await page.waitFor(`!document.querySelector('[data-testid="console-guide-dialog"][open]')`, `Guide closed (${btnTestId})`);
  return true;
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

    // 1. Landing Page + ManifestoBeat ($108 removed EN/KO) + StoryDeck $90 cap preset + 1->4 slides + NO Guide on Landing
    await cdp.send('Page.navigate', { url: `${BASE_URL}/` });
    await cdp.waitFor(`document.querySelector('h1') && document.body.innerText.includes('Give your AI a pass')`, 'Landing EN load');

    const landingGuideAudit = await cdp.eval(`({
      hasDesktopBtn: Boolean(document.querySelector('[data-testid="open-guide-button"]')),
      hasMobileBtn: Boolean(document.querySelector('[data-testid="open-guide-button-mobile"]')),
      hasGuideDialog: Boolean(document.querySelector('[data-testid="console-guide-dialog"]')),
    })`);
    assert.equal(landingGuideAudit.hasDesktopBtn, false, 'Landing page must NOT have open-guide-button');
    assert.equal(landingGuideAudit.hasMobileBtn, false, 'Landing page must NOT have open-guide-button-mobile');
    assert.equal(landingGuideAudit.hasGuideDialog, false, 'Landing page must NOT render console-guide-dialog');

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
    console.log(`[1/14] Landing (no Guide) + ManifestoBeat ($108 gone -> ${manifestoShot}) + StoryDeck $90 preset & 1->4 static Cap & revoke -> PASS`);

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

    // 2. Open Console -> Guide auto-opens -> Isolated Humidifier simulator -> Close (re-opens on reload) -> Don't show again (stays closed on reload) -> Reopen via side button -> Clean Console Default
    await cdp.eval(`Array.from(document.querySelectorAll('header button')).find(b => b.innerText.includes('Open Console')).click()`);
    await cdp.waitFor(`location.pathname === '/app' && document.querySelector('[data-testid="console-guide-dialog"][open]')`, 'Guide auto-opens on Console entry');
    await cdp.waitFor(`document.querySelector('[data-testid="guide-isolated-note"]')`, 'Guide isolated simulation note');

    // Run Tab 1 isolated Humidifier simulator (never mutates main Workspace!)
    await cdp.eval(`document.querySelector('[data-testid="guide-run-humidifier"]').click()`);
    await cdp.waitFor(`(() => {
      const spent = document.querySelector('[data-testid="guide-sim-spent"]')?.innerText || '';
      const rem = document.querySelector('[data-testid="guide-sim-remaining"]')?.innerText || '';
      const ev = document.querySelector('[data-testid="guide-sim-events"]')?.innerText || '';
      const drift = document.querySelector('[data-testid="guide-sim-drift-box"]');
      return spent.includes('$100.17') && rem.includes('$7.83') && ev.includes('Exceeds Cap') && Boolean(drift);
    })()`, 'Guide Tab 1 isolated Humidifier simulation');
    await cdp.eval(`document.querySelector('[data-testid="guide-approve-drift"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="guide-sim-drift-box"]')?.innerText.includes('Drift approved & settled in Guide simulation')`, 'Guide local drift approved');

    // "Close" (guide-close) closes session-only -> auto-opens again on reload
    await cdp.eval(`document.querySelector('[data-testid="guide-close"]').click()`);
    await cdp.waitFor(`!document.querySelector('[data-testid="console-guide-dialog"][open]')`, 'Guide closed via Close');
    await cdp.send('Page.reload');
    await cdp.waitFor(`location.pathname === '/app' && document.querySelector('[data-testid="console-guide-dialog"][open]')`, 'Guide re-opens on reload after session Close');

    // "Don't show again" (guide-dismiss-forever) -> stays closed on reload
    await cdp.eval(`document.querySelector('[data-testid="guide-dismiss-forever"]').click()`);
    await cdp.waitFor(`!document.querySelector('[data-testid="console-guide-dialog"][open]')`, 'Guide dismissed forever');
    await cdp.send('Page.reload');
    await cdp.waitFor(`location.pathname === '/app' && document.body.innerText.includes('Available pass allowance')`, 'Console Overview reload after Don\'t show again');
    await sleep(350);
    const guideReopenedAfterDismiss = await cdp.eval(`Boolean(document.querySelector('[data-testid="console-guide-dialog"][open]'))`);
    assert.equal(guideReopenedAfterDismiss, false, 'Guide must stay closed on reload after Don\'t show again');

    // Reopen via side Guide button -> close via guide-start-console
    await cdp.eval(`document.querySelector('[data-testid="open-guide-button"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="console-guide-dialog"][open]')`, 'Guide reopened via side button');
    await cdp.eval(`document.querySelector('[data-testid="guide-start-console"]').click()`);
    await cdp.waitFor(`!document.querySelector('[data-testid="console-guide-dialog"][open]')`, 'Guide closed via Start using console');

    const overviewTitle = await cdp.eval(`document.title`);
    assert.ok(overviewTitle.startsWith('Overview'), `Expected per-view title starting with Overview, got: ${overviewTitle}`);
    const cleanAudit = await cdp.eval(`(() => {
      const txt = document.body.innerText;
      const headerTxt = document.querySelector('header')?.innerText || '';
      return {
        hasFakeSpend: txt.includes('$1,219.77'),
        hasZeroAllowance: txt.includes('$0.00'),
        hasZeroConnected: txt.includes('0 / 10'),
        hasZeroActivities: txt.includes('0 settled · 0 blocked or held'),
        hasSandboxBadge: /\\bSandbox\\b/i.test(headerTxt),
        hasProofStrip: Boolean(document.querySelector('[data-testid="sandbox-proof-strip"]')),
        hasGuidedWorkflow: Boolean(document.querySelector('[data-testid="guided-workflow"]')),
        hasHumidifier: /humidifier/i.test(txt),
      };
    })()`);
    assert.equal(cleanAudit.hasFakeSpend, false, 'Clean workspace must NOT show fake $1,219.77 spend');
    assert.equal(cleanAudit.hasZeroAllowance, true, 'Clean workspace must show $0.00 available pass allowance');
    assert.equal(cleanAudit.hasZeroConnected, true, 'Clean workspace must show 0 / 10 connected assistants');
    assert.equal(cleanAudit.hasZeroActivities, true, 'Guide Humidifier simulator must NOT mutate main workspace activities');
    assert.equal(cleanAudit.hasSandboxBadge, false, 'Header must NOT display Sandbox badge');
    assert.equal(cleanAudit.hasProofStrip, false, 'Console must NOT render sandbox-proof-strip');
    assert.equal(cleanAudit.hasGuidedWorkflow, false, 'Overview must NOT render guided-workflow');
    assert.equal(cleanAudit.hasHumidifier, false, 'Overview must NOT render Humidifier scenario');

    // Also confirm Activity page has 0 activities (Guide simulation stayed isolated), then return to Overview
    await cdp.eval(`Array.from(document.querySelectorAll('aside nav button')).find(b => b.innerText.includes('Activity')).click()`);
    await cdp.waitFor(`location.pathname === '/app/activity' && document.body.innerText.includes('No payment activity recorded yet')`, 'Activity clean default (0 activities)');
    await cdp.eval(`Array.from(document.querySelectorAll('aside nav button')).find(b => b.innerText.includes('Overview')).click()`);
    await cdp.waitFor(`location.pathname === '/app' && document.querySelector('[data-testid="kpi-value"]')`, 'Return to Overview');
    console.log(`[2/14] Console Clean Default ($0.00, 0/10, 0 activities) + Guide Auto-Open/Close/Dismiss/Reopen + Isolated Humidifier Sim + Title ("${overviewTitle}") -> PASS`);

    // 2b. 390px Console: KPI #1 value never truncated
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

    // 3. Verify 0-connected NewMandateDialog empty-state CTA -> Connections 0-connected -> Overlay (plain MCP tools) -> Configure (4 tabs + ?ws=) -> Simulate -> Approve -> mpt_ HTTP 402 Pay -> 5s Poll + Reload!
    await cdp.eval(`Array.from(document.querySelectorAll('aside nav button')).find(b => b.innerText.includes('Payment Passes')).click()`);
    await cdp.waitFor(`location.pathname === '/app/mandates'`, 'Payment Passes 0-connected guard check');
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('New pass')).click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="new-mandate-dialog"][open]') && document.querySelector('[data-testid="no-connected-assistants"]')`, 'Wizard shows no-connected-assistants empty state when 0 assistants connected');
    await cdp.eval(`document.querySelector('[data-testid="no-connected-assistants"] button').click()`);
    await cdp.waitFor(`location.pathname === '/app/connections' && !document.querySelector('[data-testid="new-mandate-dialog"][open]') && document.querySelector('[data-testid="open-connect-overlay"]')`, 'Connect an assistant CTA navigated to Assistants 0-connected view');

    const zeroConnectedAudit = await cdp.eval(`({
      connectedCards: document.querySelectorAll('[data-testid="connected-assistant-card"]').length,
      hasEmptyTitle: document.body.innerText.includes('No connected assistants yet'),
    })`);
    assert.equal(zeroConnectedAudit.connectedCards, 0, '0-connected state must render 0 connected-assistant-card items');
    assert.equal(zeroConnectedAudit.hasEmptyTitle, true, '0-connected state must render clean Connect empty card copy');

    await cdp.eval(`document.querySelector('[data-testid="open-connect-overlay"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="connect-assistant-dialog"][open]')`, 'Connect assistant dialog open');

    // Verify plain-language MCP capabilities tab (no raw mapae_request(...) signatures)
    await cdp.eval(`document.querySelector('#connect-overlay-tab-capabilities').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="connect-assistant-dialog"] [data-testid="mcp-tool-list"]')`, 'Overlay plain-language MCP tool list');
    const plainToolsText = await cdp.eval(`document.querySelector('[data-testid="connect-assistant-dialog"] [data-testid="mcp-tool-list"]').innerText`);
    assert.ok(plainToolsText.includes('Request payment pass') && plainToolsText.includes('Pay within cap'), `Missing plain-language MCP tool descriptions: ${plainToolsText}`);
    assert.ok(!/mapae_request\s*\(/i.test(plainToolsText), `Raw mapae_request(...) signature leaked in plain tool list: ${plainToolsText}`);

    // Back to Assistants tab in overlay -> verify Claude Duet live ?ws= URL -> open Configure drawer (4 tabs)
    await cdp.eval(`document.querySelector('#connect-overlay-tab-assistants').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="connect-assistant-dialog"]').innerText.includes('${BASE_URL}/mcp?ws=')`, 'Connect overlay isolated live MCP URL');
    await cdp.eval(`Array.from(document.querySelectorAll('[data-testid="connect-assistant-dialog"] button')).find(b => b.innerText.trim() === 'Configure').click()`);
    await cdp.waitFor(`document.querySelector('dialog[open]') && !document.querySelector('[data-testid="connect-assistant-dialog"][open]') && document.querySelector('dialog[open]').innerText.includes('${BASE_URL}/mcp?ws=')`, 'Configure drawer isolated live MCP URL');

    // Cycle all 4 tabs cleanly and verify plain-language tools & OpenAPI server URL
    for (let tIdx = 1; tIdx <= 3; tIdx++) {
      await cdp.eval(`document.querySelector('dialog[open] #config-tab-${tIdx}').click()`);
      await sleep(120);
      if (tIdx === 2) {
        const drawerTools = await cdp.eval(`document.querySelector('dialog[open] [data-testid="mcp-tool-list"]')?.innerText || ''`);
        assert.ok(drawerTools.includes('Request payment pass') && !/mapae_request\s*\(/i.test(drawerTools), `Drawer tools tab leaked raw signature: ${drawerTools}`);
      }
    }
    await cdp.waitFor(`document.querySelector('dialog[open] pre').innerText.includes('${BASE_URL}')`, 'OpenAPI tab live server URL');

    // Click 'Run request' (simulate-request) -> jump to Payment Passes -> Approve -> verify ZERO raw mpt_ token leaked in DOM -> run in-app AI Auto-Purchase Overlay!
    await cdp.eval(`document.querySelector('dialog[open] [data-testid="simulate-request"]').click()`);
    await cdp.waitFor(`location.pathname === '/app/mandates' && document.body.innerText.includes('Merchant quote review')`, 'Simulate request -> Payment Passes');

    await cdp.eval(`(() => {
      const queue = document.querySelector('section[aria-labelledby="approval-queue"]');
      const row = Array.from(queue.querySelectorAll('li')).find(li => li.innerText.includes('Merchant quote review'));
      row.querySelector('button[type="submit"]').click();
    })()`);
    await cdp.waitFor(`document.querySelector('section[aria-labelledby="mandate-history"]')?.innerText.includes('Merchant quote review')`, 'Approved pass active in history');

    // Verify CIBA console approval NEVER leaks raw mpt_ bearer token into browser DOM!
    const rawTokenLeaked = await cdp.eval(`Boolean(document.querySelector('[data-issued-proxy-token]')) || /mpt_[a-f0-9]{16,}/.test(document.body.innerText)`);
    assert.equal(rawTokenLeaked, false, 'CIBA Console approval must NEVER leak raw mpt_ token into DOM!');

    // Wait 5s (past a 4s poll tick) to prove epoch/revision guard prevents revert!
    await sleep(5000);
    const stillActiveAfterPoll = await cdp.eval(`document.querySelector('section[aria-labelledby="mandate-history"]')?.innerText.includes('Merchant quote review')`);
    assert.equal(stillActiveAfterPoll, true, 'Approved pass reverted after background poll!');

    // Prove the in-app AI Assistant Purchase Overlay settles $0.03 ReviewPulse API using server-side isolated proxyToken (ZERO human token copy-paste!)
    await cdp.eval(`Array.from(document.querySelectorAll('section[aria-labelledby="mandate-history"] button')).find(b => b.innerText.includes('Test order')).click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="assistant-purchase-dialog"][open]')`, 'AssistantPurchaseDialog opened');
    await cdp.eval(`document.querySelector('[data-testid="assistant-preset-review-api"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="assistant-purchase-result"]')?.innerText.includes('$0.03')`, 'In-app AI $0.03 settlement confirmed');
    await cdp.eval(`document.querySelector('[data-testid="assistant-purchase-dialog"] header button').click()`);
    await cdp.waitFor(`!document.querySelector('[data-testid="assistant-purchase-dialog"][open]')`, 'AssistantPurchaseDialog closed');

    await cdp.send('Page.reload');
    await cdp.waitFor(`document.querySelector('section[aria-labelledby="mandate-history"]')?.innerText.includes('Merchant quote review')`, 'Reload persistence of approved pass');
    console.log('[3/14] Connections 0-connected -> Overlay (plain MCP tools) -> Configure (4 tabs + ?ws=) -> Simulate -> Approve (0 token leak) -> In-App AI Pay -> 5s Poll + Reload -> PASS');

    // 4. Toss-Style 4-Step Mandate Wizard:
    // Send real MCP initialize to /mcp?ws=... (no X-Mapae-Simulated-Request) so Claude Duet & OpenAI dots become Connected!
    const currentWsId = await cdp.eval(`document.querySelector('main[data-workspace-id]').getAttribute('data-workspace-id')`);
    assert.ok(currentWsId && currentWsId !== 'default', `Expected isolated workspaceId on <main>, got: ${currentWsId}`);
    await mcpInitialize('Claude Duet', currentWsId);
    await mcpInitialize('OpenAI dots', currentWsId);

    // Verify both Claude Duet (from live mpt_ pay) and OpenAI dots (from real MCP initialize) appear as connected-assistant-card on /app/connections
    await cdp.eval(`Array.from(document.querySelectorAll('aside nav button')).find(b => b.innerText.includes('Assistants')).click()`);
    await cdp.waitFor(`(() => {
      if (location.pathname !== '/app/connections') return false;
      const cards = Array.from(document.querySelectorAll('[data-testid="connected-assistant-card"]')).map(el => el.innerText);
      return cards.some(t => t.includes('Claude Duet')) && cards.some(t => t.includes('OpenAI dots'));
    })()`, 'Connected assistant cards rendered for Claude Duet & OpenAI dots');
    await cdp.eval(`Array.from(document.querySelectorAll('aside nav button')).find(b => b.innerText.includes('Payment Passes')).click()`);
    await cdp.waitFor(`location.pathname === '/app/mandates'`, 'Return to Payment Passes for wizard');

    // Verify 4-step Toss-style wizard: Step 1 -> Step 2 (input preserved across 4s poll) -> Step 3 (Vault preset) -> Step 4 submit
    await cdp.eval(`Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('New pass')).click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="new-mandate-dialog"][open] [data-testid="wizard-assistant-conn-openai-dots"]')`, 'Wizard Step 1 shows connected OpenAI dots');
    await cdp.eval(`document.querySelector('[data-testid="wizard-assistant-conn-openai-dots"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="new-mandate-dialog"] input[maxlength="120"]')`, 'Wizard auto-advanced to Step 2');
    await cdp.eval(`(() => {
      const missionInput = document.querySelector('[data-testid="new-mandate-dialog"] input[maxlength="120"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(missionInput, 'Browser E2E Audit Pass');
      missionInput.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(4500);
    const inputPreserved = await cdp.eval(`document.querySelector('[data-testid="new-mandate-dialog"] input[maxlength="120"]').value === 'Browser E2E Audit Pass'`);
    assert.equal(inputPreserved, true, 'Polling clobbered open Toss wizard Step 2 mission input!');
    await cdp.eval(`document.querySelector('[data-testid="new-mandate-dialog"] [data-testid="wizard-next"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="new-mandate-dialog"] [data-testid="wizard-cap-50"]')`, 'Wizard Step 3 Vault cap presets');
    await sleep(220);
    await cdp.eval(`document.querySelector('[data-testid="new-mandate-dialog"] [data-testid="wizard-cap-50"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="new-mandate-dialog"] [data-testid="wizard-submit"]')`, 'Wizard auto-advanced to Step 4 Review');
    const reviewText = await cdp.eval(`document.querySelector('[data-testid="new-mandate-dialog"]').innerText`);
    assert.ok(reviewText.includes('OpenAI dots') && reviewText.includes('Browser E2E Audit Pass') && reviewText.includes('$50.00') && reviewText.includes('Mapae Vault'), `Step 4 review summary mismatch: ${reviewText}`);
    await cdp.eval(`document.querySelector('[data-testid="new-mandate-dialog"] [data-testid="wizard-submit"]').click()`);
    await cdp.waitFor(`document.querySelector('section[aria-labelledby="approval-queue"]')?.innerText.includes('Browser E2E Audit Pass')`, 'New pass created in approval queue');
    await cdp.waitFor(`document.querySelector('[role="status"]')?.innerText.includes('Payment pass created')`, 'Payment pass created toast');
    console.log('[4/14] Toss-Style 4-Step Wizard (real MCP connect -> connected-assistant-card -> 4s poll preservation -> Vault preset -> Submit + Toast) -> PASS');

    // 5. Opt-in Sample API -> Activity Held filter -> Drawer 7-step trace -> Approve drift real EIP-712 settlement -> Reload Persistence
    const sampleEnabled = await cdp.eval(`(async () => {
      const s = await fetch('/api/v1/owner/session', { method: 'POST', credentials: 'same-origin' });
      const { ownerSessionToken } = await s.json();
      const r = await fetch('/api/v1/workspace/sample', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Mapae-Owner-Session': ownerSessionToken },
        body: JSON.stringify({ enabled: true }),
      });
      return r.ok;
    })()`);
    assert.equal(sampleEnabled, true, 'POST /api/v1/workspace/sample failed');
    await cdp.send('Page.navigate', { url: `${BASE_URL}/app/activity` });
    await cdp.waitFor(`location.pathname === '/app/activity' && document.body.innerText.includes('Dedicated Trace Add-on (Burst)')`, 'Activity view with opt-in sample data');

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
    console.log('[5/14] Opt-in Sample API -> Activity Held Filter + 7-Step Drawer + Real EIP-712 Drift Settlement + Reload -> PASS');

    // 6. Vault & Passes: Connect Reserve Vault (w-base-reserve) + Deposit to Vault ($2,150 -> $2,300) + Verify NO Settlement Matrix / Safe 2/3 / EOA + Reload Persistence
    await cdp.eval(`Array.from(document.querySelectorAll('aside nav button')).find(b => b.innerText.includes('Vault & Passes')).click()`);
    await cdp.waitFor(`location.pathname === '/app/wallets' && document.querySelector('[data-wallet-id="w-base-reserve"]')?.innerText.includes('Reserve Vault')`, 'Vault & Passes view');

    const vaultAudit = await cdp.eval(`(() => {
      const txt = document.body.innerText;
      return {
        hasSettlementMatrix: txt.includes('Settlement Matrix'),
        hasTreasurySafe: txt.includes('Treasury Safe 2/3'),
        hasOperationsEoa: txt.includes('Operations EOA'),
        railSwitches: document.querySelectorAll('button[role="switch"]').length,
      };
    })()`);
    assert.equal(vaultAudit.hasSettlementMatrix, false, 'Settlement Matrix must NOT exist on Vault & Passes page');
    assert.equal(vaultAudit.hasTreasurySafe, false, 'Treasury Safe 2/3 must NOT appear in everyday Vault view');
    assert.equal(vaultAudit.hasOperationsEoa, false, 'Operations EOA must NOT appear in everyday Vault view');
    assert.equal(vaultAudit.railSwitches, 0, 'Rail toggle switches must NOT exist on everyday Vault page');

    await cdp.eval(`(() => {
      const row = document.querySelector('[data-wallet-id="w-base-reserve"]');
      Array.from(row.querySelectorAll('button')).find(b => b.innerText.includes('Connect')).click();
    })()`);
    await cdp.waitFor(`(() => {
      const row = document.querySelector('[data-wallet-id="w-base-reserve"]');
      return row && row.innerText.includes('Deposit to Vault');
    })()`, 'Reserve Vault connected');

    await cdp.eval(`(() => {
      const row = document.querySelector('[data-wallet-id="w-base-reserve"]');
      Array.from(row.querySelectorAll('button')).find(b => b.innerText.includes('Deposit to Vault')).click();
    })()`);
    await cdp.waitFor(`document.querySelector('dialog[open] input[type="number"]')`, 'Deposit to Vault dialog');
    await cdp.eval(`(() => {
      const inp = document.querySelector('dialog[open] input[type="number"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(inp, '150');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(120);
    await cdp.eval(`document.querySelector('dialog[open] button[type="submit"]').click()`);
    await cdp.waitFor(`document.body.innerText.includes('$2,300.00')`, 'Reserve Vault deposited to $2,300.00');

    await cdp.send('Page.reload');
    await cdp.waitFor(`document.body.innerText.includes('$2,300.00')`, 'Reload persistence of Reserve Vault balance');
    const postReloadMatrix = await cdp.eval(`document.body.innerText.includes('Settlement Matrix')`);
    assert.equal(postReloadMatrix, false, 'Settlement Matrix must remain absent after reload');
    console.log('[6/14] Vault & Passes Connect (w-base-reserve) + Deposit to Vault ($2,300) + No Settlement Matrix + Reload -> PASS');

    // 7. Second independent browser profile isolation proof (Visitor B gets own workspace; never sees Visitor A's $2,300 Reserve Vault!)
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
      await cdpB.waitFor(`document.querySelector('[data-testid="console-guide-dialog"][open]')`, 'Visitor B Guide auto-opened');
      await closeGuideIfOpen(cdpB);
      await cdpB.waitFor(`document.querySelector('[data-wallet-id="w-base-reserve"]')?.innerText.includes('Reserve Vault')`, 'Visitor B Vault view load');
      await sleep(500);
      const visitorBIsolated = await cdpB.eval(`(() => {
        const text = document.body.innerText;
        return {
          hasOriginal2150: text.includes('$2,150.00'),
          hasLeaked2300: text.includes('$2,300.00'),
          hasSettlementMatrix: text.includes('Settlement Matrix'),
          hasTreasurySafe: text.includes('Treasury Safe 2/3'),
        };
      })()`);
      assert.equal(visitorBIsolated.hasOriginal2150, true, 'Visitor B missing pristine $2,150.00 Reserve Vault');
      assert.equal(visitorBIsolated.hasLeaked2300, false, 'Visitor A $2,300.00 mutation leaked into Visitor B!');
      assert.equal(visitorBIsolated.hasSettlementMatrix, false, 'Visitor B must NOT show Settlement Matrix');
      assert.equal(visitorBIsolated.hasTreasurySafe, false, 'Visitor B must NOT show Treasury Safe 2/3');
      cdpB.close();
      console.log('[7/14] Multi-Browser Visitor Isolation (Visitor B pristine $2,150 Reserve Vault, Guide handled) -> PASS');
    } finally {
      chromeB.kill('SIGTERM');
      await sleep(300);
      try {
        fs.rmSync(userDataDirB, { recursive: true, force: true, maxRetries: 3 });
      } catch {}
    }

    // 8. Payment Passes mp_94a1 2-Step CCIP Revoke Cascade to Manus Cue (mp_94a2)
    await cdp.eval(`Array.from(document.querySelectorAll('aside nav button')).find(b => b.innerText.includes('Payment Passes')).click()`);
    await cdp.waitFor(`location.pathname === '/app/mandates' && document.body.innerText.includes('mp_94a1')`, 'Payment Passes view');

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
    // Expand mp_94a2 row + Technical details disclosure to verify CCIP status
    await cdp.eval(`(() => {
      const childRow = Array.from(document.querySelectorAll('section[aria-labelledby="mandate-history"] li')).find(li => li.innerText.includes('mp_94a2'));
      childRow.querySelector('button[aria-expanded]').click();
    })()`);
    await cdp.waitFor(`(() => {
      const childRow = Array.from(document.querySelectorAll('section[aria-labelledby="mandate-history"] li')).find(li => li.innerText.includes('mp_94a2'));
      return Boolean(childRow && childRow.querySelector('details summary'));
    })()`, 'mp_94a2 expanded with Technical details disclosure');
    await cdp.eval(`(() => {
      const childRow = Array.from(document.querySelectorAll('section[aria-labelledby="mandate-history"] li')).find(li => li.innerText.includes('mp_94a2'));
      childRow.querySelector('details summary').click();
    })()`);
    await cdp.waitFor(`(() => {
      const childRow = Array.from(document.querySelectorAll('section[aria-labelledby="mandate-history"] li')).find(li => li.innerText.includes('mp_94a2'));
      return childRow && (childRow.innerText.includes('Sepolia · Simulated') || childRow.innerText.includes('Sepolia · Mirrored'));
    })()`, 'Expanded mp_94a2 Technical details shows CCIP status');
    console.log('[8/14] Payment Passes mp_94a1 2-Step CCIP Revoke -> Cascaded to Manus Cue (mp_94a2) -> PASS');

    // 9. Cmd+K Keyboard Execution (open-guide) + 2-Step Clean Reset Confirmation
    await cdp.eval(`document.querySelector('aside button[title="⌘K"]').click()`);
    await cdp.waitFor(`document.querySelector('dialog[open] input[type="search"]')`, 'Cmd+K open');
    await cdp.eval(`(() => {
      const inp = document.querySelector('dialog[open] input[type="search"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(inp, 'guide');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(150);
    await cdp.eval(`document.querySelector('dialog[open] input[type="search"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    await cdp.waitFor(`document.querySelector('[data-testid="console-guide-dialog"][open]')`, 'Cmd+K Enter opened Console Guide');
    await closeGuideIfOpen(cdp);

    // 2-Step Reset via Cmd+K (first click asks to confirm; second click restores cleanly!)
    await cdp.eval(`document.querySelector('aside button[title="⌘K"]').click()`);
    await cdp.waitFor(`document.querySelector('dialog[open]')`, 'Cmd+K reset open');
    await cdp.eval(`Array.from(document.querySelectorAll('dialog[open] button')).find(b => b.innerText.includes('Reset workspace state')).click()`);
    await cdp.waitFor(`document.querySelector('dialog[open]')?.innerText.includes('Confirm reset')`, 'Reset 2-step confirmation prompt');
    await cdp.eval(`Array.from(document.querySelectorAll('dialog[open] button')).find(b => b.innerText.includes('Confirm reset')).click()`);
    await cdp.waitFor(`document.querySelector('[role="status"]')?.innerText.includes('Workspace state restored')`, 'Workspace reset toast');
    await cdp.eval(`Array.from(document.querySelectorAll('aside nav button')).find(b => b.innerText.includes('Activity')).click()`);
    await cdp.waitFor(`location.pathname === '/app/activity' && document.body.innerText.includes('No payment activity recorded yet')`, 'Workspace reset restored clean empty Activity state');
    console.log('[9/14] Cmd+K Keyboard Enter (Open Guide) + 2-Step Clean Reset Confirmation -> PASS');

    // 10. (a) Everyday Console honesty sweep across all 5 views (no Sandbox badge/strip, no HSK anchored, no Safe 2/3 / EOA, no Settlement Matrix, no raw mapae_request() signatures)
    for (const view of ['/app', '/app/activity', '/app/mandates', '/app/wallets', '/app/connections']) {
      await cdp.send('Page.navigate', { url: `${BASE_URL}${view}` });
      await cdp.waitFor(`location.pathname === '${view}' && document.querySelector('main[data-workspace-id]')`, `Console ${view} for honesty sweep`);
      await sleep(400);
      const sweep = await cdp.eval(`(() => {
        const text = document.body.innerText;
        const headerText = document.querySelector('header')?.innerText || '';
        const matches = text.match(/HSK anchored|swept_to_owner|revoked_swept|Treasury Safe 2\\/3|Operations EOA|Settlement Matrix|mapae_request\\(/gi) || [];
        return {
          hasProofStrip: Boolean(document.querySelector('[data-testid="sandbox-proof-strip"]')),
          hasGuidedWorkflow: Boolean(document.querySelector('[data-testid="guided-workflow"]')),
          hasHeaderSandbox: /\\bSandbox\\b/i.test(headerText),
          matches,
        };
      })()`);
      assert.equal(sweep.hasProofStrip, false, `${view} must NOT render sandbox-proof-strip`);
      assert.equal(sweep.hasGuidedWorkflow, false, `${view} must NOT render guided-workflow`);
      assert.equal(sweep.hasHeaderSandbox, false, `${view} header must NOT show Sandbox badge`);
      assert.equal(sweep.matches.length, 0, `Console ${view} shows legacy/dishonest text: ${sweep.matches.join(', ')}`);
    }
    console.log('[10a] Console honesty sweep (0 Sandbox chrome / HSK anchored / Safe 2/3 / EOA / Settlement Matrix / raw signatures across 5 views) -> PASS');

    // 10. (b) Guide Tab 2: Architecture (ERC-3009, x402, Mandate) + Embedded LiveProofContent (DC-0 v2)
    await cdp.send('Page.navigate', { url: `${BASE_URL}/app` });
    await cdp.waitFor(`location.pathname === '/app' && document.querySelector('[data-testid="open-guide-button"]')`, 'Console Overview for Guide Tab 2');
    await cdp.eval(`document.querySelector('[data-testid="open-guide-button"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="console-guide-dialog"][open]')`, 'Guide opened for Tab 2');
    await cdp.eval(`document.querySelector('[data-testid="guide-tab-architecture"]').click()`);
    await cdp.waitFor(`(() => {
      const d = document.querySelector('[data-testid="console-guide-dialog"][open]');
      const proof = d?.querySelector('[data-testid="live-proof-content"]');
      if (!d || !proof) return false;
      const txt = d.innerText;
      return txt.includes('ERC-3009') && txt.includes('x402') && txt.includes('Payment Mandate')
        && txt.includes('0x149fe66c') && txt.includes('8e8aebdb-4d66') && txt.includes('OrderAlreadyConsumed')
        && txt.includes('ParentChainInactive') && txt.includes('100,041') && txt.includes('Z3I63VAI')
        && txt.includes('node scripts/verify-proofs.mjs');
    })()`, 'Guide Tab 2 Architecture + DC-0 v2 LiveProofContent');
    const proofAudit = await cdp.eval(`(() => {
      const d = document.querySelector('[data-testid="console-guide-dialog"][open]');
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
    await closeGuideIfOpen(cdp);
    console.log(`[10/14] Guide Tab 2 Architecture (ERC-3009/x402/Mandate) + DC-0 v2 LiveProofContent (0x149fe66c, 8e8aebdb, 6 reverts -> ${proofShot}) -> PASS`);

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

      // The pass lives in Context D's (sandbox owner) workspace under the "Pass Addresses" tab (close auto-opened Guide first)
      await pageD.send('Page.navigate', { url: `${BASE_URL}/app/wallets` });
      await pageD.waitFor(`document.querySelector('[data-testid="console-guide-dialog"][open]')`, 'Context D Guide auto-opened on /app/wallets');
      await closeGuideIfOpen(pageD);
      await pageD.waitFor(`Array.from(document.querySelectorAll('[role="tab"]')).some(b => b.innerText.includes('Pass Addresses'))`, 'Vault Pass Addresses tab');
      await pageD.eval(`Array.from(document.querySelectorAll('[role="tab"]')).find(b => b.innerText.includes('Pass Addresses')).click()`);
      await pageD.waitFor(`(() => {
        const sec = document.querySelector('[data-testid="scoped-passes"]');
        if (!sec) return false;
        const row = Array.from(sec.querySelectorAll('li')).find(li => li.querySelector('[data-pass-address="${cibaReq.disposablePassAddress}"]'));
        return row && row.innerText.includes('Authority sealed');
      })()`, 'Closed pass shows authority sealed in Vault & Passes', 20_000);
      assertNoErrors(pageD, 'Context D (CIBA)');
      console.log(`[11/14] CIBA: mapae_request -> fresh browser unauthenticated (Approve locked, Sandbox badge, unverified requester, scope root) -> pair -> approve (1440 ${approveDesktopShot} + 390 ${approveMobileShot}) -> poll mpt_ -> pay -> idempotent replay -> close -> post-close rejected -> PASS`);
    } finally {
      await ctxD.dispose();
    }

    // 12. (c) Cross-device pairing: verify [data-workspace-id] on <main> in /app & /app/connections; open +Connect overlay -> Device Sync tab -> generate QR -> Context B claims -> same workspaceId; re-claim 410
    await cdp.send('Page.navigate', { url: `${BASE_URL}/app` });
    await cdp.waitFor(`location.pathname === '/app' && document.querySelector('main[data-workspace-id]')`, 'Overview <main data-workspace-id>');
    const workspaceOverview = await cdp.eval(`document.querySelector('main[data-workspace-id]').getAttribute('data-workspace-id')`);
    await cdp.send('Page.navigate', { url: `${BASE_URL}/app/connections` });
    await cdp.waitFor(`location.pathname === '/app/connections' && document.querySelector('main[data-workspace-id]') && document.querySelector('[data-testid="open-connect-overlay"]')`, 'Connections <main data-workspace-id> + Connect card');
    const workspaceA = await cdp.eval(`document.querySelector('main[data-workspace-id]').getAttribute('data-workspace-id')`);
    assert.equal(workspaceA, workspaceOverview, 'Workspace ID mismatch between /app and /app/connections');

    await cdp.eval(`document.querySelector('[data-testid="open-connect-overlay"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="connect-assistant-dialog"][open]')`, 'Connect overlay for Device Sync');
    await cdp.eval(`document.querySelector('#connect-overlay-tab-sync').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="cross-device-sync"]')`, 'Device Sync tab panel');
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
      await ctxB.page.waitFor(`location.pathname === '/app' && document.querySelector('main[data-workspace-id]')?.getAttribute('data-workspace-id') === ${JSON.stringify(workspaceA)}`, 'Context B paired into workspace A', 25_000);
      await closeGuideIfOpen(ctxB.page);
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
    console.log(`[12/14] Cross-Device Pairing: Connect Overlay Device Sync QR -> clean Context B lands on /app with same workspace (${workspaceA}) + re-claim 410 -> PASS`);

    // 12b. Login-CSRF guard: an already signed-in browser never auto-claims a pairing link
    const ctxE = await openIsolatedContext(port, 'E');
    try {
      const pageE = ctxE.page;
      await pageE.send('Page.navigate', { url: `${BASE_URL}/app` });
      await pageE.waitFor(`document.querySelector('main[data-workspace-id]')`, 'Context E own workspace');
      await closeGuideIfOpen(pageE);
      const workspaceE = await pageE.eval(`document.querySelector('main[data-workspace-id]').getAttribute('data-workspace-id')`);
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

    // 14. Mobile 390px & 400px Parity (Connections horizontal snap + overlay, Overview, Payment Passes) + PWA SW + Zero Console/Page Errors
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/app/connections` });
    await closeGuideIfOpen(cdp);
    await cdp.waitFor(`document.querySelector('[data-testid="open-connect-overlay"]')`, 'Mobile 390px Connections load');
    await sleep(400);
    const connMobileAudit = await cdp.eval(`(() => ({
      overflow: document.documentElement.scrollWidth > 390,
      scrollWidth: document.documentElement.scrollWidth,
      mobileGuideBtnVisible: (document.querySelector('[data-testid="open-guide-button-mobile"]')?.getBoundingClientRect().width || 0) > 0,
    }))()`);
    assert.equal(connMobileAudit.overflow, false, `Mobile 390px Connections overflow: ${connMobileAudit.scrollWidth}`);
    assert.equal(connMobileAudit.mobileGuideBtnVisible, true, 'Mobile Guide header pill must be visible at 390px');
    await cdp.eval(`document.querySelector('[data-testid="open-connect-overlay"]').click()`);
    await cdp.waitFor(`document.querySelector('[data-testid="connect-assistant-dialog"][open]')`, 'Mobile 390px Connect overlay');
    const overlayOverflow = await cdp.eval(`document.documentElement.scrollWidth > 390`);
    assert.equal(overlayOverflow, false, 'Mobile 390px Connect overlay caused horizontal overflow');
    await cdp.eval(`document.querySelector('[data-testid="connect-assistant-dialog"] button[aria-label="Close"]').click()`);

    await cdp.send('Page.navigate', { url: `${BASE_URL}/app` });
    await closeGuideIfOpen(cdp);
    await cdp.waitFor(`document.querySelector('[data-testid="kpi-value"]')`, 'Mobile 390px Overview');
    await sleep(300);
    const overviewOverflow = await cdp.eval(`document.documentElement.scrollWidth > 390`);
    assert.equal(overviewOverflow, false, 'Mobile 390px Overview caused horizontal overflow');

    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 400,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await cdp.send('Page.navigate', { url: `${BASE_URL}/app/mandates` });
    await closeGuideIfOpen(cdp);
    await cdp.waitFor(`document.body.innerText.includes('Active & Historical Passes')`, 'Mobile 400px Payment Passes load');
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
    assert.equal(mobileAudit.overflow, false, `Mobile 400px Payment Passes overflow detected: ${mobileAudit.scrollWidth}`);
    assert.ok(mobileAudit.swCount >= 1, 'Expected Service Worker (/sw.js) registered');
    assert.equal(cdp.pageErrors.length, 0, `Uncaught page errors: ${cdp.pageErrors.join('; ')}`);
    assert.equal(cdp.consoleErrors.length, 0, `Console errors: ${cdp.consoleErrors.join('; ')}`);
    console.log(`[14/14] Mobile 390px/400px Parity (Connections/Overview/Payment Passes overflow=false, sw=${mobileAudit.swScripts[0]}) + 0 console/page errors -> PASS\n`);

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
