import { TESTNET } from './constants.js';

export interface HederaConfig {
  network: 'testnet';
  operatorId: string;
  operatorKey: string;
  treasuryId: string;
  /** only the sign script / tests hold this; the web app never does */
  treasuryKey?: string;
  auditTopicId?: string;
  mirrorUrl: string;
  jsonRpcUrl: string;
  routerId: string;
  whbarTokenId: string;
  usdcTokenId: string;
  chainlinkHbarUsd: string;
}

export const REQUIRED_ENV = ['HEDERA_OPERATOR_ID', 'HEDERA_OPERATOR_KEY', 'HEDERA_TREASURY_ID'] as const;

const ENTITY = /^0\.0\.\d+$/;

/** Reads config from env. Refuses anything but testnet. Never logs key material. */
export function loadConfig(env: Record<string, string | undefined> = process.env): HederaConfig {
  const network = (env.HEDERA_NETWORK || 'testnet').trim();
  if (network !== 'testnet') throw new Error(`HEDERA_NETWORK must be "testnet" (got "${network}") — Ballast is testnet-only`);
  const missing = REQUIRED_ENV.filter((k) => !env[k]?.trim());
  if (missing.length) throw new Error(`missing env vars: ${missing.join(', ')} (see .env.example)`);
  const v = (k: string, d: string) => env[k]?.trim() || d;
  const cfg: HederaConfig = {
    network: 'testnet',
    operatorId: env.HEDERA_OPERATOR_ID!.trim(),
    operatorKey: env.HEDERA_OPERATOR_KEY!.trim(),
    treasuryId: env.HEDERA_TREASURY_ID!.trim(),
    treasuryKey: env.HEDERA_TREASURY_KEY?.trim() || undefined,
    auditTopicId: env.HEDERA_AUDIT_TOPIC_ID?.trim() || undefined,
    mirrorUrl: v('MIRROR_NODE_URL', TESTNET.mirrorUrl).replace(/\/+$/, ''),
    jsonRpcUrl: v('HEDERA_JSON_RPC_URL', TESTNET.jsonRpcUrl),
    routerId: v('SAUCERSWAP_ROUTER_ID', TESTNET.routerId),
    whbarTokenId: v('WHBAR_TOKEN_ID', TESTNET.whbarTokenId),
    usdcTokenId: v('USDC_TOKEN_ID', TESTNET.usdcTokenId),
    chainlinkHbarUsd: v('CHAINLINK_HBAR_USD_FEED', TESTNET.chainlinkHbarUsd),
  };
  for (const [k, id] of Object.entries({ operatorId: cfg.operatorId, treasuryId: cfg.treasuryId, routerId: cfg.routerId, whbarTokenId: cfg.whbarTokenId, usdcTokenId: cfg.usdcTokenId, auditTopicId: cfg.auditTopicId })) {
    if (id !== undefined && !ENTITY.test(id)) throw new Error(`${k} is not a 0.0.N entity id`);
  }
  if (cfg.operatorId === cfg.treasuryId) throw new Error('operator and treasury must be different accounts (the agent must not hold the treasury key)');
  if (!cfg.mirrorUrl.includes('testnet')) throw new Error('MIRROR_NODE_URL must be a testnet mirror');
  if (!/^0x[0-9a-fA-F]{40}$/.test(cfg.chainlinkHbarUsd)) throw new Error('CHAINLINK_HBAR_USD_FEED must be a 0x address');
  return cfg;
}
