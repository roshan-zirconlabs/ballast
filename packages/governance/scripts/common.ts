import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentRole } from '@ballast/core';
import { GuardController, txActionName, type TxAction } from '@bloxchain/sdk';
import type { Address, Hex } from 'viem';
import { sepolia } from 'viem/chains';
import {
  FleetGovernance,
  GovernanceError,
  createSepoliaContext,
  discoverGateAddress,
  envFileCandidates,
  loadEnvFiles,
  readGovernanceEnv,
  type GovernanceEnv,
  type SepoliaContext,
} from '../src/index.js';

export const PKG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const AGENT_ROLES: readonly AgentRole[] = ['reader', 'challenger', 'planner'];

const EXPLORER = sepolia.blockExplorers.default.url;

export const links = {
  tx: (hash: string) => `${EXPLORER}/tx/${hash}`,
  address: (addr: string) => `${EXPLORER}/address/${addr}`,
};

export function isAgentRole(v: string | undefined): v is AgentRole {
  return v === 'reader' || v === 'challenger' || v === 'planner';
}

export function flagValue(flag: string): string | undefined {
  const args = process.argv.slice(2);
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1] && !args[idx + 1]!.startsWith('--')) {
    return args[idx + 1];
  }
  const eq = args.find((a) => a.startsWith(`${flag}=`));
  return eq ? eq.slice(flag.length + 1) : undefined;
}

export function hasFlag(flag: string): boolean {
  return process.argv.slice(2).includes(flag);
}

export function positionalArgs(): string[] {
  const args = process.argv.slice(2);
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a.startsWith('--')) {
      if (!a.includes('=') && args[i + 1] && !args[i + 1]!.startsWith('--')) {
        // skip flag value only for known value flags
        if (a === '--index' || a === '--max-usd') i++;
      }
      continue;
    }
    out.push(a);
  }
  return out;
}

export async function setupScript(opts: { requireAccount: boolean }): Promise<{
  env: GovernanceEnv;
  ctx: SepoliaContext;
}> {
  loadEnvFiles(envFileCandidates(PKG_DIR));
  const env = readGovernanceEnv(opts);
  const ctx = await createSepoliaContext(env);
  return { env, ctx };
}

export async function connectFleetGovernance(
  env: GovernanceEnv,
  ctx: SepoliaContext,
): Promise<{ gate: Address; gov: FleetGovernance }> {
  const account = env.accountAddress;
  if (!account) {
    throw new GovernanceError('missing env: BLOX_ACCOUNT_ADDRESS');
  }
  const gate =
    env.gateAddress ??
    (await discoverGateAddress(ctx.publicClient, ctx.chain, account, ctx.owner.account.address));

  const gov = new FleetGovernance({
    publicClient: ctx.publicClient,
    chain: ctx.chain,
    account,
    gate,
    parentName: env.parentName,
    owner: ctx.owner,
    agent: ctx.agent,
    broadcaster: ctx.broadcaster,
  });
  return { gate, gov };
}

/** Verifies the configured broadcaster address holds BROADCASTER_ROLE on the account. */
export async function assertConfiguredBroadcaster(
  ctx: SepoliaContext,
  account: Address,
): Promise<void> {
  const gc = new GuardController(ctx.publicClient, undefined, account, ctx.chain, ctx.owner.account.address);
  const broadcasters = await gc.getBroadcasters();
  const mine = ctx.broadcaster.account.address.toLowerCase();
  if (!broadcasters.some((b) => b.toLowerCase() === mine)) {
    throw new GovernanceError(
      `configured broadcaster ${ctx.broadcaster.account.address} is not in BROADCASTER_ROLE (on-chain: ${broadcasters.join(', ')}); set BLOX_BROADCASTER_PRIVATE_KEY`,
    );
  }
}

export function formatActionNames(actions: readonly TxAction[]): string {
  return actions.map((a) => txActionName(a)).join(', ');
}

export async function main(fn: () => Promise<void>): Promise<never | void> {
  try {
    await fn();
  } catch (err) {
    // SDK errors are sometimes plain objects; print their fields instead of "[object Object]".
    const msg = err instanceof Error
      ? err.message.split('\n')[0]
      : typeof err === 'object' && err !== null
        ? JSON.stringify(err, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)).slice(0, 600)
        : String(err);
    console.error(`error: ${msg}`);
    process.exit(1);
  }
}
