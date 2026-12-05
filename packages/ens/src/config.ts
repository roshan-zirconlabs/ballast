import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  type Account,
  type Chain,
  type Client,
  type Hex,
  type Transport,
  createPublicClient,
  createWalletClient,
  http,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { EnsPolicyRegistry, type EnsPolicyRegistryOptions } from './registry.js';
import { eoaSender, type TxSender } from './tx.js';

export interface EnsEnv {
  rpcUrl: string;
  parentName: string;
  managerKey?: Hex;
}

/**
 * Env files to load, in priority order (first wins per variable; Node never overrides a
 * variable already set): $BALLAST_ENV_FILE, then `.env.local` and `.env` in each directory
 * from `startDir` up to the filesystem root (so a git worktree finds the main checkout's).
 */
export function envFileCandidates(startDir: string): string[] {
  const out: string[] = [];
  const override = process.env.BALLAST_ENV_FILE?.trim();
  if (override) out.push(resolve(override));
  let d = resolve(startDir);
  while (true) {
    for (const f of ['.env.local', '.env']) out.push(join(d, f));
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  return out;
}

/** Loads every existing candidate (values are never printed). Returns the files loaded. */
export function loadEnvFiles(paths: string[]): string[] {
  const loaded: string[] = [];
  for (const p of paths) {
    if (existsSync(p)) {
      process.loadEnvFile(p);
      loaded.push(p);
    }
  }
  return loaded;
}

/** Reads SEPOLIA_RPC_URL, ENS_PARENT_NAME, ENS_MANAGER_PRIVATE_KEY. Lists missing names only, never values. */
export function readEnsEnv(opts: { needManager: boolean }): EnsEnv {
  const rpcUrl = process.env.SEPOLIA_RPC_URL?.trim();
  const parentName = process.env.ENS_PARENT_NAME?.trim();
  const rawKey = process.env.ENS_MANAGER_PRIVATE_KEY?.trim();
  const missing = [
    !rpcUrl && 'SEPOLIA_RPC_URL',
    !parentName && 'ENS_PARENT_NAME',
    opts.needManager && !rawKey && 'ENS_MANAGER_PRIVATE_KEY',
  ].filter(Boolean);
  if (missing.length) throw new Error(`missing env: ${missing.join(', ')} (see .env.example)`);
  let managerKey: Hex | undefined;
  if (rawKey) {
    managerKey = (rawKey.startsWith('0x') ? rawKey : `0x${rawKey}`) as Hex;
    if (!/^0x[0-9a-fA-F]{64}$/.test(managerKey)) throw new Error('ENS_MANAGER_PRIVATE_KEY is not a 32-byte hex key');
  }
  return { rpcUrl: rpcUrl!, parentName: parentName!, managerKey };
}

/** Sepolia only, by construction: the chain is fixed here. */
export function createSepoliaRegistry(
  env: EnsEnv,
  extra: Partial<Omit<EnsPolicyRegistryOptions, 'client' | 'wallet' | 'sender' | 'parentName'>> & { log?: (s: string) => void } = {},
): {
  client: Client<Transport, Chain>;
  wallet?: Client<Transport, Chain, Account>;
  sender?: TxSender;
  registry: EnsPolicyRegistry;
} {
  const transport = http(env.rpcUrl, { timeout: 15_000 });
  const client = createPublicClient({ chain: sepolia, transport, batch: { multicall: true } });
  const wallet = env.managerKey
    ? createWalletClient({ chain: sepolia, transport, account: privateKeyToAccount(env.managerKey) })
    : undefined;
  const sender = wallet ? eoaSender(client, wallet, { log: extra.log }) : undefined;
  const { log: _log, ...rest } = extra;
  const registry = new EnsPolicyRegistry({ client, sender, parentName: env.parentName, ...rest });
  return { client, wallet, sender, registry };
}
