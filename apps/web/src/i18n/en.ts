export interface LocaleDict {
  brand: {
    name: string;
    tagline: string;
    homeAria: string;
    title: string;
  };
  nav: {
    overview: string;
    activity: string;
    mandates: string;
    wallets: string;
    connections: string;
    openApp: string;
    backHome: string;
    backToLanding: string;
    workflow: string;
    mcpPlugins: string;
    menu: string;
    darkTheme: string;
    lightTheme: string;
    toggleTheme: string;
    dateRange: string;
  };
  landing: {
    heroEyebrow: string;
    heroLine1: string;
    heroLine2: string;
    heroSub: string;
    ctaPrimary: string;
    ctaSecondary: string;
    activeSurfaces: string;
    surfaces: {
      mcp: { name: string; metric: string; status: string };
      mandate: { name: string; metric: string; status: string };
      hsp: { name: string; metric: string; status: string };
      ccip: { name: string; metric: string; status: string };
    };
    acts: ReadonlyArray<{
      idx: number;
      num: string;
      protocol: string;
      title: string;
      sub: string;
    }>;
    missionCeiling: string;
    keysInVm: string;
    zeroKeys: string;
    pillCap: string;
    pillMandate: string;
    pillSettling: string;
    pillSpent: string;
    pillRemaining: string;
    pillRevoked: string;
    pillActive: string;
    act1: {
      gateTitle: string;
      awaitingApproval: string;
      privateKeysShared: string;
      spendingCeiling: string;
      driftGuardrail: string;
      driftMax: string;
      cta: string;
    };
    act2: {
      sheetTitle: string;
      issuedActive: string;
      cumulativeCap: string;
      validityWindow: string;
      merkleScope: string;
      fundingWallet: string;
      authorityContract: string;
      isolationTitle: string;
      assistantReceives: string;
      signerHolds: string;
      oneApprovalBadge: string;
    };
    act3: {
      railTitle: string;
      verifiedSuffix: string;
      http402Title: string;
      autoSettled: string;
      meteredCallsSuffix: string;
      settled: string;
      settling: string;
      hskAnchored: string;
      stageOf: (step: number) => string;
      steps: ReadonlyArray<{ name: string; detail: string }>;
    };
    act4: {
      capTitle: string;
      usedSuffix: string;
      settledPrefix: string;
      remainingPrefix: string;
      blockedCap: string;
      revertedNote: (left: string) => string;
      inspectLedger: string;
      chartLabel: string;
    };
    act5: {
      title: string;
      restoreActive: string;
      revokeViaCcip: string;
      revoked: string;
      active: string;
      leftSuffix: string;
      mirrored: string;
      standby: string;
      readyBanner: string;
    };
    capabilities: ReadonlyArray<{
      title: string;
      metric: string;
      action: string;
      target: 'connections' | 'wallets' | 'mandates';
    }>;
  };
  kpi: {
    settledSpend: string;
    paymentCalls: string;
    activeMandates: string;
    autoSettled: string;
    blockedHeld: string;
    priorPeriod: string;
    recordedAttempts: (n: string) => string;
    recordedAuto: (n: string) => string;
    recordedBlockedHeld: (n: string) => string;
  };
  overview: {
    noSpendData: string;
    agentAllowance: string;
    sevenDayWindow: string;
    over: string;
    remaining: string;
    protocolStack: string;
    active: string;
    standby: string;
    agents: string;
    categories: string;
    spendByAgent: string;
    spendByCategory: string;
    recordedSpend: string;
    capUtilization: string;
  };
  charts: {
    thisPeriod: string;
    periodBefore: string;
    soFar: string;
    before: string;
    ofTarget: (target: string) => string;
    wasPrev: (prev: string) => string;
    previousPeriod: string;
    emptyBreakdown: string;
  };
  activity: {
    outcomes: { All: string; Settled: string; Held: string; Blocked: string };
    allRails: string;
    time: string;
    agent: string;
    merchantItem: string;
    rail: string;
    amount: string;
    status: string;
    action: string;
    noMatching: string;
    closeDetails: string;
    orderId: string;
    quote: string;
    policyDecision: string;
    traceTitle: string;
    stepComplete: string;
    stepStopped: string;
    stepPending: string;
    steps: {
      create_order: string;
      get_order: string;
      prepare_payment: string;
      eip712_sign: string;
      finalize_payment: string;
      submit_payment: string;
      query_payment: string;
    };
    toastDriftApproved: string;
  };
  mandates: {
    pendingQueue: string;
    activeHistorical: string;
    mission: string;
    allowance: string;
    ccipPropagation: string;
    status: string;
    action: string;
    allowedMerchants: string;
    capUsd: string;
    delegated: string;
    noHistory: string;
    wallet: string;
    expires: string;
    categories: string;
    parentMandate: string;
    assistant: string;
    noAssistants: string;
    noConnectedWallets: string;
    cancel: string;
    createMandate: string;
    close: string;
    hskAnchored: string;
    hskRevoked: string;
    hskPending: string;
    ccipMirrored: string;
    ccipInTransit: string;
    ccipStandby: string;
    allowanceBreakdown: (settled: string, reserved: string, remaining: string) => string;
    toastApproved: string;
    toastCreated: string;
    toastRevoked: string;
  };
  wallets: {
    availableBalance: string;
    reservedByMandates: string;
    activeRails: string;
    connectedChains: string;
    connectedWallets: string;
    wallet: string;
    chainAsset: string;
    balanceReserve: string;
    supportedRails: string;
    action: string;
    reservedSuffix: string;
    noWallets: string;
    settlementMatrix: string;
    rail: string;
    protocolLayer: string;
    volume: string;
    calls: string;
    p50Latency: string;
    success: string;
    trend: string;
    status: string;
    noRails: string;
    amountUsd: string;
    activeStatus: string;
    standbyStatus: string;
    toastFunded: string;
    toastConnected: string;
  };
  connections: {
    connected: string;
    calls24h: string;
    activeTokens: string;
    surfaces: string;
    assistantsPlugins: string;
    assistant: string;
    surface: string;
    statusToken: string;
    scopes: string;
    actionsCol: string;
    configure: string;
    noAssistants: string;
    tabs: {
      snippet: string;
      skill: string;
      tools: string;
      openapi: string;
    };
    statusConnected: string;
    statusReady: string;
    copyFailed: string;
    toastRequestCreated: string;
  };
  actions: {
    approve: string;
    revoke: string;
    connect: string;
    connected: string;
    topUp: string;
    newMandate: string;
    runTest: string;
    exportCsv: string;
    approveDrift: string;
    copy: string;
    copied: string;
    viewMandate: string;
    clearFilters: string;
    actionFailed: string;
  };
  v2: V2Dict;
}

/** V2: 1-time scoped spending authority pass, CIBA approval, pairing, live proof (non-custodial wording). */
const enV2 = {
  common: {
    copy: 'Copy',
    copied: 'Copied',
    openConsole: 'Open console',
    loading: 'Loading…',
    retry: 'Try again',
    networkError: 'Could not reach Mapae. Check your connection and try again.',
    hskMainnet: 'HSK Mainnet (177)',
    viewOnBlockscout: 'View on Blockscout',
    ownerAnchor: 'Owner HSK Mainnet Anchor',
    ownerAnchorHint: 'Owner-submitted HSK Mainnet (177) anchor',
    walletNeverStays: 'Main wallet never stays connected',
    walletReleased: 'Wallet released',
    noWallet: 'No browser wallet detected. The 1-tap pass works without one; install an EIP-6963 wallet only if you want an on-chain anchor.',
    zeroKeys: 'Assistant never receives wallet keys',
    nonCustodial: 'Non-custodial cap & reservation',
    themeToggle: 'Toggle theme',
  },
  approve: {
    eyebrow: 'Spending authority request',
    title: 'Issue a 1-time scoped pass',
    subtitle: (assistant: string) => `${assistant} is asking for a task-scoped spending authority pass.`,
    mission: 'Mission',
    passAddress: 'Isolated pass address',
    categories: 'Allowed categories',
    ttl: 'Pass lifetime',
    ttlValue: (hours: number) => `${hours} ${hours === 1 ? 'hour' : 'hours'}`,
    expiresIn: 'Request expires in',
    expiredNow: 'Expired',
    capLabel: 'Spending cap (USD)',
    capHint: 'The cap is a reservation of authority, not a deposit. No funds move into the pass.',
    capInvalid: 'Enter a cap between $0.01 and $100,000.',
    issueCta: '1-Tap Issue Scoped Pass',
    issuing: 'Issuing pass…',
    anchorCta: '1-Time Wallet Anchor on HSK Mainnet (177)',
    anchorHint: 'Optional. Your wallet signs MapaeRegistry.issue() once and is released immediately.',
    anchoring: 'Waiting for wallet signature…',
    anchorFailed: 'Wallet anchor was not completed. You can still issue the pass with 1 tap.',
    reject: 'Reject',
    rejecting: 'Rejecting…',
    activeTitle: 'Pass active',
    activeBody: 'Your AI assistant is receiving its scoped token automatically via mapae_poll_approval.',
    tokenPreview: 'Proxy token (masked)',
    openMandates: 'Open mandates',
    rejectedTitle: 'Request rejected',
    rejectedBody: 'No authority was issued. The assistant will see a rejected status.',
    notFoundTitle: 'Request not found',
    notFoundBody: 'This approval link is unknown. Ask your assistant to create a new request.',
    expiredTitle: 'Request expired',
    expiredBody: 'Approval links are short-lived. Ask your assistant to call mapae_request again.',
    decidedTitle: 'Already decided',
    decidedBody: 'This request was already approved or rejected on another device.',
    failed: 'Could not complete the decision. Nothing was issued.',
  },
  drift: {
    eyebrow: 'Price drift checkpoint',
    title: 'Approve the updated price?',
    body: 'The merchant price moved above the pass drift threshold, so payment is held until you decide.',
    merchant: 'Merchant',
    order: 'Order',
    quoted: 'Quoted',
    live: 'Live price',
    change: 'Change',
    approveCta: '1-Tap Approve & Settle',
    approving: 'Settling…',
    reject: 'Reject',
    settledTitle: 'Drift approved & settled',
    settledBody: 'The held order settled within the pass cap. Your assistant sees the result via mapae_poll_approval.',
    rejectedTitle: 'Drift rejected',
    rejectedBody: 'Nothing was charged. The reservation for this order was released.',
    unpairedTitle: 'Pair this device to approve',
    unpairedBody: 'Drift settlement spends the owner pass, so only a paired owner device can approve it. Nothing was charged. Pair once below, then approve again.',
    pairCodeLabel: '1-time pairing code',
    pairCodeHint: 'Generate it in Assistants & MCP > Cross-Device Sync on your paired device.',
    pairAndRetry: 'Pair & approve',
    siweAndRetry: 'Sign in once with wallet (SIWE) & approve',
    pairFailed: 'Pairing code is invalid, expired or already used.',
    siweFailed: 'Wallet sign-in was not completed.',
    paired: 'Device paired. Approving…',
    notFoundTitle: 'Drift request not found',
    notFoundBody: 'This drift link is unknown or was already cleaned up.',
    expiredTitle: 'Drift request expired',
    expiredBody: 'The held order expired without charge. Ask your assistant to quote again.',
    decidedTitle: 'Already decided',
    decidedBody: 'This drift checkpoint was already approved or rejected.',
    failed: 'Could not complete the decision. Nothing was charged.',
  },
  pair: {
    claiming: 'Pairing this device…',
    successTitle: 'Device paired',
    successBody: 'This browser now shares the same Mapae workspace. No account or password was created.',
    redirecting: 'Opening your console…',
    failedTitle: 'Pairing link expired or already used',
    failedBody: 'Pairing codes are single-use and expire after 10 minutes. Generate a new one in Assistants & MCP on your other device.',
    notFoundTitle: 'Unknown pairing code',
    workspace: 'Workspace',
  },
  sandbox: {
    label: 'Sandbox Interactive Console',
    ready: 'HSK Mainnet 177 Registry Ready',
    inspect: 'Inspect Live Verified Proof',
    workspace: 'Workspace',
  },
  proof: {
    title: 'Live Verified Proof · DC-0 v2',
    subtitle: 'One order correlated end to end across HSK Mainnet (177) and the Official HSP QA Sepolia payment-safe flow.',
    registry: 'Registry',
    mandate: 'Correlated mandateId',
    scope: 'Scoped merchant',
    cap: 'Cap',
    drift: 'Drift checkpoint',
    driftHeld: 'held & owner-approved',
    hsp: 'Official HSP QA · Sepolia payment-safe',
    flowId: 'flowId',
    sepoliaTx: 'Sepolia settlement tx',
    settled: 'Exact settled amount',
    digest: 'EIP-712 digest',
    hskTxs: 'HSK Mainnet (177) transactions',
    block: 'Block',
    reverts: 'Live on-chain revert proofs',
    verify: 'Re-verify locally',
    close: 'Close',
    owner: 'Owner (issues & revokes)',
    agentSigner: 'Agent signer (consumes)',
    distinct: 'Distinct EOAs',
    salt: 'Issuance salt',
    driftApproval: 'Pre-payment drift approval',
    driftSigned: (approvedAt: string, includedAt: string) => `EIP-191 signed by owner at ${approvedAt}, before Sepolia inclusion at ${includedAt}`,
    attribution: 'Attribution',
    attributionNote: (verified: number, total: number) => `This flow reports attribution_verified: false on QA query_payment. The app key is live on the Public Flow API, and ${verified}/${total} prior HSP QA flows report attribution_verified: true.`,
    mirror: 'Sepolia MapaeMirror wiring',
    mirrorBody: 'Mirror wired to the HSK Mainnet 177 registry (CCIP selector)',
    architecture: 'Cross-chain architecture',
    sealedRemaining: 'Remaining authority sealed',
  },
  hub: {
    title: '24/7 Cloud AI Hub',
    subtitle: 'Connect any assistant in one paste. Spending stays behind out-of-band owner approval.',
    remoteTitle: 'Instant Remote MCP Endpoint',
    remoteBody: 'No-Auth + CIBA out-of-band approval. Works immediately in Claude, ChatGPT, Grok, Claude Code and Codex.',
    oauthTitle: 'OAuth 2.1 + PKCE Endpoint',
    oauthBody: 'RFC 9728 / 8414 / 7591 dynamic client registration with automatic workspace binding.',
    tools: 'MCP tools',
  },
  sync: {
    title: 'Cross-Device Sync',
    subtitle: 'Desktop and mobile share one workspace. No account, no password.',
    pairCta: 'Generate Mobile Pair QR',
    pairHint: 'Scan with your phone camera, or open the link on another browser.',
    pairExpiry: 'Single-use · expires in 10 minutes',
    pairFailed: 'Could not create a pairing code. Try again.',
    qrAlt: 'Pairing QR code',
    pairUrl: 'Pairing link',
    siweCta: '1-Time Wallet SIWE Sync',
    siweHint: 'Signs one EIP-4361 message (no gas, no transaction), then the wallet is released.',
    siweSigning: 'Waiting for wallet signature…',
    siweDone: (address: string) => `Workspace synced to ${address}. Wallet released.`,
    siweFailed: 'Wallet sign-in was not completed.',
  },
  passes: {
    title: '1-Time Scoped Spending Authority Passes',
    note: 'Main wallet stays disconnected. Passes hold scoped spending authority only — never custodial deposits.',
    pass: 'Pass address',
    assistant: 'Assistant',
    spentCap: 'Spent / cap',
    remaining: 'Remaining authority',
    status: 'Status',
    statusActive: 'Active authority',
    statusSealed: 'Authority sealed · reservation released',
    statusRevoked: 'Revoked · authority sealed',
    statusPending: 'Awaiting owner approval',
    statusExpired: 'Expired · authority sealed',
    empty: 'No scoped passes yet. Ask an assistant to call mapae_request.',
    noAddress: 'Assigned on approval',
  },
  honest: {
    sandboxOffchain: 'Sandbox simulation (off-chain)',
    verifiedOn177: 'Verified on HSK Mainnet 177',
    txUnverified: 'Tx recorded (unverified)',
    ccipSimulated: 'Simulated (Sandbox)',
    revokedSimulated: 'Revoked · CCIP simulated',
    sampleData: 'Sample sandbox data',
    poolsTitle: 'Sandbox Policy Pools (Simulated Limits)',
    poolsSubtitle: 'Mapae is non-custodial: it never holds your funds. These pools are simulated sandbox policy limits used to exercise caps and reservations.',
    adjustLimit: 'Adjust Sandbox Limit',
    limitAdjusted: 'Sandbox limit adjusted',
  },
  ownerAuth: {
    modeSandbox: 'Sandbox Mode',
    modeLive: 'Live Mode',
    requesterVerified: 'OAuth-verified assistant',
    requesterUnverified: 'Unverified requester (self-declared name)',
    title: 'Sign in as the owner to approve',
    body: 'This browser is not signed in to a Mapae owner workspace. Approving issues spending authority, so sign in first. Nothing has been issued yet.',
    pairLabel: '1-time pairing code',
    pairHint: 'Generate it in Assistants & MCP > Cross-Device Sync on your signed-in device.',
    pairCta: 'Pair this device',
    siweCta: '1-Time Wallet SIWE Sign-In',
    sandboxCta: 'Start Sandbox Owner Session',
    sandboxHint: 'Sandbox testing only: creates a fresh sandbox owner workspace for this browser. Never used in Live mode.',
    signedIn: 'Signed in. You can approve now.',
    pairFailed: 'Pairing code is invalid, expired or already used.',
    siweFailed: 'Wallet sign-in was not completed.',
    sandboxFailed: 'Could not start a sandbox owner session.',
    checking: 'Checking owner session…',
    approveLocked: 'Sign in above to enable approval.',
    notPending: 'This request is no longer pending. No wallet transaction was sent.',
  },
  scope: {
    title: 'Merchant scope',
    hint: 'Only selected merchants can be paid. The on-chain anchor commits their Merkle root, so the scope is never unrestricted.',
    none: 'No merchant selected: the anchor would be unrestricted. Select at least one merchant.',
    rootLabel: 'Scope Merkle root',
  },
  pairSwitch: {
    title: 'This browser is already signed in',
    body: (workspaceId: string) => `This browser is already signed in to workspace ${workspaceId}. Pairing will switch it to the workspace that created this code.`,
    confirm: 'Confirm & Switch Workspace',
    keep: 'Keep Current Workspace',
  },
  mandate: {
    passAddress: 'Pass address',
    ownerWallet: 'Owner wallet (signed once)',
    requestId: 'Approval request',
    sealed: (amount: string) => `Authority sealed: ${amount} unused cap released`,
  },
};

export type V2Dict = typeof enV2;

export const en: LocaleDict = {
  brand: {
    name: 'Mapae',
    tagline: 'Programmable mandates for autonomous spend',
    homeAria: 'Mapae home',
    title: 'Mapae — Scoped Spending Passes for AI Assistants',
  },
  nav: {
    overview: 'Overview',
    activity: 'Activity',
    mandates: 'Mandates',
    wallets: 'Wallets & Rails',
    connections: 'Assistants & MCP',
    openApp: 'Open Console',
    backHome: 'Product',
    backToLanding: 'Back to Landing',
    workflow: 'Workflow',
    mcpPlugins: 'MCP & Plugins',
    menu: 'Menu',
    darkTheme: 'Dark theme',
    lightTheme: 'Light theme',
    toggleTheme: 'Toggle theme',
    dateRange: 'Date range',
  },
  landing: {
    heroEyebrow: 'HashKey Chain · HSP · Chainlink CCIP',
    heroLine1: 'Give agents a mandate',
    heroLine2: 'not your wallet',
    heroSub:
      'Task-scoped spend authority for commercial AI assistants — approve once, settle through HSP, enforce cumulative caps on HashKey Chain, and revoke across chains via Chainlink CCIP',
    ctaPrimary: 'Open Console',
    ctaSecondary: 'Scroll Interactive Flow',
    activeSurfaces: 'Active Protocol Surfaces',
    surfaces: {
      mcp: { name: 'MCP & Plugin', metric: '6 tools · 4 surfaces', status: 'Connected' },
      mandate: { name: 'Payment Mandate', metric: 'On-chain cumulative cap', status: 'Enforced' },
      hsp: { name: 'HSP API & Gateway', metric: '7-step EIP-712 + EIP-3009', status: 'Active' },
      ccip: { name: 'Chainlink CCIP', metric: 'HSK 133 → Sepolia · Base', status: 'Mirrored' },
    },
    acts: [
      {
        idx: 0,
        num: '1',
        protocol: 'MCP · Plugin',
        title: 'Agents ask',
        sub: 'A single MCP tool call declares mission, ceiling, and merchant scope',
      },
      {
        idx: 1,
        num: '2',
        protocol: 'Payment Mandate',
        title: 'Mandates decide',
        sub: 'Owner approves once and a scoped proxy token returns while keys remain isolated',
      },
      {
        idx: 2,
        num: '3',
        protocol: 'HSP API · Gateway',
        title: 'HSP settles',
        sub: 'Seven verifiable stages from order re-fetch to EIP-712 signing and finality',
      },
      {
        idx: 3,
        num: '4',
        protocol: 'MapaeRegistry · HSK',
        title: 'Limits hold',
        sub: 'On-chain cumulative caps revert overspend before a signature is ever produced',
      },
      {
        idx: 4,
        num: '5',
        protocol: 'Chainlink CCIP',
        title: 'Revoke anywhere',
        sub: 'One kill-switch on HashKey Chain mirrors instantly to Sepolia and Base',
      },
    ],
    missionCeiling: 'Mission ceiling',
    keysInVm: 'Keys in assistant VM',
    zeroKeys: '0 keys',
    pillCap: 'Cap',
    pillMandate: 'Mandate',
    pillSettling: 'Settling',
    pillSpent: 'Spent',
    pillRemaining: 'Remaining',
    pillRevoked: 'Revoked',
    pillActive: 'Active',
    act1: {
      gateTitle: 'Mapae Gate · Credential Proxy',
      awaitingApproval: 'Awaiting approval',
      privateKeysShared: 'Private keys shared',
      spendingCeiling: 'Spending ceiling',
      driftGuardrail: 'Drift guardrail',
      driftMax: '5.0% max',
      cta: 'Inspect Owner Approval',
    },
    act2: {
      sheetTitle: 'Owner Approval Sheet',
      issuedActive: 'Issued · Active',
      cumulativeCap: 'Cumulative cap',
      validityWindow: 'Validity window',
      merkleScope: 'Merkle merchant scope',
      fundingWallet: 'Funding wallet',
      authorityContract: 'Authority contract',
      isolationTitle: 'Credential Proxy Isolation',
      assistantReceives: 'Assistant VM receives',
      signerHolds: 'Isolated Signer DO holds',
      oneApprovalBadge: 'One approval · Zero popups inside cap',
    },
    act3: {
      railTitle: 'HSP 7-Step Settlement Rail',
      verifiedSuffix: 'verified',
      http402Title: 'HTTP 402 Data Lookups',
      autoSettled: 'Auto-settled',
      meteredCallsSuffix: 'metered API calls',
      settled: 'Settled',
      settling: 'Settling',
      hskAnchored: 'HSK Anchored',
      stageOf: (step) => `Stage ${step} of 7`,
      steps: [
        { name: 'create_order', detail: 'Merchant locks quote' },
        { name: 'get_order', detail: 'Gateway re-fetches payTo & amount' },
        { name: 'prepare_payment', detail: 'AP2 mandate payload built' },
        { name: 'eip712_sign', detail: 'Isolated Signer DO signs' },
        { name: 'finalize_payment', detail: 'Mandate bound on HSP' },
        { name: 'submit_payment', detail: 'EIP-3009 transfer submitted' },
        { name: 'query_payment', detail: 'payment-finalized · HSK consume() recorded' },
      ],
    },
    act4: {
      capTitle: 'Cumulative On-Chain Cap',
      usedSuffix: 'used',
      settledPrefix: 'Settled',
      remainingPrefix: 'Remaining',
      blockedCap: 'Blocked · Cap',
      revertedNote: (left) => `Reverted before EIP-712 signature · ${left} left`,
      inspectLedger: 'Inspect in Activity Ledger',
      chartLabel: 'Settled spend (7d)',
    },
    act5: {
      title: 'Cross-Chain Kill-Switch · Chainlink CCIP',
      restoreActive: 'Restore Active State',
      revokeViaCcip: 'Revoke via CCIP',
      revoked: 'Revoked',
      active: 'Active',
      leftSuffix: 'left',
      mirrored: 'Mirrored',
      standby: 'Standby',
      readyBanner: 'Ready to operate mandates, wallets, and assistants in one console',
    },
    capabilities: [
      {
        title: 'Commercial Assistant Native',
        metric: 'Remote MCP · SKILL.md · REST · npx',
        action: 'Configure Assistants',
        target: 'connections',
      },
      {
        title: 'Multi-Wallet & Multi-Rail',
        metric: 'Safe 2/3 · EOA · HSP · EIP-3009 · HTTP 402',
        action: 'Manage Wallets',
        target: 'wallets',
      },
      {
        title: 'On-Chain Caps & CCIP Revoke',
        metric: 'MapaeRegistry (HSK) → MapaeMirror',
        action: 'Inspect Mandates',
        target: 'mandates',
      },
    ],
  },
  kpi: {
    settledSpend: 'Settled spend',
    paymentCalls: 'Payment calls',
    activeMandates: 'Active mandates',
    autoSettled: 'Auto-settled',
    blockedHeld: 'Blocked & held',
    priorPeriod: 'Prior period',
    recordedAttempts: (n) => `${n} recorded payment attempts`,
    recordedAuto: (n) => `${n} recorded auto-settlements`,
    recordedBlockedHeld: (n) => `${n} blocked and held payments`,
  },
  overview: {
    noSpendData: 'No spend data',
    agentAllowance: 'Agent Allowance',
    sevenDayWindow: '7-day window',
    over: 'over',
    remaining: 'remaining',
    protocolStack: 'Protocol Stack Summary',
    active: 'Active',
    standby: 'Standby',
    agents: 'Agents',
    categories: 'Categories',
    spendByAgent: 'Spend by Agent',
    spendByCategory: 'Spend by Category',
    recordedSpend: 'Recorded spend',
    capUtilization: 'Cap Utilization',
  },
  charts: {
    thisPeriod: 'This period',
    periodBefore: 'Period before',
    soFar: 'so far',
    before: 'Before',
    ofTarget: (target) => `of ${target}`,
    wasPrev: (prev) => `was ${prev}`,
    previousPeriod: 'Previous period',
    emptyBreakdown: 'Rows appear here after the first payment',
  },
  activity: {
    outcomes: { All: 'All', Settled: 'Settled', Held: 'Held', Blocked: 'Blocked' },
    allRails: 'All rails',
    time: 'Time',
    agent: 'Agent',
    merchantItem: 'Merchant & Item',
    rail: 'Rail',
    amount: 'Amount',
    status: 'Status',
    action: 'Action',
    noMatching: 'No matching payments',
    closeDetails: 'Close payment details',
    orderId: 'Order ID',
    quote: 'Quote',
    policyDecision: 'Policy decision',
    traceTitle: 'HSP 7-Step Settlement Trace',
    stepComplete: 'Complete',
    stepStopped: 'Stopped',
    stepPending: 'Pending',
    steps: {
      create_order: 'Create order',
      get_order: 'Get order',
      prepare_payment: 'Prepare payment',
      eip712_sign: 'EIP-712 sign',
      finalize_payment: 'Finalize payment',
      submit_payment: 'Submit payment',
      query_payment: 'Query payment',
    },
    toastDriftApproved: 'Drift Approved',
  },
  mandates: {
    pendingQueue: 'Pending Approval Queue',
    activeHistorical: 'Active & Historical Mandates',
    mission: 'Mission',
    allowance: 'Allowance',
    ccipPropagation: 'CCIP Propagation',
    status: 'Status',
    action: 'Action',
    allowedMerchants: 'Allowed merchants',
    capUsd: 'Cap USD',
    delegated: 'Delegated',
    noHistory: 'No mandate history',
    wallet: 'Wallet',
    expires: 'Expires',
    categories: 'Categories',
    parentMandate: 'Parent mandate',
    assistant: 'Assistant',
    noAssistants: 'No assistants',
    noConnectedWallets: 'No connected wallets',
    cancel: 'Cancel',
    createMandate: 'Create mandate',
    close: 'Close',
    hskAnchored: 'Anchored',
    hskRevoked: 'Revoked',
    hskPending: 'Pending',
    ccipMirrored: 'Mirrored',
    ccipInTransit: 'In transit',
    ccipStandby: 'Standby',
    allowanceBreakdown: (settled, reserved, remaining) =>
      `Settled ${settled} · Reserved ${reserved} · Remaining ${remaining}`,
    toastApproved: 'Approved',
    toastCreated: 'Mandate created',
    toastRevoked: 'Revoked',
  },
  wallets: {
    availableBalance: 'Available balance',
    reservedByMandates: 'Reserved by mandates',
    activeRails: 'Active rails',
    connectedChains: 'Connected chains',
    connectedWallets: 'Connected Wallets',
    wallet: 'Wallet',
    chainAsset: 'Chain & Asset',
    balanceReserve: 'Balance & Reserve',
    supportedRails: 'Supported Rails',
    action: 'Action',
    reservedSuffix: 'Reserved',
    noWallets: 'No wallets',
    settlementMatrix: 'Settlement Matrix',
    rail: 'Rail',
    protocolLayer: 'Protocol Layer',
    volume: 'Volume',
    calls: 'Calls',
    p50Latency: 'p50 Latency',
    success: 'Success',
    trend: 'Trend',
    status: 'Status',
    noRails: 'No settlement rails',
    amountUsd: 'Amount USD',
    activeStatus: 'Active',
    standbyStatus: 'Standby',
    toastFunded: 'Wallet Funded',
    toastConnected: 'Wallet Connected',
  },
  connections: {
    connected: 'Connected',
    calls24h: 'Calls (24h)',
    activeTokens: 'Active tokens',
    surfaces: 'Surfaces',
    assistantsPlugins: 'Assistants & Plugins',
    assistant: 'Assistant',
    surface: 'Surface',
    statusToken: 'Status & Token',
    scopes: 'Scopes',
    actionsCol: 'Actions',
    configure: 'Configure',
    noAssistants: 'No assistants',
    tabs: {
      snippet: 'Config Snippet',
      skill: 'SKILL.md Rules',
      tools: 'MCP 6 Tools',
      openapi: 'OpenAPI',
    },
    statusConnected: 'Connected',
    statusReady: 'Ready',
    copyFailed: 'Copy failed',
    toastRequestCreated: 'Request Created',
  },
  actions: {
    approve: 'Approve',
    revoke: 'Revoke',
    connect: 'Connect',
    connected: 'Connected',
    topUp: 'Top up',
    newMandate: 'New mandate',
    runTest: 'Run request',
    exportCsv: 'Export CSV',
    approveDrift: 'Approve drift',
    copy: 'Copy',
    copied: 'Copied',
    viewMandate: 'View mandate',
    clearFilters: 'Clear filters',
    actionFailed: 'Action failed',
  },
  v2: enV2,
};

export function formatUsd(value: number, digits = 2): string {
  return value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatCompactUsd(value: number): string {
  if (value >= 1000) return `$${(value / 1000).toFixed(1)}k`;
  return `$${Math.round(value)}`;
}

export function formatShare(pct: number): string {
  if (pct === 0) return '0%';
  if (pct < 0.1) return '<0.1%';
  if (pct < 1) return `${pct.toFixed(1)}%`;
  return `${Math.round(pct)}%`;
}
