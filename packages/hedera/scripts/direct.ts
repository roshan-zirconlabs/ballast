/**
 * Diagnostic / fallback: the same SaucerSwap swap, sent DIRECTLY by the treasury (no schedule).
 *   pnpm --filter @ballast/hedera run direct [hbar=1]
 */
import { AccountId, Client } from '@hashgraph/sdk';
import { buildSwapCall, hashscanUrl, parsePrivateKey, createHederaAdapters, TINYBARS_PER_HBAR } from '../src/index.js';
import { env } from './_env.js';

const cfg = env(['HEDERA_TREASURY_KEY']);
const hbar = Number(process.argv[2] ?? '1');
if (!(hbar > 0 && hbar <= 5)) throw new Error('amount must be in (0, 5] HBAR');

const { client: opClient, priceFeed } = createHederaAdapters(cfg);
const m = await priceFeed.snapshot();
opClient.close();

const treasury = Client.forTestnet().setOperator(AccountId.fromString(cfg.treasuryId), parsePrivateKey(cfg.treasuryKey!));
try {
  const tinybarsIn = BigInt(Math.round(hbar * Number(TINYBARS_PER_HBAR)));
  const minUsdcOutUnits = BigInt(Math.floor(hbar * m.poolUsdPerHbar * 0.95 * 1e6));
  const tx = buildSwapCall(
    { decisionId: 'direct', tinybarsIn, minUsdcOutUnits, deadline: Math.floor(Date.now() / 1000) + 600, memo: 'ballast direct' },
    { routerId: cfg.routerId, whbarTokenId: cfg.whbarTokenId, usdcTokenId: cfg.usdcTokenId, treasuryId: cfg.treasuryId,
      recipientEvm: process.argv[3] },
  );
  const resp = await tx.execute(treasury);
  console.log(`tx ${hashscanUrl('transaction', resp.transactionId.toString())}`);
  const r = await resp.getReceipt(treasury);
  console.log(`status ${r.status.toString()}`);
} catch (e) {
  console.log(`failed: ${String(e).slice(0, 300)}`);
} finally {
  treasury.close();
}
