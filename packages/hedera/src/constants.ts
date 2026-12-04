/**
 * Hedera TESTNET constants. Every value is verified in ../FACTS.md (source URL + on-chain check).
 * Env vars override these; mainnet is refused in config.ts.
 */
export const TESTNET = {
  mirrorUrl: 'https://testnet.mirrornode.hedera.com',
  jsonRpcUrl: 'https://testnet.hashio.io/api',
  /** SaucerSwapV1RouterV3 */
  routerId: '0.0.19264',
  /** WHBAR HTS token (swap path[0]) */
  whbarTokenId: '0.0.15058',
  /** SaucerSwap testnet USDC — the only USDC with a WHBAR V1 pool (FACTS.md) */
  usdcTokenId: '0.0.5449',
  /** Chainlink HBAR/USD proxy, 8 decimals, heartbeat 86400s, deviation 0.5% */
  chainlinkHbarUsd: '0x59bC155EB6c6C415fE43255aF66EcF0523c92B4a',
  chainlinkDeviationPct: 0.5,
} as const;

/** Function selectors, checked in test/evm.test.ts against the SDK's keccak-based selector builder. */
export const SELECTORS = {
  latestRoundData: 'feaf968c',
  getRoundData: '9a6fc8f5',
  getAmountsOut: 'd06ca61f',
  swapExactETHForTokens: '7ff36ab5',
} as const;

export const TINYBARS_PER_HBAR = 100_000_000n;
export const USDC_DECIMALS = 6;
/** Network default schedule expiry when none was set (FACTS.md, inference). */
export const DEFAULT_SCHEDULE_EXPIRY_SEC = 1800;

export function hashscanUrl(kind: 'transaction' | 'schedule' | 'topic' | 'account' | 'contract' | 'token', id: string): string {
  return `https://hashscan.io/testnet/${kind}/${encodeURIComponent(id)}`;
}
