#!/usr/bin/env bash
set -euo pipefail

# Hardened Live Anvil EVM transaction verification script for MapaeRegistry + MapaeMirror + CCIP revocation.
# - Picks a guaranteed free ephemeral port (never collides with existing local nodes)
# - Fails fast on deploy errors (never swallows forge script failures)
# - Verifies exact custom error selectors (ExceedsMapaeCap=0xfd0c2856, MandateRevokedOnHSK=0x6328e94f, SourceSenderNotAllowed=0x133c2330)
# - Reads back on-chain receipt batch count & mirror revocation state before marking PASS.

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

export PATH="$HOME/.foundry/bin:$PATH"

PORT="$(node -e 'const net=require("net"); const s=net.createServer(); s.listen(0,"127.0.0.1",()=>{console.log(s.address().port); s.close();});')"
RPC="http://127.0.0.1:${PORT}"

# Deterministic Anvil accounts
OWNER_PK="0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
OWNER_ADDR="0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"
SIGNER_PK="0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"
SIGNER_ADDR="0x70997970C51812dc3A010C7d01b50e0d17dc79C8"
SUBAGENT_PK="0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a"
SUBAGENT_ADDR="0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"
MERCHANT_REVIEW="0x90F79bf6EB2c4f870365E785982E1f101E93b906"
MERCHANT_HOMECRAFT="0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65"
HSK_SELECTOR="4356164186791070119"
SEPOLIA_SELECTOR="16015286601757825753"

ANVIL_LOG="$(mktemp)"
anvil --port "$PORT" --chain-id 133 --silent >"$ANVIL_LOG" 2>&1 &
ANVIL_PID=$!
trap 'kill "$ANVIL_PID" 2>/dev/null || true; rm -f "$ANVIL_LOG"' EXIT

READY=0
for _ in $(seq 1 40); do
  if [[ "$(cast chain-id --rpc-url "$RPC" 2>/dev/null || true)" == "133" ]]; then
    READY=1
    break
  fi
  sleep 0.15
done
if [[ "$READY" -ne 1 ]]; then
  echo "ERROR: Ephemeral Anvil failed to boot on port $PORT"
  cat "$ANVIL_LOG"
  exit 1
fi

# Clean prior broadcast run-latest so we never read stale artifacts
rm -f "$ROOT_DIR/broadcast/VerifyLiveAnvil.s.sol/133/run-latest.json"

echo "[1/7] Deploying LocalAnvilCCIPRouter + MapaeRegistry + MapaeMirror on fresh Anvil (port $PORT)..."
DEPLOYER_PRIVATE_KEY="$OWNER_PK" forge script script/VerifyLiveAnvil.s.sol:DeployLocalAnvilStack \
  --rpc-url "$RPC" \
  --broadcast >/dev/null

BROADCAST_JSON="$ROOT_DIR/broadcast/VerifyLiveAnvil.s.sol/133/run-latest.json"
if [[ ! -f "$BROADCAST_JSON" ]]; then
  echo "ERROR: Fresh broadcast JSON missing"
  exit 1
fi

ROUTER_ADDR="$(node -e "const j=require('$BROADCAST_JSON'); console.log(j.transactions.find(t=>t.contractName==='LocalAnvilCCIPRouter').contractAddress)")"
REGISTRY_ADDR="$(node -e "const j=require('$BROADCAST_JSON'); console.log(j.transactions.find(t=>t.contractName==='MapaeRegistry').contractAddress)")"
MIRROR_ADDR="$(node -e "const j=require('$BROADCAST_JSON'); console.log(j.transactions.find(t=>t.contractName==='MapaeMirror').contractAddress)")"

echo "  LocalAnvilCCIPRouter: $ROUTER_ADDR"
echo "  MapaeRegistry:        $REGISTRY_ADDR"
echo "  MapaeMirror:          $MIRROR_ADDR"

EXPIRY="$(( $(date +%s) + 86400 ))"
SALT_ROOT="$(cast keccak "mapae-humidifier-root-v1")"
SALT_CHILD="$(cast keccak "mapae-review-child-v1")"
ZERO_BYTES32="0x0000000000000000000000000000000000000000000000000000000000000000"

send_ok() {
  local json
  json="$("$@")"
  node -e '
    const d = JSON.parse(process.argv[1]);
    if (d.status !== "0x1" && d.status !== 1) {
      console.error("TX_FAILED:", d);
      process.exit(1);
    }
    console.log(d.transactionHash);
  ' "$json"
}

echo "[2/7] Issuing root Mapae (\$108.00 = 108000000 micro-USDC)..."
MANDATE_ID="$(cast call "$REGISTRY_ADDR" "deriveMandateId(address,bytes32)(bytes32)" "$OWNER_ADDR" "$SALT_ROOT" --rpc-url "$RPC")"
TX_ISSUE="$(send_ok cast send "$REGISTRY_ADDR" "issue(bytes32,address,uint8,uint256,bytes32,uint64)" \
  "$SALT_ROOT" "$SIGNER_ADDR" 2 108000000 "$ZERO_BYTES32" "$EXPIRY" \
  --private-key "$OWNER_PK" --rpc-url "$RPC" --json)"
echo "  mandateId: $MANDATE_ID"
echo "  txHash:    $TX_ISSUE"

echo "[3/7] Delegating child Mapae (\$12.00 = 12000000 micro-USDC)..."
CHILD_ID="$(cast call "$REGISTRY_ADDR" "deriveChildMandateId(bytes32,bytes32)(bytes32)" "$MANDATE_ID" "$SALT_CHILD" --rpc-url "$RPC")"
TX_DELEGATE="$(send_ok cast send "$REGISTRY_ADDR" "delegate(bytes32,bytes32,address,uint256,uint64)" \
  "$MANDATE_ID" "$SALT_CHILD" "$SUBAGENT_ADDR" 12000000 "$EXPIRY" \
  --private-key "$SIGNER_PK" --rpc-url "$RPC" --json)"
echo "  childId:   $CHILD_ID"
echo "  txHash:    $TX_DELEGATE"

echo "[4/7] Consuming metered API (\$0.09 via child) + HomeCraft humidifier (\$100.08 via root)..."
ORD_402="$(cast keccak "ord_402_batch3")"
ORD_HUM="$(cast keccak "ord_hsp_94a1f")"
ORD_FILTER="$(cast keccak "ord_hsp_94a2c")"

TX_CONSUME_CHILD="$(send_ok cast send "$REGISTRY_ADDR" "consume(bytes32,address,uint256,bytes32,bytes32[])" \
  "$CHILD_ID" "$MERCHANT_REVIEW" 90000 "$ORD_402" "[]" \
  --private-key "$SUBAGENT_PK" --rpc-url "$RPC" --json)"

TX_CONSUME_ROOT="$(send_ok cast send "$REGISTRY_ADDR" "consume(bytes32,address,uint256,bytes32,bytes32[])" \
  "$MANDATE_ID" "$MERCHANT_HOMECRAFT" 100080000 "$ORD_HUM" "[]" \
  --private-key "$SIGNER_PK" --rpc-url "$RPC" --json)"

SPENT_RAW="$(cast call "$REGISTRY_ADDR" "mapaes(bytes32)(address,address,bytes32,bytes32,uint8,uint256,uint256,bytes32,uint64,uint64,bool,bool)" "$MANDATE_ID" --rpc-url "$RPC" | sed -n '7p' | awk '{print $1}')"
if [[ "$SPENT_RAW" != "100170000" ]]; then
  echo "ERROR: Expected cumulative spent 100170000, got $SPENT_RAW"
  exit 1
fi
echo "  cumulative root spent: $SPENT_RAW micro-USDC (\$100.17) OK"

echo "[5/7] Proving exact ExceedsMapaeCap(0xfd0c2856) custom error revert on \$23.04 extra filter..."
CAP_SELECTOR="$(cast sig 'ExceedsMapaeCap(uint256,uint256,uint256)')"
set +e
CAP_ERR="$(cast call "$REGISTRY_ADDR" "consume(bytes32,address,uint256,bytes32,bytes32[])" \
  "$MANDATE_ID" "$MERCHANT_HOMECRAFT" 23040000 "$ORD_FILTER" "[]" \
  --from "$SIGNER_ADDR" --rpc-url "$RPC" 2>&1)"
CAP_STATUS=$?
set -e
if [[ "$CAP_STATUS" -eq 0 ]] || ! echo "$CAP_ERR" | grep -qi "$CAP_SELECTOR"; then
  echo "ERROR: Expected ExceedsMapaeCap ($CAP_SELECTOR), got: $CAP_ERR"
  exit 1
fi
echo "  Over-cap custom error $CAP_SELECTOR verified OK"

echo "[6/7] Anchoring receipt Merkle root and reading back on-chain batch count..."
MERKLE_ROOT="$(cast keccak "mapae-receipts-batch-1")"
TX_ANCHOR="$(send_ok cast send "$REGISTRY_ADDR" "anchorReceipts(bytes32,bytes32,uint32,string)" \
  "$MANDATE_ID" "$MERKLE_ROOT" 4 "ord_hsp_94a1f" \
  --private-key "$SIGNER_PK" --rpc-url "$RPC" --json)"
BATCH_COUNT="$(cast call "$REGISTRY_ADDR" "getReceiptBatchCount(bytes32)(uint256)" "$MANDATE_ID" --rpc-url "$RPC" | awk '{print $1}')"
if [[ "$BATCH_COUNT" != "1" ]]; then
  echo "ERROR: Expected receipt batch count 1, got $BATCH_COUNT"
  exit 1
fi
echo "  anchor tx: $TX_ANCHOR (batchCount=$BATCH_COUNT OK)"

echo "[7/7] Executing revokeAndPropagate -> LocalAnvilCCIPRouter -> MapaeMirror.ccipReceive..."
TX_REVOKE="$(send_ok cast send "$REGISTRY_ADDR" "revokeAndPropagate(bytes32,uint64,address)" \
  "$MANDATE_ID" "$SEPOLIA_SELECTOR" "$MIRROR_ADDR" \
  --value 0.001ether \
  --private-key "$OWNER_PK" --rpc-url "$RPC" --json)"

MIRROR_REVOKED="$(cast call "$MIRROR_ADDR" "isRevoked(uint64,address,bytes32)(bool)" "$HSK_SELECTOR" "$REGISTRY_ADDR" "$MANDATE_ID" --rpc-url "$RPC")"
if [[ "$MIRROR_REVOKED" != "true" ]]; then
  echo "ERROR: Expected MapaeMirror.isRevoked == true, got $MIRROR_REVOKED"
  exit 1
fi

REV_SELECTOR="$(cast sig 'MandateRevokedOnHSK(bytes32,uint64)')"
set +e
MIRROR_ERR="$(cast call "$MIRROR_ADDR" "assertChainActive(uint64,address,bytes32[])" \
  "$HSK_SELECTOR" "$REGISTRY_ADDR" "[$CHILD_ID,$MANDATE_ID]" --rpc-url "$RPC" 2>&1)"
MIRROR_STATUS=$?
set -e
if [[ "$MIRROR_STATUS" -eq 0 ]] || ! echo "$MIRROR_ERR" | grep -qi "$REV_SELECTOR"; then
  echo "ERROR: Expected MandateRevokedOnHSK ($REV_SELECTOR), got: $MIRROR_ERR"
  exit 1
fi

SPOOF_SELECTOR="$(cast sig 'SourceSenderNotAllowed(address)')"
set +e
SPOOF_ERR="$(cast call "$MIRROR_ADDR" "assertChainActive(uint64,address,bytes32[])" \
  "$HSK_SELECTOR" "$OWNER_ADDR" "[$CHILD_ID,$MANDATE_ID]" --rpc-url "$RPC" 2>&1)"
SPOOF_STATUS=$?
set -e
if [[ "$SPOOF_STATUS" -eq 0 ]] || ! echo "$SPOOF_ERR" | grep -qi "$SPOOF_SELECTOR"; then
  echo "ERROR: Expected SourceSenderNotAllowed ($SPOOF_SELECTOR), got: $SPOOF_ERR"
  exit 1
fi

echo "  revokeAndPropagate tx:     $TX_REVOKE"
echo "  MapaeMirror.isRevoked:     true"
echo "  Child blocked on Mirror:   $REV_SELECTOR OK"
echo "  Spoofed registry rejected: $SPOOF_SELECTOR OK"

cat > "$ROOT_DIR/anvil-verification-report.json" <<EOF
{
  "verifiedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "environment": "local-anvil-chainId-133-ephemeral-port-$PORT",
  "contracts": {
    "LocalAnvilCCIPRouter": "$ROUTER_ADDR",
    "MapaeRegistry": "$REGISTRY_ADDR",
    "MapaeMirror": "$MIRROR_ADDR"
  },
  "mandates": {
    "rootMandateId": "$MANDATE_ID",
    "childMandateId": "$CHILD_ID",
    "cumulativeSpentMicroUsdc": "$SPENT_RAW",
    "receiptBatchCount": "$BATCH_COUNT"
  },
  "transactions": {
    "issue": "$TX_ISSUE",
    "delegate": "$TX_DELEGATE",
    "consumeChild": "$TX_CONSUME_CHILD",
    "consumeRoot": "$TX_CONSUME_ROOT",
    "anchorReceipts": "$TX_ANCHOR",
    "revokeAndPropagate": "$TX_REVOKE"
  },
  "verifiedSelectors": {
    "ExceedsMapaeCap": "$CAP_SELECTOR",
    "MandateRevokedOnHSK": "$REV_SELECTOR",
    "SourceSenderNotAllowed": "$SPOOF_SELECTOR"
  },
  "assertions": {
    "cumulativeCapEnforced": true,
    "overCapRevertedWithExactSelector": true,
    "receiptMerkleAnchoredAndReadBack": true,
    "ccipRevocationMirrored": true,
    "descendantBlockedOnMirrorWithExactSelector": true,
    "spoofedRegistryRejectedOnMirror": true
  }
}
EOF

echo "PASS: Hardened live Anvil on-chain transaction verification succeeded -> contracts/anvil-verification-report.json"
