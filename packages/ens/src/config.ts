import { existsSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, type Account, type Chain, type Client, type Hex, type Transport } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { EnsPolicyRegistry, type EnsPolicyRegistryOptions } from './registry.js';

export interface EnsEnv {
  rpcUrl: string;
  parentName: string;
  managerKey?: Hex;
}

/** Load `.env` from the first of `paths` that exists (Node's built-in loader; values are never printed). */
export function loadDotEnv(paths: string[]): string | null {
  for (const p of paths) {
    if (existsSync(p)) {
      process.loadEnvFile(p);
      return p;
    }
  }
  return null;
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
  extra: Partial<Omit<EnsPolicyRegistryOptions, 'client' | 'wallet' | 'parentName'>> = {},
): {
  client: Client<Transport, Chain>;
  wallet?: Client<Transport, Chain, Account>;
  registry: EnsPolicyRegistry;
} {
  const transport = http(env.rpcUrl);
  const client = createPublicClient({ chain: sepolia, transport, batch: { multicall: true } });
  const wallet = env.managerKey
    ? createWalletClient({ chain: sepolia, transport, account: privateKeyToAccount(env.managerKey) })
    : undefined;
  const registry = new EnsPolicyRegistry({ client, wallet, parentName: env.parentName, ...extra });
  return { client, wallet, registry };
}
