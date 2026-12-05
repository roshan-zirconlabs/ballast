import { TopicMessageSubmitTransaction } from '@hashgraph/sdk';
import type { AuditLog, AuditMessage, Decision, HcsReceipt } from '@ballast/core';
import { mirrorTsToIso, type MirrorClient } from './mirror.js';
import type { TxRunner } from './runner.js';

/** HCS message size limit for a single chunk. Our messages are far smaller; we refuse rather than chunk. */
export const HCS_MAX_BYTES = 1024;

export type DecodedAuditEntry = { msg: AuditMessage & { app: 'ballast'; v: 1 }; receipt: HcsReceipt };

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

  /** Read and decode Ballast audit messages from the Hedera mirror node. */
  async readHistory(
    mirror: MirrorClient,
    opts: { sequenceGte?: number; limit?: number; order?: 'asc' | 'desc' } = {},
  ): Promise<DecodedAuditEntry[]> {
    const rows = await mirror.getTopicMessages(this.topicId, opts);
    const entries: DecodedAuditEntry[] = [];
    for (const row of rows) {
      const raw = Buffer.from(row.message, 'base64').toString('utf8');
      const msg = decodeAuditMessage(raw);
      if (!msg) continue;
      entries.push({
        msg,
        receipt: {
          topicId: this.topicId,
          sequence: row.sequence_number,
          consensusAt: mirrorTsToIso(row.consensus_timestamp),
          txId: '',
        },
      });
    }
    return entries;
  }

  /** Verify that an on-chain HCS sequence carries the exact hash of a Ballast Decision. */
  async verifyDecision(
    mirror: MirrorClient,
    decision: Pick<Decision, 'id' | 'hash'>,
    sequence: number,
  ): Promise<{ verified: boolean; reason?: string; consensusAt?: string }> {
    const row = await mirror.getTopicMessage(this.topicId, sequence);
    if (!row) return { verified: false, reason: `sequence ${sequence} not found on topic ${this.topicId}` };
    const consensusAt = mirrorTsToIso(row.consensus_timestamp);
    const decoded = decodeAuditMessage(Buffer.from(row.message, 'base64').toString('utf8'));
    if (!decoded || decoded.type !== 'decision') {
      return { verified: false, reason: `sequence ${sequence} is not a Ballast decision message`, consensusAt };
    }
    if (decoded.hash !== decision.hash) {
      return { verified: false, reason: `HCS hash mismatch at sequence ${sequence}`, consensusAt };
    }
    return { verified: true, consensusAt };
  }
}
