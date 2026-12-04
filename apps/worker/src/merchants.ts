import type { Address } from 'viem';

export interface DemoMerchant {
  id: string;
  name: string;
  category: string;
  payTo: Address;
  items: Array<{
    sku: string;
    title: string;
    amountKrw: number;
    liveSurgeAmountKrw?: number;
    microFoldable: boolean;
  }>;
}

export const DEMO_MERCHANTS: Record<string, DemoMerchant> = {
  reviewpulse: {
    id: 'reviewpulse',
    name: 'ReviewPulse API',
    category: 'review_api',
    payTo: '0x284532aE4C700453578aa5b95e5B0F9F6176081E',
    items: [
      { sku: 'reviews-top20', title: 'Top 20 humidifier review lookup API', amountKrw: 40, microFoldable: true },
      { sku: 'noise-bench', title: 'Night noise (dB) benchmark API', amountKrw: 40, microFoldable: true },
      { sku: 'filter-tco', title: 'Annual filter cost telemetry API', amountKrw: 40, microFoldable: true },
    ],
  },
  homecraft: {
    id: 'homecraft',
    name: 'HomeCraft Store',
    category: 'shopping',
    // Verified clean HomeCraft merchant payee (never an Anvil default account)
    payTo: '0xca3290e106cfdabd86b0a213a99e51685b58d139',
    items: [
      { sku: 'hc-mist-400', title: 'HomeCraft Low-Noise Humidifier 4.2L', amountKrw: 139_000, microFoldable: false },
      { sku: 'hc-mist-400-surge', title: 'HomeCraft Low-Noise Humidifier 4.2L (Surge Demo)', amountKrw: 139_000, liveSurgeAmountKrw: 155_000, microFoldable: false },
      { sku: 'hc-filter-2p', title: 'Replacement Filter 2-Pack', amountKrw: 32_000, microFoldable: false },
      { sku: 'hc-sensor-mini', title: 'HomeCraft Smart Humidity Sensor Mini', amountKrw: 139, microFoldable: false },
      { sku: 'hc-sensor-surge', title: 'HomeCraft Smart Sensor Mini (Surge +20%)', amountKrw: 139, liveSurgeAmountKrw: 167, microFoldable: false },
    ],
  },
  drpc: {
    id: 'drpc',
    name: 'dRPC Gateway',
    category: 'cloud',
    payTo: '0x46AD0C32E189b58c180453497AA20aE345052c1B',
    items: [
      { sku: 'archive-pack', title: 'Mainnet Archive Compute Pack', amountKrw: 150_000, microFoldable: false },
      { sku: 'trace-burst', title: 'Dedicated Trace Add-on (Burst)', amountKrw: 77_778, microFoldable: false },
      { sku: 'trace-micro', title: 'dRPC Micro Trace Query Pack', amountKrw: 111, microFoldable: true },
    ],
  },
  subgraph: {
    id: 'subgraph',
    name: 'Subgraph Studio',
    category: 'review_api',
    payTo: '0xce9e8f73735BBdF1eC643bAEF6820080F14bF909',
    items: [
      { sku: 'trace-query', title: 'Metered Subgraph Trace Query', amountKrw: 486, microFoldable: true },
      { sku: 'monthly-plan', title: 'Monthly Query Plan (Standing)', amountKrw: 68_056, microFoldable: false },
    ],
  },
  modal: {
    id: 'modal',
    name: 'Modal Compute',
    category: 'cloud',
    payTo: '0xa16a2a3e37BaDfA92e6A8e710bA7601db1033C74',
    items: [
      { sku: 'a100-verify', title: 'A100 Static Verification Run (2h)', amountKrw: 131_250, microFoldable: false },
      { sku: 'fuzz-burst', title: 'Fuzzing Runner Burst (3h)', amountKrw: 155_556, microFoldable: false },
    ],
  },
  tradelens: {
    id: 'tradelens',
    name: 'TradeLens Data',
    category: 'review_api',
    payTo: '0x45FEd58535554e9942129B1b8F65d2608d86A91d',
    items: [
      { sku: 'price-index', title: 'Regional Price Index Lookup', amountKrw: 417, microFoldable: true },
      { sku: 'supplier-pack', title: 'Verified Supplier Quote Pack', amountKrw: 100_000, microFoldable: false },
    ],
  },
};

export function renderPayWithMapaeCheckoutHtml(apiBase = ''): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>HomeCraft Store — Pay with Mapae</title>
<style>
  :root{--bg:#f8f8f6;--card:#ffffff;--ink:#111315;--muted:#5c626e;--line:#e4e5e9;--money:#0b8f55;--accent:#2358f6;}
  *{box-sizing:border-box}
  body{font-family:Inter,-apple-system,BlinkMacSystemFont,"Pretendard",sans-serif;background:var(--bg);color:var(--ink);margin:0;padding:40px 16px;line-height:1.5;}
  main{max-width:540px;margin:0 auto;border:1px solid var(--line);border-radius:16px;padding:28px;background:var(--card);box-shadow:0 12px 32px rgba(17,19,21,.05);}
  .top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px;}
  .badge{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;background:#eef3ff;color:var(--accent);font-size:12px;font-weight:600;}
  .back{color:var(--muted);font-size:13px;text-decoration:none;}
  .back:hover{color:var(--ink);}
  h1{font-size:22px;letter-spacing:-.02em;margin:0 0 6px;}
  p{color:var(--muted);font-size:14px;margin:0 0 20px;}
  .skus{display:grid;gap:8px;margin-bottom:18px;}
  .sku{display:flex;justify-content:space-between;align-items:center;padding:12px 14px;border:1px solid var(--line);border-radius:12px;cursor:pointer;background:var(--card);font:inherit;text-align:left;width:100%;}
  .sku[aria-pressed="true"]{border-color:var(--ink);background:#f3f4f6;}
  .sku small{display:block;color:var(--muted);font-size:12px;}
  .price{font-variant-numeric:tabular-nums;font-weight:600;}
  .meta{display:flex;justify-content:space-between;padding:10px 0;border-top:1px solid var(--line);font-size:13px;color:var(--muted);}
  label{display:block;font-size:13px;font-weight:500;color:var(--muted);margin:16px 0 6px;}
  input{width:100%;padding:11px 12px;border:1px solid #c7cad1;border-radius:10px;font-size:14px;font-family:"IBM Plex Mono",ui-monospace,monospace;}
  button.pay{margin-top:16px;width:100%;padding:13px 16px;border:none;border-radius:10px;background:var(--ink);color:#fff;font-size:15px;font-weight:600;cursor:pointer;}
  button.pay:disabled{opacity:.5;cursor:not-allowed;}
  pre{margin-top:16px;padding:14px;background:#111315;color:#eef2f7;border-radius:12px;font-size:12px;overflow:auto;white-space:pre-wrap;word-break:break-all;}
</style>
</head>
<body>
<main>
  <div class="top">
    <span class="badge">HSP × HashKey Chain</span>
    <a class="back" href="/app/mandates">Open Mapae Console →</a>
  </div>
  <h1>HomeCraft Store Checkout</h1>
  <p>Browser agent merchant checkout powered by scoped Mapae proxy tokens with zero exposed card or wallet keys</p>
  <div class="skus" role="group" aria-label="Select item">
    <button type="button" class="sku" data-sku="hc-mist-400" aria-pressed="true">
      <span><strong>HomeCraft Low-Noise Humidifier 4.2L</strong><small>SKU hc-mist-400 · Commerce</small></span>
      <span class="price">$100.08</span>
    </button>
    <button type="button" class="sku" data-sku="hc-filter-2p" aria-pressed="false">
      <span><strong>Replacement Filter 2-Pack</strong><small>SKU hc-filter-2p · Commerce</small></span>
      <span class="price">$23.04</span>
    </button>
  </div>
  <div class="meta"><span>Settlement rail</span><span>HSP Stablecoin · USDC</span></div>
  <div class="meta"><span>Merchant settlement</span><span>0xca32…d139</span></div>
  <label for="mpt">Mapae proxy token (mpt_…)</label>
  <input id="mpt" placeholder="mpt_..." autocomplete="off" />
  <button id="payBtn" class="pay" data-mapae-merchant="homecraft" data-mapae-sku="hc-mist-400">Pay with Mapae</button>
  <pre id="out" hidden></pre>
</main>
<script>
let selectedSku = 'hc-mist-400';
const payBtn = document.getElementById('payBtn');
document.querySelectorAll('.sku').forEach((btn) => {
  btn.addEventListener('click', () => {
    selectedSku = btn.dataset.sku;
    payBtn.dataset.mapaeSku = selectedSku;
    document.querySelectorAll('.sku').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
  });
});
payBtn.addEventListener('click', async () => {
  const token = document.getElementById('mpt').value.trim();
  const out = document.getElementById('out');
  out.hidden = false;
  if (!token) { out.textContent = 'Enter a scoped Mapae proxy token (mpt_...)'; return; }
  payBtn.disabled = true;
  out.textContent = 'Creating authoritative HSP quote and signing via isolated Signer...';
  try {
    const wsParam = new URLSearchParams(window.location.search).get('ws');
    const wsSuffix = wsParam ? '?ws=' + encodeURIComponent(wsParam) : '';
    const q = await fetch('${apiBase}/api/v1/quote' + wsSuffix, {
      method: 'POST', headers: {'Content-Type':'application/json'},
      credentials: 'same-origin',
      body: JSON.stringify({ merchantId: 'homecraft', sku: selectedSku })
    }).then(r => r.json());
    if (!q.quote) { out.textContent = JSON.stringify(q, null, 2); return; }
    const p = await fetch('${apiBase}/api/v1/pay' + wsSuffix, {
      method: 'POST', headers: {'Content-Type':'application/json'},
      credentials: 'same-origin',
      body: JSON.stringify({ orderId: q.quote.orderId, proxyToken: token })
    }).then(r => r.json());
    out.textContent = JSON.stringify({ quote: q.quote, receipt: p.receipt ?? p }, null, 2);
  } catch (err) {
    out.textContent = String(err);
  } finally {
    payBtn.disabled = false;
  }
});
</script>
</body>
</html>`;
}
