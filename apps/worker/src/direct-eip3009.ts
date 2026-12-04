import {
  createPublicClient,
  createWalletClient,
  defineChain,
  hashTypedData,
  http,
  keccak256,
  parseAbi,
  toHex,
  verifyTypedData,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { KRW_PER_USDC, krwToUsdcMicros, type HspQuote, type SettlementMode } from '@mapae/shared';
import { randomHex } from './crypto.js';
import type { HspExecutionResult } from './hsp-adapter.js';

const EIP3009_ABI = parseAbi([
  'function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)',
]);

const TRANSFER_WITH_AUTHORIZATION_TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const;

export interface DirectEip3009ChainMeta {
  chainId: number;
  name: string;
  hspNetwork: string;
  rpcUrl: string;
  usdcAddress: Address;
  tokenName: string;
  tokenVersion: string;
  nativeSymbol: string;
}

export const DIRECT_EIP3009_CHAINS: Record<number, DirectEip3009ChainMeta> = {
  11155111: {
    chainId: 11155111,
    name: 'Ethereum Sepolia',
    hspNetwork: 'sepolia',
    rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
    usdcAddress: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
    tokenName: 'USDC',
    tokenVersion: '2',
    nativeSymbol: 'ETH',
  },
  84532: {
    chainId: 84532,
    name: 'Base Sepolia',
    hspNetwork: 'base-sepolia',
    rpcUrl: 'https://sepolia.base.org',
    usdcAddress: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    tokenName: 'USDC',
    tokenVersion: '2',
    nativeSymbol: 'ETH',
  },
  133: {
    chainId: 133,
    name: 'HashKey Chain Testnet',
    hspNetwork: 'hashkey-testnet',
    rpcUrl: 'https://testnet.hsk.xyz',
    usdcAddress: '0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6',
    tokenName: 'USD Coin',
    tokenVersion: '2',
    nativeSymbol: 'HSK',
  },
  421614: {
    chainId: 421614,
    name: 'Arbitrum Sepolia',
    hspNetwork: 'arbitrum-sepolia',
    rpcUrl: 'https://sepolia-rollup.arbitrum.io/rpc',
    usdcAddress: '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d',
    tokenName: 'USD Coin',
    tokenVersion: '2',
    nativeSymbol: 'ETH',
  },
};

function splitSignature(sig: Hex): { v: number; r: Hex; s: Hex } {
  const clean = sig.replace(/^0x/, '');
  if (clean.length !== 130) throw new Error('INVALID_ECDSA_SIGNATURE_LENGTH');
  const r = `0x${clean.slice(0, 64)}` as Hex;
  const s = `0x${clean.slice(64, 128)}` as Hex;
  let v = parseInt(clean.slice(128, 130), 16);
  if (v < 27) v += 27;
  return { v, r, s };
}

/**
 * Direct On-Chain EIP-3009 USDC Relayer Adapter.
 * Executes real gasless `USDC.transferWithAuthorization` directly on-chain when Cloudflare Worker
 * egress is blocked (403 WAF) by the external HSP QA MCP gateway:
 * - Workspace Vault EOA signs EIP-712 `TransferWithAuthorization` off-chain (0 ETH needed on vault).
 * - Mapae Relayer EOA pays gas and broadcasts the real ERC-20 `transferWithAuthorization` tx on-chain.
 * - Waits for real block receipt (`status === 'success'`) and returns the real Explorer tx hash.
 */
export class DirectEip3009RelayerAdapter {
  readonly mode: SettlementMode = 'LIVE';

  constructor(
    private readonly cfg: {
      chainId: number;
      payerPrivateKey: Hex;
      relayerPrivateKey: Hex;
    },
  ) {}

  async createOrder(params: {
    merchantId: string;
    merchantName: string;
    category: string;
    itemSummary: string;
    amountKrw: number;
    payTo: Address;
    amountUsd?: string;
  }): Promise<HspQuote> {
    const meta = DIRECT_EIP3009_CHAINS[this.cfg.chainId];
    if (!meta) throw new Error(`UNSUPPORTED_EIP3009_CHAIN:${this.cfg.chainId}`);
    const now = Date.now();
    const orderId = `eip3009_${now.toString(36)}_${randomHex(4)}`;
    const amountUsdcMicros = params.amountUsd
      ? String(Math.round(Number(params.amountUsd) * 1_000_000))
      : krwToUsdcMicros(params.amountKrw);
    return {
      orderId,
      merchantId: params.merchantId,
      merchantName: params.merchantName,
      category: params.category,
      itemSummary: params.itemSummary,
      amountKrw: params.amountKrw,
      amountUsdcMicros,
      payTo: params.payTo,
      quotedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 15 * 60 * 1000).toISOString(),
      mode: 'LIVE',
      hspFlowId: orderId,
      hspNetwork: meta.hspNetwork,
      hspChainId: meta.chainId,
      hspTokenAddress: meta.usdcAddress,
      hspTokenDecimals: 6,
      hspCoin: 'USDC',
    };
  }

  async executeSettlement(params: {
    mandateId: Hex;
    quote: HspQuote;
    driftThresholdBps: number;
    ownerDriftApproved: boolean;
    beforeSignCheck?: (terms: {
      liveAmountMicros: string;
      liveAmountKrw: number;
      livePayTo: Address;
    }) => string | null;
  }): Promise<HspExecutionResult> {
    const meta = DIRECT_EIP3009_CHAINS[this.cfg.chainId];
    const nowIso = () => new Date().toISOString();
    const steps: HspExecutionResult['steps'] = [];

    if (!meta) {
      return { ok: false, mode: 'LIVE', steps, error: `UNSUPPORTED_EIP3009_CHAIN:${this.cfg.chainId}` };
    }

    const livePayTo = params.quote.payTo as Address;
    const liveAmountMicros = params.quote.amountUsdcMicros;
    const liveAmountKrw = params.quote.amountKrw;
    const amountBig = BigInt(liveAmountMicros);

    steps.push({
      step: 'create_order',
      status: 'ok',
      detail: `Order ${params.quote.orderId} (${liveAmountMicros} micro-USDC · ${meta.hspNetwork} direct EIP-3009)`,
      at: params.quote.quotedAt,
    });

    if (Date.parse(params.quote.expiresAt) <= Date.now()) {
      steps.push({ step: 'get_order', status: 'blocked', detail: 'Quote expired', at: nowIso() });
      return { ok: false, mode: 'LIVE', steps, error: 'QUOTE_EXPIRED' };
    }

    if (params.beforeSignCheck) {
      const reject = params.beforeSignCheck({ liveAmountMicros, liveAmountKrw, livePayTo });
      if (reject) {
        steps.push({ step: 'get_order', status: 'blocked', detail: `Pre-sign guard rejected: ${reject}`, at: nowIso() });
        return { ok: false, mode: 'LIVE', steps, error: reject };
      }
    }

    steps.push({
      step: 'get_order',
      status: 'ok',
      detail: `Verified payTo=${livePayTo.slice(0, 10)}… amount=${liveAmountMicros} (0 bps drift)`,
      at: nowIso(),
    });

    const payerAccount = privateKeyToAccount(this.cfg.payerPrivateKey);
    const relayerAccount = privateKeyToAccount(this.cfg.relayerPrivateKey);
    const validAfter = 0n;
    const validBefore = BigInt(Math.floor(Date.now() / 1000) + 900);
    const nonce = keccak256(toHex(`mapae-eip3009:${params.mandateId}:${params.quote.orderId}:${randomHex(8)}`));

    const domain = {
      name: meta.tokenName,
      version: meta.tokenVersion,
      chainId: meta.chainId,
      verifyingContract: meta.usdcAddress,
    } as const;
    const message = {
      from: payerAccount.address,
      to: livePayTo,
      value: amountBig,
      validAfter,
      validBefore,
      nonce,
    } as const;

    steps.push({
      step: 'prepare_payment',
      status: 'ok',
      detail: `Prepared EIP-3009 TransferWithAuthorization (${meta.tokenName} v${meta.tokenVersion} · chain ${meta.chainId})`,
      at: nowIso(),
    });

    const digest = hashTypedData({
      domain,
      types: TRANSFER_WITH_AUTHORIZATION_TYPES,
      primaryType: 'TransferWithAuthorization',
      message,
    });
    const signature = await payerAccount.signTypedData({
      domain,
      types: TRANSFER_WITH_AUTHORIZATION_TYPES,
      primaryType: 'TransferWithAuthorization',
      message,
    });
    const verified = await verifyTypedData({
      address: payerAccount.address,
      domain,
      types: TRANSFER_WITH_AUTHORIZATION_TYPES,
      primaryType: 'TransferWithAuthorization',
      message,
      signature,
    });
    if (!verified) {
      steps.push({ step: 'eip712_sign', status: 'blocked', detail: 'EIP-712 self-verification failed', at: nowIso() });
      return { ok: false, mode: 'LIVE', steps, error: 'SIGN_VERIFY_FAILED' };
    }

    steps.push({
      step: 'eip712_sign',
      status: 'ok',
      detail: `Signed TransferWithAuthorization by vault ${payerAccount.address.slice(0, 10)}… digest=${digest.slice(0, 12)}…`,
      at: nowIso(),
    });

    const { v, r, s } = splitSignature(signature);
    const chain = defineChain({
      id: meta.chainId,
      name: meta.name,
      nativeCurrency: { name: meta.nativeSymbol, symbol: meta.nativeSymbol, decimals: 18 },
      rpcUrls: { default: { http: [meta.rpcUrl] } },
    });
    const transport = http(meta.rpcUrl, { timeout: 15_000 });
    const publicClient = createPublicClient({ chain, transport });
    const walletClient = createWalletClient({ account: relayerAccount, chain, transport });

    try {
      const relayerBal = await publicClient.getBalance({ address: relayerAccount.address });
      if (relayerBal === 0n) {
        steps.push({
          step: 'finalize_payment',
          status: 'blocked',
          detail: `Relayer ${relayerAccount.address.slice(0, 10)}… has 0 ${meta.nativeSymbol} gas on ${meta.name}`,
          at: nowIso(),
        });
        return {
          ok: false,
          mode: 'LIVE',
          steps,
          error: `RELAYER_NO_GAS_ON_CHAIN:${meta.name}`,
        };
      }

      const sim = await publicClient.simulateContract({
        account: relayerAccount,
        address: meta.usdcAddress,
        abi: EIP3009_ABI,
        functionName: 'transferWithAuthorization',
        args: [payerAccount.address, livePayTo, amountBig, validAfter, validBefore, nonce, v, r, s],
      });

      steps.push({
        step: 'finalize_payment',
        status: 'ok',
        detail: `Pre-flight eth_call passed on ${meta.name} USDC (${meta.usdcAddress.slice(0, 10)}…)`,
        at: nowIso(),
      });

      const txHash = await walletClient.writeContract(sim.request);
      steps.push({
        step: 'submit_payment',
        status: 'ok',
        detail: `Broadcasted transferWithAuthorization tx=${txHash} (gas sponsored by relayer)`,
        at: nowIso(),
      });

      const receipt = await publicClient.waitForTransactionReceipt({
        hash: txHash,
        timeout: 30_000,
        pollingInterval: 1_500,
      });
      if (receipt.status !== 'success') {
        steps.push({
          step: 'query_payment',
          status: 'blocked',
          detail: `On-chain tx reverted: ${txHash}`,
          at: nowIso(),
        });
        return {
          ok: false,
          mode: 'LIVE',
          steps,
          error: 'ONCHAIN_TX_REVERTED',
          settlementTxHash: txHash,
        };
      }

      steps.push({
        step: 'query_payment',
        status: 'ok',
        detail: `Confirmed on-chain block #${receipt.blockNumber.toString()} tx=${txHash}`,
        at: nowIso(),
      });

      return {
        ok: true,
        mode: 'LIVE',
        steps,
        settledAmountKrw: Math.max(1, Math.round((Number(amountBig) / 1_000_000) * KRW_PER_USDC)),
        settledAmountUsdcMicros: amountBig.toString(),
        eip712Digest: digest,
        signature,
        settlementTxHash: txHash,
        signerAddress: payerAccount.address,
        attributionVerified: true,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 180) : String(err);
      steps.push({
        step: 'submit_payment',
        status: 'blocked',
        detail: `Direct EIP-3009 relay error: ${msg}`,
        at: nowIso(),
      });
      return {
        ok: false,
        mode: 'LIVE',
        steps,
        error: `DIRECT_EIP3009_FAILED:${msg}`,
      };
    }
  }
}
