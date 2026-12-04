import { AccountId, Client, PrivateKey } from '@hashgraph/sdk';
import type { HederaConfig } from './config.js';
import { JsonRpc, type FetchLike } from './evm.js';
import { MirrorClient } from './mirror.js';
import { ClientRunner } from './runner.js';
import { HederaAuditLog } from './auditLog.js';
import { HederaSwapScheduler } from './swapScheduler.js';
import { HederaPriceFeed } from './priceFeed.js';

/**
 * Key formats from portal.hedera.com: DER (any type) or "0x"-prefixed hex ECDSA.
 * Bare 64-char hex is refused: it is ambiguous between ED25519 and ECDSA.
 */
export function parsePrivateKey(s: string): PrivateKey {
  const k = s.trim();
  if (/^0x[0-9a-fA-F]{64}$/.test(k)) return PrivateKey.fromStringECDSA(k.slice(2));
  if (/^[0-9a-fA-F]{64}$/.test(k)) throw new Error('ambiguous raw hex key: use the DER-encoded key, or prefix an ECDSA hex key with 0x');
  return PrivateKey.fromStringDer(k);
}

/** Testnet client whose operator is the AGENT account (never the treasury). */
export function operatorClient(cfg: HederaConfig): Client {
  return Client.forTestnet().setOperator(AccountId.fromString(cfg.operatorId), parsePrivateKey(cfg.operatorKey));
}

/** Wires the three live adapters from config. The treasury key is never used here. */
export function createHederaAdapters(cfg: HederaConfig, fetchFn?: FetchLike) {
  if (!cfg.auditTopicId) throw new Error('HEDERA_AUDIT_TOPIC_ID missing — run scripts/setup.ts first');
  const client = operatorClient(cfg);
  const runner = new ClientRunner(client);
  const mirror = new MirrorClient(cfg.mirrorUrl, fetchFn);
  const rpc = new JsonRpc(cfg.jsonRpcUrl, fetchFn);
  const target = { ...cfg };
  return {
    client,
    mirror,
    auditLog: new HederaAuditLog(runner, cfg.auditTopicId),
    swapScheduler: new HederaSwapScheduler({
      runner, mirror, target, adminKey: parsePrivateKey(cfg.operatorKey).publicKey,
    }),
    priceFeed: new HederaPriceFeed({ rpc, mirror, target }),
  };
}
