import type { MarketSnapshot, PriceFeed } from '@ballast/core';
import { TESTNET, TINYBARS_PER_HBAR } from './constants.js';
import {
  decodeRoundData, decodeUintArray, encodeGetAmountsOut, encodeGetRoundData, encodeLatestRoundData,
  entityToEvm, type JsonRpc, type RoundData,
} from './evm.js';
import type { MirrorClient } from './mirror.js';

export interface PriceFeedTarget {
  chainlinkHbarUsd: string;
  routerId: string;
  whbarTokenId: string;
  usdcTokenId: string;
  treasuryId: string;
}

export interface HederaPriceFeedOptions {
  rpc: JsonRpc;
  mirror: MirrorClient;
  target: PriceFeedTarget;
  /** HBAR amount used to probe the pool quote, tinybars (default 1 HBAR) */
  poolProbeTinybars?: bigint;
  /** max Chainlink rounds walked for the 24h vol estimate */
  maxVolRounds?: number;
  now?: () => Date;
}

const FEED_DECIMALS = 8; // verified: decimals() == 8 (FACTS.md)
const USDC_UNITS = 1e6;
const DAY_SEC = 86_400n;
const PHASE_MASK = (1n << 64n) - 1n;

/**
 * Live MarketSnapshot:
 * - oracle: Chainlink HBAR/USD `latestRoundData` (decision basis)
 * - pool: SaucerSwap V1 router `getAmountsOut(1 HBAR, [WHBAR, USDC])` (swap sizing only)
 * - balances: mirror node
 * - vol24hPct: high–low range of Chainlink rounds over 24h (see FACTS.md "24 h volatility")
 */
export class HederaPriceFeed implements PriceFeed {
  private now: () => Date;
  private roundCache = new Map<bigint, RoundData>();
  constructor(private o: HederaPriceFeedOptions) {
    this.now = o.now ?? (() => new Date());
  }

  async snapshot(): Promise<MarketSnapshot> {
    const t = this.o.target;
    const [latest, poolUsdPerHbar, bal] = await Promise.all([
      this.o.rpc.ethCall(t.chainlinkHbarUsd, encodeLatestRoundData()).then(decodeRoundData),
      this.poolQuote(),
      this.o.mirror.getBalance(t.treasuryId),
    ]);
    if (!bal) throw new Error(`treasury ${t.treasuryId} not found on mirror node`);
    const vol24hPct = await this.vol24h(latest);
    const usdcToken = bal.tokens.find((x) => x.token_id === t.usdcTokenId);
    const usdcUnits = usdcToken
      ? BigInt(usdcToken.balance)
      : BigInt((await this.o.mirror.getTokenBalance(t.treasuryId, t.usdcTokenId).catch(() => null)) ?? '0');
    const validLatest = latest.answer > 0n && latest.updatedAt > 0n;
    return {
      // a non-positive or uninitialized answer is reported as 0 so core's calculator flags oracle_price_invalid
      oracleUsdPerHbar: validLatest ? Number(latest.answer) / 10 ** FEED_DECIMALS : 0,
      oracleUpdatedAt: latest.updatedAt > 0n ? new Date(Number(latest.updatedAt) * 1000).toISOString() : new Date(0).toISOString(),
      poolUsdPerHbar,
      vol24hPct,
      treasuryHbar: Number(BigInt(bal.balance)) / Number(TINYBARS_PER_HBAR),
      treasuryUsdc: Number(usdcUnits) / USDC_UNITS,
      asOf: this.now().toISOString(),
    };
  }

  /** Quote an exact HBAR input against the SaucerSwap router (captures AMM price impact). */
  async quoteExactHbarIn(tinybarsIn: bigint): Promise<{ usdcOut: number; usdPerHbar: number }> {
    const t = this.o.target;
    const data = encodeGetAmountsOut(tinybarsIn, [entityToEvm(t.whbarTokenId), entityToEvm(t.usdcTokenId)]);
    const amounts = decodeUintArray(await this.o.rpc.ethCall(entityToEvm(t.routerId), data));
    const out = amounts[amounts.length - 1] ?? 0n;
    const usdcOut = Number(out) / USDC_UNITS;
    const hbarIn = Number(tinybarsIn) / Number(TINYBARS_PER_HBAR);
    return { usdcOut, usdPerHbar: hbarIn > 0 ? usdcOut / hbarIn : 0 };
  }

  /** USDC per HBAR from the SaucerSwap pool (net of the 0.3% LP fee, as a real swap would be). */
  async poolQuote(): Promise<number> {
    const probe = this.o.poolProbeTinybars ?? TINYBARS_PER_HBAR;
    return (await this.quoteExactHbarIn(probe)).usdPerHbar;
  }

  private async getRound(id: bigint): Promise<RoundData> {
    const hit = this.roundCache.get(id);
    if (hit) return hit;
    const r = decodeRoundData(await this.o.rpc.ethCall(this.o.target.chainlinkHbarUsd, encodeGetRoundData(id)));
    if (r.updatedAt > 0n) this.roundCache.set(id, r);
    return r;
  }

  /**
   * Walks rounds back from `latest`, including the first round at/before (now − 24h), and returns
   * (max − min) / latest × 100. Fewer than two prices, or an RPC failure before 2 rounds →
   * the feed's deviation threshold (0.5%), which bounds the move when no new round was written.
   */
  async vol24h(latest: RoundData): Promise<number> {
    const fallback = TESTNET.chainlinkDeviationPct;
    if (latest.answer <= 0n) return fallback;
    if (latest.roundId > 0n && latest.updatedAt > 0n) this.roundCache.set(latest.roundId, latest);
    const windowStart = BigInt(Math.floor(this.now().getTime() / 1000)) - DAY_SEC;
    const prices = [latest.answer];
    try {
      let id = latest.roundId;
      for (let i = 0; i < (this.o.maxVolRounds ?? 48); i++) {
        if ((id & PHASE_MASK) <= 1n) break; // start of the aggregator phase
        id -= 1n;
        const r = await this.getRound(id);
        if (r.answer > 0n) prices.push(r.answer);
        if (r.updatedAt <= windowStart) break;
      }
    } catch {
      if (prices.length < 2) return fallback;
    }
    if (prices.length < 2) return fallback;
    const max = prices.reduce((a, b) => (b > a ? b : a));
    const min = prices.reduce((a, b) => (b < a ? b : a));
    return Math.round((Number(max - min) / Number(latest.answer)) * 100 * 1e4) / 1e4;
  }
}
