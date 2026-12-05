import { AccountId, ScheduleSignTransaction, TransactionId } from '@hashgraph/sdk';

export interface ScheduleSignBuildOptions {
  scheduleId: string;
  /** the treasury account: it pays for and signs the ScheduleSign, which adds its signature to the schedule */
  payerAccountId: string;
  /** consensus nodes the bytes may be submitted to (default testnet 0.0.3–0.0.5) */
  nodeAccountIds?: string[];
}

/**
 * Builds the UNSIGNED, frozen ScheduleSign for the web wallet (HashPack via WalletConnect).
 * Build it at click time: a Hedera tx is valid for ~120 s after its valid-start.
 */
const ENTITY = /^0\.0\.\d+$/;

export function buildScheduleSignTransaction(o: ScheduleSignBuildOptions): ScheduleSignTransaction {
  if (!ENTITY.test(o.scheduleId)) throw new Error(`invalid scheduleId: ${o.scheduleId}`);
  if (!ENTITY.test(o.payerAccountId)) throw new Error(`invalid payerAccountId: ${o.payerAccountId}`);
  const nodes = (o.nodeAccountIds ?? ['0.0.3', '0.0.4', '0.0.5']).map((n) => AccountId.fromString(n));
  return new ScheduleSignTransaction()
    .setScheduleId(o.scheduleId)
    .setTransactionId(TransactionId.generate(AccountId.fromString(o.payerAccountId)))
    .setNodeAccountIds(nodes)
    .freeze();
}

export function scheduleSignBytes(o: ScheduleSignBuildOptions): Uint8Array {
  return buildScheduleSignTransaction(o).toBytes();
}

export function scheduleSignBase64(o: ScheduleSignBuildOptions): string {
  const b = scheduleSignBytes(o);
  if (typeof Buffer !== 'undefined') return Buffer.from(b).toString('base64');
  let bin = '';
  for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin);
}
