/**
 * THE ONLY FILE that imports the live packages (@ballast/agents, @ballast/hedera, @ballast/ens).
 * Aliased in by next.config.ts only when BALLAST_MODE=live and the three packages exist.
 * All secrets are read lazily from env at request time on the server; nothing here reaches the browser.
 */
import { MockPolicyRegistry, type AgentRole, type PolicyRegistry } from '@ballast/core';
import { agentsFromEnv, type Env } from '@ballast/agents';
import {
  buildBallastIdentities,
  buildScheduleSignTransaction,
  createHederaAdapters,
  loadConfig,
  operatorClient,
  scheduleSignBase64,
} from '@ballast/hedera';
import { createSepoliaRegistry, readEnsEnv } from '@ballast/ens';
import { readSepoliaGovernanceSnapshot } from '@ballast/governance';
import type { LiveGovernanceInfo, LivePorts } from '../ports';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export const LIVE_AVAILABLE = true;

/**
 * Non-secret settings (account ids, topic id, RPC URLs) live in the repo-root .env.local, which
 * Next.js does not read (it only loads apps/web/.env*). Load it once without overriding anything
 * already in the environment, so keys injected by the vault runner (with-keys.sh) always win.
 */
let rootEnvLoaded = false;
function loadRootEnv(): void {
  if (rootEnvLoaded) return;
  rootEnvLoaded = true;
  const path = process.env.BALLAST_ENV_FILE || resolve(process.cwd(), '../../.env.local');
  if (!existsSync(path)) return;
  const before = { ...process.env };
  process.loadEnvFile(path);
  for (const [k, v] of Object.entries(before)) if (v !== undefined) process.env[k] = v;
}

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
  if (env === process.env) loadRootEnv(); // tests pass their own env object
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

  const identities: Partial<Record<AgentRole, string>> = {};
  for (const item of buildBallastIdentities({ operatorId: cfg.operatorId })) {
    identities[item.role] = item.uaid;
  }

  const rpcUrl = env.SEPOLIA_RPC_URL?.trim();
  const parentName = env.ENS_PARENT_NAME?.trim();
  const accountAddr = env.BLOX_ACCOUNT_ADDRESS?.trim();
  const gateAddr = env.BALLAST_GATE_ADDRESS?.trim();
  const readGovernance = rpcUrl && parentName && accountAddr && gateAddr
    ? async (): Promise<LiveGovernanceInfo | null> => {
        const snap = await readSepoliaGovernanceSnapshot({
          rpcUrl,
          account: accountAddr,
          gate: gateAddr,
          parentName,
        });
        return {
          account: snap.account,
          gate: snap.gate,
          owner: snap.owner,
          timelockSec: Number(snap.timelockSec),
          revokeOpen: snap.revokeOpen,
          setPolicyOpen: snap.setPolicyOpen,
          rawSetTextBlocked: snap.rawSetTextBlocked,
          pending: snap.pending.map((p) => ({
            txId: p.txId.toString(),
            ensName: p.ensName ?? parentName,
            action: p.action,
            active: p.change?.active ?? null,
            maxUsd: p.change ? p.change.maxUsdPerPlan.toString() : null,
            releaseAt: new Date(Number(p.releaseTime) * 1000).toISOString(),
          })),
        };
      }
    : undefined;

  return {
    reader: agents.reader,
    planner: agents.planner,
    challenger: agents.challenger,
    llms: agents.llms,
    identities,
    priceFeed: hedera.priceFeed,
    auditLog: hedera.auditLog,
    scheduler: hedera.swapScheduler,
    policies,
    topicId: cfg.auditTopicId ?? null,
    treasuryId: cfg.treasuryId,
    ensConfigured,
    readHistory: hedera.auditLog ? () => hedera.auditLog!.readHistory(hedera.mirror, { limit: 15, order: 'desc' }) : undefined,
    ...(readGovernance ? { readGovernance } : {}),
    buildScheduleSignBase64: (scheduleId: string) =>
      scheduleSignBase64({ scheduleId, payerAccountId: cfg.treasuryId }),
    ...(demoTreasurySign ? { demoTreasurySign } : {}),
  };
}
