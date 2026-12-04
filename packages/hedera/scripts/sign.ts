/**
 * Stands in for the human wallet: the TREASURY key co-signs the schedule (ScheduleSign),
 * then waits for execution and writes the result to HCS (operator).
 *   pnpm --filter @ballast/hedera sign <scheduleId> [decisionId]
 */
import { AccountId, Client, ScheduleSignTransaction } from '@hashgraph/sdk';
import { createHederaAdapters, hashscanUrl, parsePrivateKey } from '../src/index.js';
import { argOrExit, env, sleep } from './_env.js';

const cfg = env(['HEDERA_TREASURY_KEY', 'HEDERA_AUDIT_TOPIC_ID']);
const scheduleId = argOrExit(0, 'sign.ts <scheduleId> [decisionId]');
const decisionId = process.argv[3] ?? 'unknown';

const human = Client.forTestnet().setOperator(AccountId.fromString(cfg.treasuryId), parsePrivateKey(cfg.treasuryKey!));
const { client, auditLog, swapScheduler } = createHederaAdapters(cfg);
try {
  const resp = await new ScheduleSignTransaction().setScheduleId(scheduleId).execute(human);
  const r = await resp.getReceipt(human);
  console.log(`ScheduleSign ${r.status.toString()}  ${hashscanUrl('transaction', resp.transactionId.toString())}`);

  let st = await swapScheduler.status(scheduleId);
  for (let i = 0; i < 10 && (st.s === 'awaiting_signature' || st.s === 'scheduled'); i++) {
    await sleep(3000);
    st = await swapScheduler.status(scheduleId);
  }
  console.log('status:', JSON.stringify(st));
  if (st.s === 'executed' || st.s === 'failed' || st.s === 'expired') {
    const txId = st.s === 'expired' ? '' : st.txId ?? '';
    if (txId) console.log(`swap tx  ${hashscanUrl('transaction', txId)}`);
    const h = await auditLog.publish({ type: 'result', decisionId, scheduleId, txId, status: st.s });
    console.log(`HCS result #${h.sequence}  ${hashscanUrl('topic', cfg.auditTopicId!)}`);
  }
} finally {
  human.close();
  client.close();
}
