/**
 * In-process multi-workspace cluster for Vitest. Uses the EXACT production gateway, coordinator,
 * and per-workspace runtime factory — only the transport (DO stubs → in-memory map) differs.
 */
import type { Hex } from 'viem';
import { createMemoryCoordinator, type MapaeCoordinator } from './coordinator.js';
import { handleGatewayRequest } from './gateway.js';
import { INTERNAL_BOOTSTRAP_OWNER_HEADER, INTERNAL_WS_HEADER } from './http-util.js';
import {
  createWorkspaceRuntime,
  derivePassVaultSecret,
  prepareWorkspaceStates,
  SANDBOX_FALLBACK_KEY,
  type DepositTxVerifier,
  type IssueTxVerifier,
  type LiveHspAdapterFactory,
  type OnchainBalanceReader,
  type WorkspaceRuntime,
} from './index.js';

export interface LocalClusterOptions {
  network?: 'testnet' | 'mainnet';
  registryAddress?: string | null;
  allowPriceMutationHook?: boolean;
  origin?: string;
  /** Settlement mode for every workspace runtime (default SANDBOX) */
  mode?: 'SANDBOX' | 'LIVE';
  /** Owner issue-tx verifier. Defaults to an offline stub returning false (tests never hit a real RPC). */
  issueTxVerifier?: IssueTxVerifier;
  /** Owner USDC deposit-tx verifier. Defaults to an offline stub returning unverified (tests never hit a real RPC). */
  depositTxVerifier?: DepositTxVerifier;
  /** Live RPC vault balance reader (defaults to offline zero balances in tests). */
  onchainBalanceReader?: OnchainBalanceReader;
  /** Live HSP adapter factory (injectable for deterministic on-chain pay / withdrawal tests). */
  liveHspFactory?: LiveHspAdapterFactory;
}

export interface LocalMapaeCluster {
  coordinator: MapaeCoordinator;
  /** Same semantics as `fetch` against the production Worker. Relative paths resolve against `origin`. */
  request: (input: string, init?: RequestInit) => Promise<Response>;
  getRuntime: (workspaceId: string) => WorkspaceRuntime | undefined;
}

export function createLocalMapaeCluster(options?: LocalClusterOptions): LocalMapaeCluster {
  const coordinator = createMemoryCoordinator();
  const runtimes = new Map<string, WorkspaceRuntime>();
  const origin = options?.origin ?? 'https://mapae.test';
  const cfg = {
    network: options?.network ?? 'testnet',
    mode: options?.mode ?? ('SANDBOX' as const),
    hspMcpUrl: 'https://mcp-qa.hashkeymerchant.com/mcp',
    signerPrivateKey: SANDBOX_FALLBACK_KEY as Hex,
    passVaultSecret: derivePassVaultSecret({}),
    registryAddress: options?.registryAddress ?? null,
    mirrorAddress: null,
    enforceOwnerCookie: true,
    allowPriceMutationHook: options?.allowPriceMutationHook ?? true,
    coordinator,
    issueTxVerifier: options?.issueTxVerifier ?? (async () => false),
    depositTxVerifier:
      options?.depositTxVerifier ?? (async () => ({ verified: false, amountUsd: 0, amountMicros: '0', from: '' })),
    onchainBalanceReader: options?.onchainBalanceReader ?? (async () => []),
    liveHspFactory: options?.liveHspFactory,
  };

  const getOrCreate = (workspaceId: string, bootstrapOwnerSecret?: string): WorkspaceRuntime => {
    const existing = runtimes.get(workspaceId);
    if (existing) return existing;
    const prepared = prepareWorkspaceStates(cfg.mode, undefined, undefined, bootstrapOwnerSecret);
    const runtime = createWorkspaceRuntime(cfg, workspaceId, prepared.engineState, prepared.workspaceState);
    runtimes.set(workspaceId, runtime);
    return runtime;
  };

  const forward = async (workspaceId: string, request: Request, bootstrapOwnerSecret?: string) => {
    const runtime = getOrCreate(workspaceId, bootstrapOwnerSecret);
    const headers = new Headers(request.headers);
    headers.set(INTERNAL_WS_HEADER, workspaceId);
    if (bootstrapOwnerSecret) headers.set(INTERNAL_BOOTSTRAP_OWNER_HEADER, bootstrapOwnerSecret);
    return runtime.app.fetch(new Request(request, { headers }));
  };

  return {
    coordinator,
    getRuntime: (workspaceId) => runtimes.get(workspaceId),
    request: async (input, init) => {
      const url = input.startsWith('http') ? input : `${origin}${input}`;
      const res = await handleGatewayRequest(new Request(url, init), { coordinator, forward });
      return res ?? new Response('static asset', { status: 200 });
    },
  };
}
