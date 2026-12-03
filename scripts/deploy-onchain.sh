#!/usr/bin/env bash
set -euo pipefail

# Hardened 1-Command Real Network On-Chain Deploy & Verify Script for Mapae
# Usage:
#   ./scripts/deploy-onchain.sh testnet                  # HSK Testnet (133) + Ethereum Sepolia (11155111)
#   ./scripts/deploy-onchain.sh mainnet                  # HSK Mainnet (177) + Base Mainnet (8453)
#   ./scripts/deploy-onchain.sh testnet --registry-only  # Deploy MapaeRegistry on HSK only (explicitly skip Mirror)

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TARGET="${1:-testnet}"
SKIP_MIRROR=0
if [[ "${2:-}" == "--registry-only" ]]; then
  SKIP_MIRROR=1
fi
export PATH="$HOME/.foundry/bin:$PATH"

if [[ "$TARGET" != "testnet" && "$TARGET" != "mainnet" ]]; then
  echo "ERROR: Target must be 'testnet' or 'mainnet' (got '$TARGET')"
  exit 1
fi

if [[ -f "$ROOT_DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
  set +a
fi

if [[ -z "${DEPLOYER_PRIVATE_KEY:-}" || "$DEPLOYER_PRIVATE_KEY" == "0x0000000000000000000000000000000000000000000000000000000000000000" ]]; then
  echo "ERROR: Set a real funded DEPLOYER_PRIVATE_KEY in $ROOT_DIR/.env before running."
  exit 1
fi

DEPLOYER_ADDR="$(cast wallet address --private-key "$DEPLOYER_PRIVATE_KEY")"

if [[ "$TARGET" == "mainnet" ]]; then
  HSK_RPC="${HSK_MAINNET_RPC:-https://mainnet.hsk.xyz}"
  HSK_CHAIN_ID=177
  HSK_ROUTER="0xf2Fd62c083F3BF324e99ce157D1a42d7EbA77f1d"
  HSK_EXPLORER="https://hsk.blockscout.com"
  HSK_VERIFIER_URL="https://hsk.blockscout.com/api/"
  MIRROR_RPC="${BASE_MAINNET_RPC:-https://mainnet.base.org}"
  MIRROR_CHAIN_ID=8453
  MIRROR_ROUTER="0x881e3A65B4d4a04dD529061dd0071cf975F58bCD"
  MIRROR_EXPLORER="https://basescan.org"
else
  HSK_RPC="${HSK_TESTNET_RPC:-https://testnet.hsk.xyz}"
  HSK_CHAIN_ID=133
  HSK_ROUTER="0x1360c71dd2458B6d4A5Ad5946d9011BafA0435d7"
  HSK_EXPLORER="https://testnet-explorer.hskchain.net"
  HSK_VERIFIER_URL="https://testnet-explorer.hskchain.net/api/"
  MIRROR_RPC="${SEPOLIA_RPC:-https://ethereum-sepolia-rpc.publicnode.com}"
  MIRROR_CHAIN_ID=11155111
  MIRROR_ROUTER="0x0BF3dE8c5D3e8A2B34D2BEeB17ABfCeBaf363A59"
  MIRROR_EXPLORER="https://sepolia.etherscan.io"
fi

echo "=== Mapae On-Chain Deploy ($TARGET) ==="
echo "Deployer: $DEPLOYER_ADDR"

# Fail-closed RPC chainId & CCIP Router bytecode verification BEFORE broadcast
ACTUAL_HSK_CHAIN="$(cast chain-id --rpc-url "$HSK_RPC")"
if [[ "$ACTUAL_HSK_CHAIN" != "$HSK_CHAIN_ID" ]]; then
  echo "ERROR: HSK RPC chainId mismatch (expected $HSK_CHAIN_ID, got $ACTUAL_HSK_CHAIN)"
  exit 1
fi
ROUTER_CODE="$(cast code "$HSK_ROUTER" --rpc-url "$HSK_RPC")"
if [[ "$ROUTER_CODE" == "0x" || -z "$ROUTER_CODE" ]]; then
  echo "ERROR: No CCIP router bytecode at $HSK_ROUTER on chain $HSK_CHAIN_ID"
  exit 1
fi

HSK_BAL="$(cast balance "$DEPLOYER_ADDR" --rpc-url "$HSK_RPC" --ether)"
echo "HSK Balance: $HSK_BAL HSK (chain $HSK_CHAIN_ID verified, CCIP router code verified)"

if [[ "$HSK_BAL" == "0.000000000000000000" ]]; then
  echo "ERROR: Deployer has 0 HSK on chain $HSK_CHAIN_ID. Fund $DEPLOYER_ADDR first."
  exit 1
fi

HSK_FORGE_GAS_ARGS=()
HSK_CAST_GAS_ARGS=()
if [[ "$TARGET" == "mainnet" ]]; then
  LIVE_GAS_PRICE="$(cast gas-price --rpc-url "$HSK_RPC")"
  MAINNET_GAS_PRICE="$(node -e "const g = BigInt(process.argv[1]); console.log(((g * 105n) / 100n + 1000000000n).toString())" "$LIVE_GAS_PRICE")"
  MAINNET_GAS_GWEI="$(node -e "const g = BigInt(process.argv[1]); console.log((Number(g) / 1e9).toFixed(5))" "$MAINNET_GAS_PRICE")"
  echo "HSK Mainnet Gas: live=${LIVE_GAS_PRICE} wei -> lean legacy=${MAINNET_GAS_PRICE} wei (${MAINNET_GAS_GWEI} gwei; 105% + 1 gwei priority)"
  HSK_FORGE_GAS_ARGS=(--legacy --with-gas-price "$MAINNET_GAS_PRICE")
  HSK_CAST_GAS_ARGS=(--legacy --gas-price "$MAINNET_GAS_PRICE")
fi

DEPLOY_MIRROR=0
if [[ "$SKIP_MIRROR" -eq 0 ]]; then
  ACTUAL_MIRROR_CHAIN="$(cast chain-id --rpc-url "$MIRROR_RPC")"
  if [[ "$ACTUAL_MIRROR_CHAIN" != "$MIRROR_CHAIN_ID" ]]; then
    echo "ERROR: Mirror RPC chainId mismatch (expected $MIRROR_CHAIN_ID, got $ACTUAL_MIRROR_CHAIN). Pass --registry-only to skip mirror."
    exit 1
  fi
  MIRROR_ROUTER_CODE="$(cast code "$MIRROR_ROUTER" --rpc-url "$MIRROR_RPC")"
  if [[ "$MIRROR_ROUTER_CODE" == "0x" || -z "$MIRROR_ROUTER_CODE" ]]; then
    echo "ERROR: No CCIP router bytecode at $MIRROR_ROUTER on mirror chain $MIRROR_CHAIN_ID"
    exit 1
  fi
  MIRROR_BAL="$(cast balance "$DEPLOYER_ADDR" --rpc-url "$MIRROR_RPC" --ether)"
  if [[ "$MIRROR_BAL" == "0.000000000000000000" || "$MIRROR_BAL" == "0" ]]; then
    echo "ERROR: Deployer has 0 ETH on mirror chain $MIRROR_CHAIN_ID. Fund $DEPLOYER_ADDR or pass --registry-only."
    exit 1
  fi
  echo "Mirror Balance: $MIRROR_BAL ETH (chain $MIRROR_CHAIN_ID verified, CCIP router code verified)"
  DEPLOY_MIRROR=1
else
  echo "Mirror pre-flight skipped (--registry-only mode)"
fi

cd "$ROOT_DIR/contracts"
rm -f "$ROOT_DIR/contracts/broadcast/DeployHSK.s.sol/${HSK_CHAIN_ID}/run-latest.json"

echo "[1/3] Deploying & verifying MapaeRegistry on HSK Chain ($HSK_CHAIN_ID)..."
if ! forge script script/DeployHSK.s.sol:DeployHSK \
  --rpc-url "$HSK_RPC" \
  ${HSK_FORGE_GAS_ARGS[@]+"${HSK_FORGE_GAS_ARGS[@]}"} \
  --broadcast \
  --verify \
  --verifier blockscout \
  --verifier-url "$HSK_VERIFIER_URL"; then
  echo "  NOTE: Blockscout inline verification returned non-zero; checking deployment broadcast..."
  if [[ ! -f "$ROOT_DIR/contracts/broadcast/DeployHSK.s.sol/${HSK_CHAIN_ID}/run-latest.json" ]]; then
    forge script script/DeployHSK.s.sol:DeployHSK --rpc-url "$HSK_RPC" ${HSK_FORGE_GAS_ARGS[@]+"${HSK_FORGE_GAS_ARGS[@]}"} --broadcast
  fi
fi

HSK_BROADCAST="$ROOT_DIR/contracts/broadcast/DeployHSK.s.sol/${HSK_CHAIN_ID}/run-latest.json"
REGISTRY_ADDR="$(node -e "const j=require('$HSK_BROADCAST'); console.log(j.transactions.find(t=>t.contractName==='MapaeRegistry').contractAddress)")"
echo "  MapaeRegistry: $REGISTRY_ADDR"
echo "  Explorer:      ${HSK_EXPLORER}/address/${REGISTRY_ADDR}"

echo "[2/3] Sending live issue + consume verification txs on HSK Chain ($HSK_CHAIN_ID)..."
SALT="$(cast keccak "mapae-live-smoke-$(date +%s)")"
EXPIRY="$(( $(date +%s) + 86400 ))"
ZERO="0x0000000000000000000000000000000000000000000000000000000000000000"
MANDATE_ID="$(cast call "$REGISTRY_ADDR" "deriveMandateId(address,bytes32)(bytes32)" "$DEPLOYER_ADDR" "$SALT" --rpc-url "$HSK_RPC")"
ISSUE_TX="$(cast send "$REGISTRY_ADDR" "issue(bytes32,address,uint8,uint256,bytes32,uint64)" \
  "$SALT" "$DEPLOYER_ADDR" 2 108000000 "$ZERO" "$EXPIRY" \
  ${HSK_CAST_GAS_ARGS[@]+"${HSK_CAST_GAS_ARGS[@]}"} \
  --private-key "$DEPLOYER_PRIVATE_KEY" --rpc-url "$HSK_RPC" --json | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); if(d.status!=='0x1'&&d.status!==1) process.exit(1); console.log(d.transactionHash)")"
ORD_HASH="$(cast keccak "live-smoke-order-$(date +%s)")"
CONSUME_TX="$(cast send "$REGISTRY_ADDR" "consume(bytes32,address,uint256,bytes32,bytes32[])" \
  "$MANDATE_ID" "$DEPLOYER_ADDR" 100000 "$ORD_HASH" "[]" \
  ${HSK_CAST_GAS_ARGS[@]+"${HSK_CAST_GAS_ARGS[@]}"} \
  --private-key "$DEPLOYER_PRIVATE_KEY" --rpc-url "$HSK_RPC" --json | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); if(d.status!=='0x1'&&d.status!==1) process.exit(1); console.log(d.transactionHash)")"
echo "  Live issue tx:   ${HSK_EXPLORER}/tx/${ISSUE_TX}"
echo "  Live consume tx: ${HSK_EXPLORER}/tx/${CONSUME_TX}"

MIRROR_ADDR=""
if [[ "$DEPLOY_MIRROR" -eq 1 ]]; then
  echo "[3/3] Deploying MapaeMirror on chain $MIRROR_CHAIN_ID (balance: $MIRROR_BAL ETH)..."
  rm -f "$ROOT_DIR/contracts/broadcast/DeployMirror.s.sol/${MIRROR_CHAIN_ID}/run-latest.json"
  MAPAE_REGISTRY_ADDRESS="$REGISTRY_ADDR" forge script script/DeployMirror.s.sol:DeployMirror \
    --rpc-url "$MIRROR_RPC" \
    --gas-estimate-multiplier 800 \
    --broadcast
  MIRROR_BROADCAST="$ROOT_DIR/contracts/broadcast/DeployMirror.s.sol/${MIRROR_CHAIN_ID}/run-latest.json"
  MIRROR_ADDR="$(node -e "const j=require('$MIRROR_BROADCAST'); console.log(j.transactions.find(t=>t.contractName==='MapaeMirror').contractAddress)")"
  echo "  MapaeMirror:   $MIRROR_ADDR"
  echo "  Explorer:      ${MIRROR_EXPLORER}/address/${MIRROR_ADDR}"
else
  echo "[3/3] Skipped MapaeMirror deploy (--registry-only)."
fi

echo ""
echo "=== Wire Verified Addresses into Cloudflare Worker ==="
echo "cd $ROOT_DIR/apps/worker && pnpm exec wrangler deploy --var MAPAE_NETWORK:$TARGET --var MAPAE_REGISTRY_ADDRESS:$REGISTRY_ADDR ${MIRROR_ADDR:+--var MAPAE_MIRROR_ADDRESS:$MIRROR_ADDR}"
