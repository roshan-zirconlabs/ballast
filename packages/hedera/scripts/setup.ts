/**
 * One-time testnet setup:
 *  1. create the HCS audit topic (submit key = operator → only the agent can write the trail)
 *  2. associate the SaucerSwap testnet USDC to the treasury (needed to receive swap output)
 * Prints the topic ID to put in .env. Never prints keys.
 *   pnpm --filter @ballast/hedera setup
 */
import { AccountId, TokenAssociateTransaction, TopicCreateTransaction } from '@hashgraph/sdk';
import { env } from './_env.js';
import { hashscanUrl, operatorClient, parsePrivateKey, MirrorClient } from '../src/index.js';

const cfg = env(['HEDERA_TREASURY_KEY']);
const client = operatorClient(cfg);
const operatorKey = parsePrivateKey(cfg.operatorKey);
const treasuryKey = parsePrivateKey(cfg.treasuryKey!);
const mirror = new MirrorClient(cfg.mirrorUrl);

try {
  let topicId = cfg.auditTopicId;
  if (topicId) {
    console.log(`audit topic already set: ${topicId}`);
  } else {
    const r = await (
      await new TopicCreateTransaction()
        .setTopicMemo('ballast audit trail v1')
        .setSubmitKey(operatorKey.publicKey)
        .setAdminKey(operatorKey.publicKey)
        .execute(client)
    ).getReceipt(client);
    topicId = r.topicId!.toString();
    console.log(`created audit topic ${topicId}  ${hashscanUrl('topic', topicId)}`);
    console.log(`-> add to .env:  HEDERA_AUDIT_TOPIC_ID=${topicId}`);
  }

  const bal = await mirror.getBalance(cfg.treasuryId);
  if (bal?.tokens.some((t) => t.token_id === cfg.usdcTokenId)) {
    console.log(`treasury ${cfg.treasuryId} already associated with USDC ${cfg.usdcTokenId}`);
  } else {
    // operator pays the fee; the treasury key must sign because it changes the treasury account
    const tx = await new TokenAssociateTransaction()
      .setAccountId(AccountId.fromString(cfg.treasuryId))
      .setTokenIds([cfg.usdcTokenId])
      .freezeWith(client)
      .sign(treasuryKey);
    const resp = await tx.execute(client);
    try {
      await resp.getReceipt(client);
      console.log(`treasury associated with USDC ${cfg.usdcTokenId}  ${hashscanUrl('transaction', resp.transactionId.toString())}`);
    } catch (e) {
      if (String(e).includes('TOKEN_ALREADY_ASSOCIATED')) console.log('treasury already associated with USDC');
      else throw e;
    }
  }
} finally {
  client.close();
}
