export interface ChainConfig {
  name: string;
  chainId: number;
  rpcUrl: string;
  explorerUrl: string;
  ccipRouter: string;
  ccipChainSelector: string;
  feeTokens: readonly string[];
  nativeSymbol: string;
}

/**
 * Verified against Chainlink official CCIP v1.2.0 chains.json & lanes.json (2026-12-01)
 */
export const CHAINS = {
  hskTestnet: {
    name: 'HashKey Chain Testnet',
    chainId: 133,
    rpcUrl: 'https://testnet.hsk.xyz',
    explorerUrl: 'https://testnet-explorer.hskchain.net',
    ccipRouter: '0x1360c71dd2458B6d4A5Ad5946d9011BafA0435d7',
    ccipChainSelector: '4356164186791070119',
    feeTokens: ['LINK', 'WHSK'],
    nativeSymbol: 'HSK',
  },
  hskMainnet: {
    name: 'HashKey Chain Mainnet',
    chainId: 177,
    rpcUrl: 'https://mainnet.hsk.xyz',
    explorerUrl: 'https://hsk.blockscout.com',
    ccipRouter: '0xf2Fd62c083F3BF324e99ce157D1a42d7EbA77f1d',
    ccipChainSelector: '7613811247471741961',
    feeTokens: ['LINK', 'WHSK'],
    nativeSymbol: 'HSK',
  },
  ethSepolia: {
    name: 'Ethereum Sepolia',
    chainId: 11155111,
    rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
    explorerUrl: 'https://sepolia.etherscan.io',
    ccipRouter: '0x0BF3dE8c5D3e8A2B34D2BEeB17ABfCeBaf363A59',
    ccipChainSelector: '16015286601757825753',
    feeTokens: ['LINK', 'WETH'],
    nativeSymbol: 'ETH',
  },
  baseMainnet: {
    name: 'Base Mainnet',
    chainId: 8453,
    rpcUrl: 'https://mainnet.base.org',
    explorerUrl: 'https://basescan.org',
    ccipRouter: '0x881e3A65B4d4a04dD529061dd0071cf975F58bCD',
    ccipChainSelector: '15971525489660198786',
    feeTokens: ['LINK', 'WETH'],
    nativeSymbol: 'ETH',
  },
} as const satisfies Record<string, ChainConfig>;

export const HSK_MAINNET_TOKENS = {
  WHSK: '0xB210D2120d57b758EE163cFfb43e73728c471Cf1',
  USDT: '0xF1B50eD67A9e2CC94Ad3c477779E2d4cBfFf9029',
  OpenUSDT: '0x1217BfE6c773EEC6cc4A38b5Dc45B92292B6E189',
  LINK: '0x71052BAe71C25C78E37fD12E5ff1101A71d9018F',
} as const;
