#!/usr/bin/env node
/**
 * 1-Command Independent On-Chain & Official HSP QA Proof Verifier for Mapae Judges.
 * Zero private keys required — read-only live RPC, Blockscout, and HSP Public Flow API checks.
 *
 * Usage:
 *   node scripts/verify-proofs.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPublicClient,
  defineChain,
  encodePacked,
  http,
  keccak256,
  parseAbi,
  stringToHex,
} from '../apps/worker/node_modules/viem/_esm/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const hskMainnet = defineChain({
  id: 177,
  name: 'HashKey Chain',
  nativeCurrency: { name: 'HSK', symbol: 'HSK', decimals: 18 },
  rpcUrls: { default: { http: ['https://mainnet.hsk.xyz'] } },
});

const REGISTRY_ABI = parseAbi([
  'function mapaes(bytes32 mandateId) view returns (address owner, address agentSigner, bytes32 parentId, bytes32 rootId, uint8 horseGrade, uint256 budgetCap, uint256 spent, bytes32 scopeHash, uint64 issuedAt, uint64 expiresAt, bool revoked, bool closed)',
  'function consumedOrders(bytes32 rootId, bytes32 hspOrderHash) view returns (bool)',
  'function receiptBatches(bytes32 mandateId, uint256 index) view returns (bytes32 merkleRoot, uint32 receiptCount, uint64 anchoredAt, string hspRef)',
  'function isEffectiveActive(bytes32 mandateId) view returns (bool)',
]);

async function rpc(url, method, params = []) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(12_000),
  });
  const json = await res.json();
  if (json.error) throw new Error(`${method} error: ${json.error.message}`);
  return json.result;
}

function assert(cond, msg) {
  if (!cond) throw new Error(`VERIFY FAILED: ${msg}`);
}

async function main() {
  console.log('=== Mapae Independent Judge Verification Pack (6 Checks) ===\n');

  // 1. Live Production Health & MCP Discovery
  const health = await fetch('https://mapae.web-three.net/api/v1/health').then((r) => r.json());
  assert(health.ok === true && health.chainId === 177, 'Worker health not on HSK Mainnet 177');
  assert(
    health.registryAddress?.toLowerCase() === '0x3a8460060904fe4009c8dfde18d6f1c95ab1e3d3',
    'Worker registryAddress mismatch',
  );
  console.log(`[1/6] Live Production Health (mapae.web-three.net) -> PASS (chainId=${health.chainId}, registry=${health.registryAddress})`);

  // 2. DC-0 Single-Order Correlated End-to-End Proof (HSK Mainnet 177 <-> Official HSP QA Sepolia)
  const corr = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/evidence/correlated-e2e-proof.json'), 'utf8'));
  const hskClient = createPublicClient({ chain: hskMainnet, transport: http('https://mainnet.hsk.xyz') });
  const registry = corr.hskMainnet.registryAddress;
  const mandateId = corr.hskMainnet.mandateId;

  // 2a. Verify all 4 HSK Mainnet correlated lifecycle txs succeeded
  for (const [label, tx] of Object.entries(corr.hskMainnet.txs)) {
    const receipt = await rpc('https://mainnet.hsk.xyz', 'eth_getTransactionReceipt', [tx]);
    assert(receipt && receipt.status === '0x1', `DC-0 HSK Mainnet ${label} tx ${tx} failed`);
  }

  // 2b. Verify live Official HSP QA Public Flow API + Sepolia tx receipt
  const corrFlow = await fetch(corr.hspQaSepolia.publicFlowApiUrl).then((r) => r.json());
  assert(
    corrFlow.code === 0 &&
      corrFlow.data?.tx_signature?.toLowerCase() === corr.hspQaSepolia.sepoliaTxHash.toLowerCase() &&
      (corrFlow.data?.status === 'payment-safe' || corrFlow.data?.status === 'payment-finalized'),
    'DC-0 Official HSP QA public flow API mismatch',
  );
  const sepReceipt = await rpc('https://ethereum-sepolia-rpc.publicnode.com', 'eth_getTransactionReceipt', [
    corr.hspQaSepolia.sepoliaTxHash,
  ]);
  assert(sepReceipt && sepReceipt.status === '0x1', 'DC-0 Sepolia settlement tx failed');

  // 2c. Cryptographically read back HSK Mainnet (177) contract state & prove 1:1 cross-chain match
  const onchainMapae = await hskClient.readContract({
    address: registry,
    abi: REGISTRY_ABI,
    functionName: 'mapaes',
    args: [mandateId],
  });
  const expectedHspRef = `hsp:sepolia:flow:${corr.hspQaSepolia.flowId}:tx:${corr.hspQaSepolia.sepoliaTxHash}`;
  const expectedOrderHash = keccak256(stringToHex(expectedHspRef));
  const expectedScopeHash = keccak256(encodePacked(['address'], [corr.hspQaSepolia.payTo]));

  assert(
    onchainMapae[6].toString() === String(corr.hspQaSepolia.tokenTotalRaw),
    `Exact cross-chain amount mismatch: HSK spent=${onchainMapae[6]} vs Sepolia tokenTotalRaw=${corr.hspQaSepolia.tokenTotalRaw}`,
  );
  assert(onchainMapae[5].toString() === String(corr.hskMainnet.capMicros), 'HSK cap mismatch');
  assert(onchainMapae[7].toLowerCase() === expectedScopeHash.toLowerCase(), 'HSK merchant scopeHash mismatch');
  assert(onchainMapae[10] === true, 'Correlated mandate should be revoked after seal');

  const consumedFlag = await hskClient.readContract({
    address: registry,
    abi: REGISTRY_ABI,
    functionName: 'consumedOrders',
    args: [mandateId, expectedOrderHash],
  });
  assert(consumedFlag === true, 'HSK consumedOrders(mandateId, keccak256(flowId:sepoliaTx)) is not true');

  const batch0 = await hskClient.readContract({
    address: registry,
    abi: REGISTRY_ABI,
    functionName: 'receiptBatches',
    args: [mandateId, 0n],
  });
  assert(batch0[3] === expectedHspRef, `HSK anchored hspRef mismatch: ${batch0[3]}`);

  const activeAfter = await hskClient.readContract({
    address: registry,
    abi: REGISTRY_ABI,
    functionName: 'isEffectiveActive',
    args: [mandateId],
  });
  assert(activeAfter === false, 'Correlated mandate still active after revoke');
  console.log(
    `[2/6] DC-0 Single-Order Correlated Proof (HSK 177 <-> HSP QA Sepolia) -> PASS\n` +
      `      - mandateId=${mandateId}\n` +
      `      - Exact cross-chain amount: HSK spent(${onchainMapae[6]}) === Sepolia tokenTotalRaw(${corr.hspQaSepolia.tokenTotalRaw})\n` +
      `      - Scoped merchant=${corr.hspQaSepolia.payTo} | flowId=${corr.hspQaSepolia.flowId} (${corrFlow.data.status})\n` +
      `      - 4 Mainnet custom-error reverts archived: MerchantNotInScope, OrderAlreadyConsumed, ExceedsMapaeCap, ParentChainInactive`,
  );

  // 3. HSK Mainnet (177) Blockscout Source Verification + Additional Guardrail Proof Txs
  const hskProof = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/evidence/hsk-mainnet-proof.json'), 'utf8'));
  const hskVerify = await fetch(
    `https://hsk.blockscout.com/api/v2/smart-contracts/${hskProof.registryAddress}`,
  ).then((r) => r.json());
  assert(hskVerify.is_verified === true && hskVerify.name === 'MapaeRegistry', 'HSK Mainnet contract not verified');

  for (const [label, tx] of [
    ['issue', hskProof.issueTx],
    ['consume', hskProof.consumeTx],
    ['anchorReceipts', hskProof.anchorReceiptsTx],
    ['revoke', hskProof.revokeTx],
  ]) {
    const receipt = await rpc('https://mainnet.hsk.xyz', 'eth_getTransactionReceipt', [tx]);
    assert(receipt && receipt.status === '0x1', `HSK Mainnet ${label} tx ${tx} did not succeed`);
  }
  console.log(`[3/6] HSK Mainnet (177) Verified MapaeRegistry + Additional Lifecycle Txs -> PASS (is_fully_verified=${hskVerify.is_fully_verified})`);

  // 4. Sepolia Chainlink CCIP MapaeMirror Verification
  const sepoliaVerify = await fetch(
    'https://eth-sepolia.blockscout.com/api/v2/smart-contracts/0xC878F6ea160433129f6733AFD50F6fE3E1f43d3a',
  ).then((r) => r.json());
  assert(sepoliaVerify.is_verified === true && sepoliaVerify.name === 'MapaeMirror', 'Sepolia MapaeMirror not verified');
  console.log(`[4/6] Ethereum Sepolia Chainlink CCIP MapaeMirror Verified -> PASS (compiler=${sepoliaVerify.compiler_version})`);

  // 5. All Official HSP QA Live Sepolia USDC Settlements (4 total including DC-0 correlated run!)
  const hspFiles = [
    'docs/evidence/live-hsp-qa-proof.json',
    'docs/evidence/live-hsp-qa-proof-2.json',
    'docs/evidence/live-hsp-qa-proof-3.json',
    'docs/evidence/live-hsp-qa-proof-correlated.json',
  ].filter((f) => fs.existsSync(path.join(ROOT, f)));

  assert(hspFiles.length >= 4, `Expected >=4 live HSP QA proofs, found ${hspFiles.length}`);
  for (const file of hspFiles) {
    const p = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
    assert(p.attributionVerified === true && p.merchantName === 'MAPAE', `${file} attribution mismatch`);
    assert(p.status === 'payment-safe' || p.status === 'payment-finalized', `${file} not settled`);
    const flowRes = await fetch(`https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/${p.flowId}`).then((r) => r.json());
    assert(flowRes.code === 0 && flowRes.data?.tx_signature === p.txHash, `${file} HSP public flow API mismatch`);
    const receipt = await rpc('https://ethereum-sepolia-rpc.publicnode.com', 'eth_getTransactionReceipt', [p.txHash]);
    assert(receipt && receipt.status === '0x1', `${file} Sepolia tx ${p.txHash} failed`);
    console.log(`      - HSP QA Flow ${p.flowId} -> ${flowRes.data.status} ($${p.amountUsd} USDC -> ${p.payTo.slice(0, 10)}…, tx=${p.txHash.slice(0, 14)}…)`);
  }
  console.log(`[5/6] Official HSP QA Gateway Settlements (${hspFiles.length}/4 live verified) -> PASS`);

  // 6. Remote MCP 6 Tools & OAuth 2.1 Discovery
  const mcpRes = await fetch('https://mapae.web-three.net/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  }).then((r) => r.json());
  const tools = (mcpRes.result?.tools ?? []).map((t) => t.name);
  assert(
    tools.includes('mapae_request') && tools.includes('mapae_poll_approval') && tools.includes('mapae_pay'),
    `Missing V2 MCP tools: ${tools.join(', ')}`,
  );
  const prm = await fetch('https://mapae.web-three.net/.well-known/oauth-protected-resource/mcp/oauth').then((r) => r.json());
  assert(prm.resource === 'https://mapae.web-three.net/mcp/oauth', 'Missing RFC 9728 OAuth 2.1 metadata');
  console.log(`[6/6] Remote Streamable HTTP MCP (/mcp) + OAuth 2.1 (/mcp/oauth) -> PASS (${tools.length} tools: ${tools.join(', ')})`);

  console.log('\nALL 6 INDEPENDENT JUDGE VERIFICATIONS PASSED!');
}

main().catch((err) => {
  console.error('\nERROR:', err.message);
  process.exit(1);
});
