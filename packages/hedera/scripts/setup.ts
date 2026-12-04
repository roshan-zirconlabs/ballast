/**
 * One-time testnet setup (idempotent; re-run safely):
 *  1. if HEDERA_OPERATOR_ID is empty: the treasury creates the operator (agent) account with a NEW
 *     ECDSA key and funds it; ID and key are written into the env file in place, never printed
 *  2. create the HCS audit topic (submit key = operator → only the agent can write the trail)
 *  3. associate the SaucerSwap testnet USDC to the treasury (needed to receive swap output)
 *   pnpm --filter @ballast/hedera setup [operatorFundingHbar=50]
 */
import {
  AccountCreateTransaction, AccountId, Client, Hbar, PrivateKey, TokenAssociateTransaction, TopicCreateTransaction,
} from '@hashgraph/sdk';
import { loadEnvFile, env, writeEnvVars } from './_env.js';
import { hashscanUrl, operatorClient, parsePrivateKey, MirrorClient, TESTNET } from '../src/index.js';

const envPath = loadEnvFile();
const fundHbar = Number(process.argv[2] ?? '50');
if (!(fundHbar > 0 && fundHbar <= 100)) throw new Error('operator funding must be in (0, 100] HBAR');

for (const k of ['HEDERA_TREASURY_ID', 'HEDERA_TREASURY_KEY']) {
  if (!process.env[k]?.trim()) {
    console.error(`Missing ${k} in ${envPath}`);
    process.exit(2);
  }
}
if ((process.env.HEDERA_NETWORK || 'testnet') !== 'testnet') throw new Error('testnet only');

// 1. operator account
if (!process.env.HEDERA_OPERATOR_ID?.trim()) {
  // reuse a key saved by an earlier, interrupted run; otherwise generate and save it BEFORE creating the account
  let key: PrivateKey;
  if (process.env.HEDERA_OPERATOR_KEY?.trim()) {
    key = parsePrivateKey(process.env.HEDERA_OPERATOR_KEY);
  } else {
    key = PrivateKey.generateECDSA();
    writeEnvVars(envPath, { HEDERA_OPERATOR_KEY: `0x${key.toStringRaw()}` });
  }
  const treasury = Client.forTestnet().setOperator(
    AccountId.fromString(process.env.HEDERA_TREASURY_ID!.trim()),
    parsePrivateKey(process.env.HEDERA_TREASURY_KEY!),
  );
  try {
    const resp = await new AccountCreateTransaction()
      .setECDSAKeyWithAlias(key)
      .setInitialBalance(new Hbar(fundHbar))
      .setAccountMemo('ballast agent (operator)')
      .execute(treasury);
    const r = await resp.getReceipt(treasury);
    const id = r.accountId!.toString();
    writeEnvVars(envPath, { HEDERA_OPERATOR_ID: id });
    console.log(`created operator ${id} funded ${fundHbar} HBAR  ${hashscanUrl('transaction', resp.transactionId.toString())}`);
  } finally {
    treasury.close();
  }
} else {
  console.log(`operator already set: ${process.env.HEDERA_OPERATOR_ID}`);
}

const cfg = env(['HEDERA_TREASURY_KEY']);
const client = operatorClient(cfg);
const operatorKey = parsePrivateKey(cfg.operatorKey);
const treasuryKey = parsePrivateKey(cfg.treasuryKey!);
const mirror = new MirrorClient(cfg.mirrorUrl || TESTNET.mirrorUrl);

try {
  // 2. audit topic
  if (cfg.auditTopicId) {
    console.log(`audit topic already set: ${cfg.auditTopicId}`);
  } else {
    const r = await (
      await new TopicCreateTransaction()
        .setTopicMemo('ballast audit trail v1')
        .setSubmitKey(operatorKey.publicKey)
        .setAdminKey(operatorKey.publicKey)
        .execute(client)
    ).getReceipt(client);
    const topicId = r.topicId!.toString();
    writeEnvVars(envPath, { HEDERA_AUDIT_TOPIC_ID: topicId });
    console.log(`created audit topic ${topicId}  ${hashscanUrl('topic', topicId)}`);
  }

  // 3. USDC association (explicit, even with auto-association slots: removes one failure mode from the swap)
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
