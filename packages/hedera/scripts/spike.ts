/**
 * G1 spike: decision -> HCS -> ScheduleCreate(swap, payer = treasury). Tiny amount.
 * Shows the operator alone cannot execute: the schedule waits for scripts/sign.ts (the human).
 *   pnpm --filter @ballast/hedera spike [hbar=1]
 */
import { randomUUID } from 'node:crypto';
import { createHederaAdapters, hashscanUrl, TINYBARS_PER_HBAR } from '../src/index.js';
import { env, sleep } from './_env.js';

const cfg = env(['HEDERA_AUDIT_TOPIC_ID']);
const hbar = Number(process.argv[2] ?? '1');
if (!(hbar > 0 && hbar <= 5)) throw new Error('spike amount must be in (0, 5] HBAR');

const { client, auditLog, swapScheduler, priceFeed } = createHederaAdapters(cfg);
try {
  const m = await priceFeed.snapshot();
  console.log(`oracle  $${m.oracleUsdPerHbar}/HBAR (Chainlink, updated ${m.oracleUpdatedAt})`);
  console.log(`pool    $${m.poolUsdPerHbar}/HBAR (SaucerSwap testnet pool, mispriced vs oracle)`);
  console.log(`vol24h  ${m.vol24hPct}%   treasury ${m.treasuryHbar} HBAR / ${m.treasuryUsdc} USDC`);

  const tinybarsIn = BigInt(Math.round(hbar * Number(TINYBARS_PER_HBAR)));
  // spike only: 5% slippage on the pool quote
  const minUsdcOutUnits = BigInt(Math.floor(hbar * m.poolUsdPerHbar * 0.95 * 1e6));
  const decisionId = `spike-${randomUUID().slice(0, 8)}`;

  const hcs = await auditLog.publish({ type: 'decision', decisionId, hash: 'spike-no-hash', verdict: 'convert', obligationId: 'spike' });
  console.log(`HCS decision #${hcs.sequence} at ${hcs.consensusAt}  ${hashscanUrl('transaction', hcs.txId)}`);

  const deadline = Math.floor(Date.now() / 1000) + 30 * 60;
  const s = await swapScheduler.schedule({ decisionId, tinybarsIn, minUsdcOutUnits, deadline, memo: `ballast ${decisionId}` });
  swapScheduler.attachHcs(s.scheduleId, hcs);
  const sh = await auditLog.publish({ type: 'scheduled', decisionId, scheduleId: s.scheduleId });
  console.log(`scheduled ${s.scheduleId} (expires ${s.expiresAt}), ${tinybarsIn} tinybars in, min out ${minUsdcOutUnits} units`);
  console.log(`  schedule   ${hashscanUrl('schedule', s.scheduleId)}`);
  console.log(`  create tx  ${hashscanUrl('transaction', s.txId)}`);
  console.log(`  HCS #${sh.sequence}  ${hashscanUrl('topic', cfg.auditTopicId!)}`);

  await sleep(6000);
  console.log('status before the human signs:', JSON.stringify(await swapScheduler.status(s.scheduleId)));
  console.log(`\nnext: pnpm --filter @ballast/hedera sign ${s.scheduleId} ${decisionId}`);
} finally {
  client.close();
}
