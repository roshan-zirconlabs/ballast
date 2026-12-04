/**
 * Prints the HCS-14 UAIDs for Ballast's three agents (reader, planner, challenger).
 * With `--publish`, submits the registration messages to the HCS audit topic via HederaAuditLog.
 *   pnpm --filter @ballast/hedera identity [--publish]
 */
import type { AuditMessage } from '@ballast/core';
import {
  ClientRunner,
  HederaAuditLog,
  buildBallastIdentities,
  buildIdentityRegistrationMessage,
  hashscanUrl,
  operatorClient,
} from '../src/index.js';
import { env } from './_env.js';

const DEFAULT_OPERATOR_ID = '0.0.11727646';
const DEFAULT_AUDIT_TOPIC_ID = '0.0.11727647';

const publish = process.argv.includes('--publish');

if (!publish) {
  const operatorId = process.env.HEDERA_OPERATOR_ID?.trim() || DEFAULT_OPERATOR_ID;
  const topicId = process.env.HEDERA_AUDIT_TOPIC_ID?.trim() || DEFAULT_AUDIT_TOPIC_ID;
  const identities = buildBallastIdentities({ operatorId });
  for (const id of identities) {
    console.log(`${id.role}: ${id.uaid}`);
    console.log(`  registration: ${JSON.stringify(buildIdentityRegistrationMessage(id, topicId))}`);
  }
} else {
  const cfg = env();
  if (!cfg.auditTopicId) {
    console.error('Missing HEDERA_AUDIT_TOPIC_ID (run setup.ts first)');
    process.exit(2);
  }
  const identities = buildBallastIdentities({ operatorId: cfg.operatorId });
  const client = operatorClient(cfg);
  const auditLog = new HederaAuditLog(new ClientRunner(client), cfg.auditTopicId);
  try {
    for (const id of identities) {
      console.log(`${id.role}: ${id.uaid}`);
      const msg = buildIdentityRegistrationMessage(id, cfg.auditTopicId);
      const receipt = await auditLog.publish(msg as unknown as AuditMessage);
      console.log(
        `  published seq #${receipt.sequence} tx=${receipt.txId} ${hashscanUrl('topic', receipt.topicId)}`,
      );
    }
  } finally {
    client.close();
  }
}
