#!/usr/bin/env node
/**
 * 1-Command Independent On-Chain & Official HSP QA Proof Verifier for Mapae Judges (DC-0 v2).
 * Zero private keys required — read-only live RPC, Blockscout, EIP-191 signature, ERC-20 Transfer log decoding,
 * Sepolia Chainlink CCIP MapaeMirror wiring, and Official HSP QA Public Flow API checks.
 *
 * Usage:
 *   node scripts/verify-proofs.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPublicClient,
  decodeErrorResult,
  defineChain,
  encodePacked,
  http,
  keccak256,
  parseAbi,
  stringToHex,
  verifyMessage,
} from '../apps/worker/node_modules/viem/_esm/index.js';
import { sepolia } from '../apps/worker/node_modules/viem/_esm/chains/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const HSK_RPC = 'https://mainnet.hsk.xyz';
const SEPOLIA_RPC = 'https://ethereum-sepolia-rpc.publicnode.com';
const SEPOLIA_USDC = '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238';
const ERC20_TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const HSK_MAINNET_CCIP_SELECTOR = 7613811247471741961n;
const HSK_MAINNET_REGISTRY = '0x3a8460060904Fe4009C8dFde18D6F1c95Ab1e3D3';
const SEPOLIA_MIRROR = '0xC878F6ea160433129f6733AFD50F6fE3E1f43d3a';

const hskMainnet = defineChain({
  id: 177,
  name: 'HashKey Chain',
  nativeCurrency: { name: 'HSK', symbol: 'HSK', decimals: 18 },
  rpcUrls: { default: { http: [HSK_RPC] } },
});

const REGISTRY_ABI = parseAbi([
  'function deriveMandateId(address owner, bytes32 salt) view returns (bytes32)',
  'function mapaes(bytes32 mandateId) view returns (address owner, address agentSigner, bytes32 parentId, bytes32 rootId, uint8 horseGrade, uint256 budgetCap, uint256 spent, bytes32 scopeHash, uint64 issuedAt, uint64 expiresAt, bool revoked, bool closed)',
  'function consumedOrders(bytes32 rootId, bytes32 hspOrderHash) view returns (bool)',
  'function receiptBatches(bytes32 mandateId, uint256 index) view returns (bytes32 merkleRoot, uint32 receiptCount, uint64 anchoredAt, string hspRef)',
  'function isEffectiveActive(bytes32 mandateId) view returns (bool)',
  'function consume(bytes32 mandateId, address merchant, uint256 amount, bytes32 hspOrderHash, bytes32[] merchantProof)',
  'function revoke(bytes32 mandateId)',
  'error ExceedsMapaeCap(uint256 spent, uint256 attempted, uint256 cap)',
  'error OrderAlreadyConsumed(bytes32 rootId, bytes32 hspOrderHash)',
  'error MerchantNotInScope(address merchant, bytes32 scopeRoot)',
  'error ParentChainInactive(bytes32 inactiveAncestorId)',
  'error Unauthorized(address caller)',
]);

async function assertLiveMainnetRevert(client, registry, account, fnName, args, expectedErrorName) {
  try {
    await client.simulateContract({ address: registry, abi: REGISTRY_ABI, functionName: fnName, args, account });
    throw new Error(`Expected ${fnName} by ${account} to revert ${expectedErrorName}, but succeeded`);
  } catch (err) {
    const walkDecoded = err?.walk?.((e) => e?.data && typeof e.data === 'object' && typeof e.data.errorName === 'string');
    if (walkDecoded?.data?.errorName) {
      assert(
        walkDecoded.data.errorName === expectedErrorName,
        `Live revert mismatch for ${fnName}: got ${walkDecoded.data.errorName}, expected ${expectedErrorName}`,
      );
      return walkDecoded.data.errorName;
    }
    const rawHex = String(err?.details || err?.message || '').match(/0x[0-9a-fA-F]{8,}/)?.[0];
    assert(rawHex, `Live revert for ${fnName} missing revert data: ${err?.message || err}`);
    const decoded = decodeErrorResult({ abi: REGISTRY_ABI, data: rawHex });
    assert(
      decoded.errorName === expectedErrorName,
      `Live revert mismatch for ${fnName}: got ${decoded.errorName}, expected ${expectedErrorName}`,
    );
    return decoded.errorName;
  }
}

const MIRROR_ABI = parseAbi([
  'function allowedSourceChains(uint64) view returns (bool)',
  'function allowedSourceRegistries(uint64) view returns (address)',
]);

async function rpc(url, method, params = []) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = await res.json();
  if (json.error) throw new Error(`${method} error: ${json.error.message}`);
  return json.result;
}

function assert(cond, msg) {
  if (!cond) throw new Error(`VERIFY FAILED: ${msg}`);
}

function decodeSepoliaUsdcTransfers(receipt, payerAddress) {
  const payerTopic = `0x000000000000000000000000${payerAddress.slice(2).toLowerCase()}`;
  const transfers = [];
  let totalDebitedFromPayer = 0n;
  for (const log of receipt.logs ?? []) {
    if ((log.address || '').toLowerCase() !== SEPOLIA_USDC) continue;
    if ((log.topics?.[0] || '').toLowerCase() !== ERC20_TRANSFER_TOPIC) continue;
    const from = `0x${log.topics[1].slice(26)}`.toLowerCase();
    const to = `0x${log.topics[2].slice(26)}`.toLowerCase();
    const value = BigInt(log.data);
    transfers.push({ from, to, value });
    if (log.topics[1].toLowerCase() === payerTopic) {
      totalDebitedFromPayer += value;
    }
  }
  return { transfers, totalDebitedFromPayer };
}

async function main() {
  console.log('=== Mapae Independent Judge Verification Pack (6 Checks — DC-0 v2) ===\n');

  // 1. Live Production Health & MCP Discovery
  const health = await fetch('https://mapae.web-three.net/api/v1/health').then((r) => r.json());
  assert(health.ok === true && health.chainId === 177, 'Worker health not on HSK Mainnet 177');
  assert(
    health.registryAddress?.toLowerCase() === HSK_MAINNET_REGISTRY.toLowerCase(),
    'Worker registryAddress mismatch',
  );
  console.log(`[1/6] Live Production Health (mapae.web-three.net) -> PASS (chainId=${health.chainId}, registry=${health.registryAddress})`);

  // 2. DC-0 v2 Distinct-Signer Single-Order Correlated Proof (HSK Mainnet 177 <-> Official HSP QA Sepolia)
  const corr = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/evidence/correlated-e2e-proof.json'), 'utf8'));
  const hskClient = createPublicClient({ chain: hskMainnet, transport: http(HSK_RPC) });
  const sepClient = createPublicClient({ chain: sepolia, transport: http(SEPOLIA_RPC) });
  const registry = corr.hskMainnet.registryAddress;
  const mandateId = corr.hskMainnet.mandateId;
  const owner = corr.hskMainnet.owner;
  const agentSigner = corr.hskMainnet.agentSigner;

  // 2a. Verify distinct owner vs agentSigner EOAs & real non-zero issuance salt
  assert(owner.toLowerCase() !== agentSigner.toLowerCase(), 'Owner and agentSigner must be distinct EOAs');
  assert(
    typeof corr.hskMainnet.salt === 'string' &&
      /^0x[0-9a-fA-F]{64}$/.test(corr.hskMainnet.salt) &&
      !/^0x0+$/.test(corr.hskMainnet.salt),
    'Issuance salt must be non-zero bytes32',
  );
  const derivedMandateId = await hskClient.readContract({
    address: registry,
    abi: REGISTRY_ABI,
    functionName: 'deriveMandateId',
    args: [owner, corr.hskMainnet.salt],
  });
  assert(
    derivedMandateId.toLowerCase() === mandateId.toLowerCase(),
    `deriveMandateId(owner, salt)=${derivedMandateId} !== mandateId=${mandateId}`,
  );

  // 2b. Verify all HSK Mainnet lifecycle txs succeeded AND were sent by the proper distinct role (owner vs agentSigner)
  const expectedSenders = {
    issue: owner,
    consume: agentSigner,
    anchorReceipts: agentSigner,
    revoke: owner,
  };
  for (const [label, txHash] of Object.entries(corr.hskMainnet.txs)) {
    const receipt = await rpc(HSK_RPC, 'eth_getTransactionReceipt', [txHash]);
    assert(receipt && receipt.status === '0x1', `DC-0 HSK Mainnet ${label} tx ${txHash} failed`);
    if (expectedSenders[label]) {
      assert(
        receipt.from.toLowerCase() === expectedSenders[label].toLowerCase(),
        `DC-0 HSK Mainnet ${label} sender mismatch: got ${receipt.from}, expected ${expectedSenders[label]}`,
      );
    }
  }

  // 2c. Verify live Official HSP QA Public Flow API + DIRECT Sepolia ERC-20 USDC Transfer log decoding
  const corrFlow = await fetch(corr.hspQaSepolia.publicFlowApiUrl).then((r) => r.json());
  assert(
    corrFlow.code === 0 &&
      corrFlow.data?.tx_signature?.toLowerCase() === corr.hspQaSepolia.sepoliaTxHash.toLowerCase() &&
      (corrFlow.data?.status === 'payment-safe' || corrFlow.data?.status === 'payment-finalized'),
    'DC-0 Official HSP QA public flow API mismatch',
  );
  const sepReceipt = await rpc(SEPOLIA_RPC, 'eth_getTransactionReceipt', [corr.hspQaSepolia.sepoliaTxHash]);
  assert(sepReceipt && sepReceipt.status === '0x1', 'DC-0 Sepolia settlement tx failed');
  const sepBlock = await rpc(SEPOLIA_RPC, 'eth_getBlockByNumber', [sepReceipt.blockNumber, false]);
  const sepBlockTimestampMs = Number(BigInt(sepBlock.timestamp)) * 1000;

  const { transfers, totalDebitedFromPayer } = decodeSepoliaUsdcTransfers(sepReceipt, owner);
  assert(totalDebitedFromPayer > 0n, 'No Sepolia ERC-20 USDC Transfer from payer decoded in receipt');
  const merchantTransfer = transfers.find((t) => t.to === corr.hspQaSepolia.payTo.toLowerCase());
  assert(
    merchantTransfer && merchantTransfer.value > 0n,
    `No Sepolia ERC-20 USDC Transfer to scoped merchant ${corr.hspQaSepolia.payTo}`,
  );

  // 2d. Cryptographically verify Owner's EIP-191 Pre-Payment Drift Approval signature AND chronology (< Sepolia block time)
  const drift = corr.driftCheckpoint;
  assert(drift?.eip191Signature && drift?.message, 'Missing EIP-191 drift approval proof');
  const driftSigOk = await verifyMessage({
    address: owner,
    message: drift.message,
    signature: drift.eip191Signature,
  });
  assert(driftSigOk === true, 'Owner EIP-191 pre-payment drift approval signature invalid');
  assert(
    Date.parse(drift.ownerApprovedAt) < sepBlockTimestampMs,
    `Chronology violated: ownerApprovedAt (${drift.ownerApprovedAt}) >= Sepolia block time (${new Date(sepBlockTimestampMs).toISOString()})`,
  );

  // 2e. Read back HSK Mainnet (177) MapaeRegistry state & prove 1:1 match with DIRECTLY DECODED Sepolia ERC-20 logs
  const onchainMapae = await hskClient.readContract({
    address: registry,
    abi: REGISTRY_ABI,
    functionName: 'mapaes',
    args: [mandateId],
  });
  const expectedHspRef = `hsp:sepolia:flow:${corr.hspQaSepolia.flowId}:tx:${corr.hspQaSepolia.sepoliaTxHash}`;
  const expectedOrderHash = keccak256(stringToHex(expectedHspRef));
  const expectedScopeHash = keccak256(encodePacked(['address'], [corr.hspQaSepolia.payTo]));

  assert(onchainMapae[0].toLowerCase() === owner.toLowerCase(), 'HSK on-chain owner mismatch');
  assert(onchainMapae[1].toLowerCase() === agentSigner.toLowerCase(), 'HSK on-chain agentSigner mismatch');
  assert(
    onchainMapae[6] === totalDebitedFromPayer,
    `Direct on-chain cross-chain amount mismatch: HSK spent(${onchainMapae[6]}) !== Sepolia USDC Transfer debit(${totalDebitedFromPayer})`,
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

  // 2f. Verify on-chain block chronology (issueBlock <= sepoliaBlock < consumeBlock) + live-replay post-revoke eth_call reverts
  const [issueRcpt, consumeRcpt] = await Promise.all([
    rpc(HSK_RPC, 'eth_getTransactionReceipt', [corr.hskMainnet.txs.issue]),
    rpc(HSK_RPC, 'eth_getTransactionReceipt', [corr.hskMainnet.txs.consume]),
  ]);
  const [issueBlk, consumeBlk] = await Promise.all([
    rpc(HSK_RPC, 'eth_getBlockByNumber', [issueRcpt.blockNumber, false]),
    rpc(HSK_RPC, 'eth_getBlockByNumber', [consumeRcpt.blockNumber, false]),
  ]);
  const issueBlkMs = Number(BigInt(issueBlk.timestamp)) * 1000;
  const consumeBlkMs = Number(BigInt(consumeBlk.timestamp)) * 1000;
  assert(
    issueBlkMs <= sepBlockTimestampMs && sepBlockTimestampMs < consumeBlkMs,
    `On-chain block chronology invalid: issue=${issueBlkMs}, sepolia=${sepBlockTimestampMs}, consume=${consumeBlkMs}`,
  );

  // Live eth_call re-verification against HSK Mainnet 177 right now (post-revoke state)
  await assertLiveMainnetRevert(
    hskClient,
    registry,
    agentSigner,
    'consume',
    [mandateId, corr.hspQaSepolia.payTo, 1_000n, keccak256(stringToHex(`verify-live-post-revoke:${corr.hspQaSepolia.flowId}`)), []],
    'ParentChainInactive',
  );
  await assertLiveMainnetRevert(
    hskClient,
    registry,
    '0x000000000000000000000000000000000000bEEF',
    'consume',
    [mandateId, corr.hspQaSepolia.payTo, 1_000n, keccak256(stringToHex(`verify-live-stranger:${corr.hspQaSepolia.flowId}`)), []],
    'Unauthorized',
  );
  await assertLiveMainnetRevert(hskClient, registry, agentSigner, 'revoke', [mandateId], 'Unauthorized');

  // Decode & verify the 3 pre-revoke archived custom-error rawData payloads against the MapaeRegistry ABI
  for (const [key, expectedName] of [
    ['merchantNotInScope', 'MerchantNotInScope'],
    ['orderAlreadyConsumed', 'OrderAlreadyConsumed'],
    ['exceedsMapaeCap', 'ExceedsMapaeCap'],
  ]) {
    const raw = corr.hskMainnet.reverts?.[key]?.rawData;
    assert(raw && /^0x[0-9a-fA-F]{8,}$/.test(raw), `Missing archived revert rawData for ${key}`);
    const decoded = decodeErrorResult({ abi: REGISTRY_ABI, data: raw });
    assert(decoded.errorName === expectedName, `Archived revert ${key} decoded ${decoded.errorName} !== ${expectedName}`);
  }

  console.log(
    `[2/6] DC-0 v2 Distinct-Signer Correlated Proof (HSK 177 <-> HSP QA Sepolia) -> PASS\n` +
      `      - mandateId=${mandateId} (verified via deriveMandateId(owner, realSalt))\n` +
      `      - Distinct EOAs: owner=${owner} (issue/revoke) !== agentSigner=${agentSigner} (consume/anchorReceipts)\n` +
      `      - On-chain chronology: issue(${new Date(issueBlkMs).toISOString()}) <= Sepolia(${new Date(sepBlockTimestampMs).toISOString()}) < consume(${new Date(consumeBlkMs).toISOString()})\n` +
      `      - Owner EIP-191 drift sig ecrecover=PASS (self-attested timestamp ${drift.ownerApprovedAt})\n` +
      `      - Direct Sepolia ERC-20 USDC Transfer debit(${totalDebitedFromPayer}) === HSK mapaes().spent(${onchainMapae[6]})\n` +
      `      - Scoped merchant=${corr.hspQaSepolia.payTo} | flowId=${corr.hspQaSepolia.flowId} (${corrFlow.data.status})\n` +
      `      - Mainnet reverts: 3 LIVE replayed via eth_call (ParentChainInactive, Unauthorized x2) + 3 pre-revoke ABI-decoded (MerchantNotInScope, OrderAlreadyConsumed, ExceedsMapaeCap)`,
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
    const receipt = await rpc(HSK_RPC, 'eth_getTransactionReceipt', [tx]);
    assert(receipt && receipt.status === '0x1', `HSK Mainnet ${label} tx ${tx} did not succeed`);
  }
  console.log(`[3/6] HSK Mainnet (177) Verified MapaeRegistry + Additional Lifecycle Txs -> PASS (is_fully_verified=${hskVerify.is_fully_verified})`);

  // 4. Sepolia Chainlink CCIP MapaeMirror Verification + Live HSK Mainnet (177) Source Selector Wiring
  const sepoliaVerify = await fetch(
    `https://eth-sepolia.blockscout.com/api/v2/smart-contracts/${SEPOLIA_MIRROR}`,
  ).then((r) => r.json());
  assert(sepoliaVerify.is_verified === true && sepoliaVerify.name === 'MapaeMirror', 'Sepolia MapaeMirror not verified');
  const [mirrorAllowed, mirrorRegistry] = await Promise.all([
    sepClient.readContract({
      address: SEPOLIA_MIRROR,
      abi: MIRROR_ABI,
      functionName: 'allowedSourceChains',
      args: [HSK_MAINNET_CCIP_SELECTOR],
    }),
    sepClient.readContract({
      address: SEPOLIA_MIRROR,
      abi: MIRROR_ABI,
      functionName: 'allowedSourceRegistries',
      args: [HSK_MAINNET_CCIP_SELECTOR],
    }),
  ]);
  assert(mirrorAllowed === true, 'Sepolia MapaeMirror does not allow HSK Mainnet 177 CCIP selector');
  assert(
    mirrorRegistry.toLowerCase() === HSK_MAINNET_REGISTRY.toLowerCase(),
    `Sepolia MapaeMirror registry mismatch: ${mirrorRegistry}`,
  );
  console.log(
    `[4/6] Ethereum Sepolia Chainlink CCIP MapaeMirror Verified & Wired to HSK Mainnet 177 -> PASS\n` +
      `      - compiler=${sepoliaVerify.compiler_version} | allowedSourceChains(${HSK_MAINNET_CCIP_SELECTOR})=true\n` +
      `      - allowedSourceRegistries=${mirrorRegistry}`,
  );

  // 5. All Official HSP QA Live Sepolia USDC Settlements (5 live settlements across v1 + DC-0 v2!)
  const hspFiles = [
    'docs/evidence/live-hsp-qa-proof.json',
    'docs/evidence/live-hsp-qa-proof-2.json',
    'docs/evidence/live-hsp-qa-proof-3.json',
    'docs/evidence/live-hsp-qa-proof-correlated.json',
    'docs/evidence/live-hsp-qa-proof-correlated-v2.json',
  ].filter((f) => fs.existsSync(path.join(ROOT, f)));

  assert(hspFiles.length >= 5, `Expected >=5 live HSP QA proofs, found ${hspFiles.length}`);
  let attributedCount = 0;
  for (const file of hspFiles) {
    const p = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
    assert(p.merchantName === 'MAPAE', `${file} merchantName mismatch`);
    if (p.attributionVerified === true) attributedCount += 1;
    assert(p.status === 'payment-safe' || p.status === 'payment-finalized', `${file} not settled`);
    const flowRes = await fetch(`https://merchant-qa.hashkeymerchant.com/api/v1/payment/flow/${p.flowId}`).then((r) => r.json());
    assert(flowRes.code === 0 && flowRes.data?.tx_signature === p.txHash, `${file} HSP public flow API mismatch`);
    assert(flowRes.data?.app_key === 'Z3I63VAI', `${file} HSP app_key mismatch: ${flowRes.data?.app_key}`);
    const receipt = await rpc(SEPOLIA_RPC, 'eth_getTransactionReceipt', [p.txHash]);
    assert(receipt && receipt.status === '0x1', `${file} Sepolia tx ${p.txHash} failed`);
    console.log(
      `      - HSP QA Flow ${p.flowId} -> ${flowRes.data.status} ($${p.amountUsd} USDC -> ${p.payTo.slice(0, 10)}…, tx=${p.txHash.slice(0, 14)}…, app_key=${flowRes.data.app_key})`,
    );
  }
  assert(attributedCount >= 4, `Expected >=4 attributionVerified HSP QA proofs, got ${attributedCount}`);
  console.log(`[5/6] Official HSP QA Gateway Settlements (${hspFiles.length}/5 live verified, ${attributedCount} attribution_verified) -> PASS`);

  // 6. Remote MCP 6 Tools & OAuth 2.1 Discovery
  const mcpRes = await fetch('https://mapae.web-three.net/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  }).then((r) => r.json());
  const tools = (mcpRes.result?.tools ?? []).map((t) => t.name);
  assert(
    tools.length === 6 &&
      tools.includes('mapae_request') &&
      tools.includes('mapae_poll_approval') &&
      tools.includes('mapae_pay'),
    `Unexpected V2 MCP tools (${tools.length}): ${tools.join(', ')}`,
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
