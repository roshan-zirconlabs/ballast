/**
 * THE ONLY FILE that imports the live packages (@ballast/agents, @ballast/hedera, @ballast/ens).
 * Aliased in by next.config.ts only when BALLAST_MODE=live and the three packages exist.
 * All secrets are read lazily from env at request time on the server; nothing here reaches the browser.
 */
import { MockPolicyRegistry, type PolicyRegistry } from '@ballast/core';
import { agentsFromEnv, type Env } from '@ballast/agents';
import {
  buildScheduleSignTransaction,
  createHederaAdapters,
  loadConfig,
  operatorClient,
  scheduleSignBase64,
} from '@ballast/hedera';
import { createSepoliaRegistry, readEnsEnv } from '@ballast/ens';
import type { LivePorts } from '../ports';

export const LIVE_AVAILABLE = true;

function buildPolicyRegistry(env: Env): { policies: PolicyRegistry; ensConfigured: boolean } {
  const rpcUrl = env.SEPOLIA_RPC_URL?.trim();
  const parentName = env.ENS_PARENT_NAME?.trim();
  if (!rpcUrl || !parentName) {
    return { policies: new MockPolicyRegistry(), ensConfigured: false };
  }
  if (env === process.env) {
    const ensEnv = readEnsEnv({ needManager: false });
    return { policies: createSepoliaRegistry(ensEnv).registry, ensConfigured: true };
  }
  const rawKey = env.ENS_MANAGER_PRIVATE_KEY?.trim();
  const managerKey = rawKey
    ? ((rawKey.startsWith('0x') ? rawKey : `0x${rawKey}`) as `0x${string}`)
    : undefined;
  if (managerKey && !/^0x[0-9a-fA-F]{64}$/.test(managerKey)) {
    throw new Error('ENS_MANAGER_PRIVATE_KEY is not a 32-byte hex key');
  }
  return {
    policies: createSepoliaRegistry({ rpcUrl, parentName, managerKey }).registry,
    ensConfigured: true,
  };
}

export async function createLivePorts(env: Env = process.env): Promise<LivePorts> {
  const agents = agentsFromEnv(env);
  const cfg = loadConfig(env);
  const hedera = createHederaAdapters(cfg);
  const { policies, ensConfigured } = buildPolicyRegistry(env);

  const demoTreasurySign =
    env.BALLAST_DEMO_SIGNER === '1'
      ? async (scheduleId: string): Promise<{ account: string; txId: string }> => {
          const treasuryKey = env.HEDERA_TREASURY_KEY?.trim() || cfg.treasuryKey;
          if (!treasuryKey) {
            throw new Error('HEDERA_TREASURY_KEY is required when BALLAST_DEMO_SIGNER=1.');
          }
          const human = operatorClient({ ...cfg, operatorId: cfg.treasuryId, operatorKey: treasuryKey });
          try {
            const tx = buildScheduleSignTransaction({ scheduleId, payerAccountId: cfg.treasuryId });
            const resp = await tx.execute(human);
            await resp.getReceipt(human);
            return { account: cfg.treasuryId, txId: resp.transactionId.toString() };
          } finally {
            human.close();
          }
        }
      : undefined;

  return {
    reader: agents.reader,
    planner: agents.planner,
    challenger: agents.challenger,
    llms: agents.llms,
    priceFeed: hedera.priceFeed,
    auditLog: hedera.auditLog,
    scheduler: hedera.swapScheduler,
    policies,
    topicId: cfg.auditTopicId ?? null,
    treasuryId: cfg.treasuryId,
    ensConfigured,
    buildScheduleSignBase64: (scheduleId: string) =>
      scheduleSignBase64({ scheduleId, payerAccountId: cfg.treasuryId }),
    ...(demoTreasurySign ? { demoTreasurySign } : {}),
  };
}
