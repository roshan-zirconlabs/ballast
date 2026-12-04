import { TopicMessageSubmitTransaction } from '@hashgraph/sdk';
import type { AuditLog, AuditMessage, HcsReceipt } from '@ballast/core';
import type { TxRunner } from './runner.js';

/** HCS message size limit for a single chunk. Our messages are far smaller; we refuse rather than chunk. */
export const HCS_MAX_BYTES = 1024;

/** Envelope written to HCS. `app`/`v` let any reader filter Ballast messages on a shared topic. */
export function encodeAuditMessage(msg: AuditMessage): string {
  const json = JSON.stringify({ app: 'ballast', v: 1, ...msg });
  if (Buffer.byteLength(json, 'utf8') > HCS_MAX_BYTES) throw new Error('audit message exceeds 1024 bytes');
  return json;
}

export function decodeAuditMessage(raw: string): (AuditMessage & { app: 'ballast'; v: 1 }) | null {
  try {
    const o = JSON.parse(raw);
    return o && o.app === 'ballast' && o.v === 1 && typeof o.type === 'string' ? o : null;
  } catch {
    return null;
  }
}

/**
 * Publishes audit messages to an HCS topic. The topic's submit key should be the operator key
 * (scripts/setup.ts does this) so nobody else can write to the audit trail.
 */
export class HederaAuditLog implements AuditLog {
  constructor(private runner: TxRunner, readonly topicId: string) {}

  async publish(msg: AuditMessage): Promise<HcsReceipt> {
    const tx = new TopicMessageSubmitTransaction().setTopicId(this.topicId).setMessage(encodeAuditMessage(msg));
    const { txId, receipt, consensusAt } = await this.runner.run(tx, { record: true });
    const seq = receipt.topicSequenceNumber;
    if (seq == null || !consensusAt) throw new Error('HCS receipt missing sequence/consensus time');
    return { topicId: this.topicId, sequence: Number(seq.toString()), consensusAt, txId };
  }
}
