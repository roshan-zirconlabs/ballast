/**
 * Mirror-node lookup of a schedule -> core ExecState. Needs no keys.
 *   pnpm --filter @ballast/hedera status <scheduleId>
 */
import { HederaSwapScheduler, MirrorClient, TESTNET, hashscanUrl } from '../src/index.js';
import { argOrExit } from './_env.js';

const scheduleId = argOrExit(0, 'status.ts <scheduleId>');
const mirror = new MirrorClient(process.env.MIRROR_NODE_URL || TESTNET.mirrorUrl);
const raw = await mirror.getSchedule(scheduleId);
const sched = new HederaSwapScheduler({
  runner: { run: () => Promise.reject(new Error('read-only')) },
  mirror,
  target: {
    routerId: TESTNET.routerId,
    whbarTokenId: TESTNET.whbarTokenId,
    usdcTokenId: process.env.USDC_TOKEN_ID || TESTNET.usdcTokenId,
    treasuryId: raw?.payer_account_id ?? '0.0.0',
  },
});
console.log(JSON.stringify(raw, null, 2));
console.log('ExecState:', JSON.stringify(await sched.status(scheduleId)));
console.log(hashscanUrl('schedule', scheduleId));
