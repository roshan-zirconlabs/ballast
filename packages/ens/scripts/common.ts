import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { AgentRole } from '@ballast/core';
import type { Address, Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { FleetManager, ROLES, createSepoliaRegistry, envFileCandidates, isRole, loadEnvFiles, readEnsEnv } from '../src/index.js';

export const PKG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** gitignored by the root `.env.*` rule; holds per-agent private keys */
export const AGENT_KEYS_FILE = process.env.BALLAST_AGENT_KEYS_FILE?.trim() || join(PKG_DIR, '.env.agents');

export const log = (s: string) => console.log(s);

export function setup(opts: { needManager: boolean }) {
  const loaded = loadEnvFiles(envFileCandidates(PKG_DIR));
  console.log(loaded.length ? `env: ${loaded.join(', ')}` : 'env: no .env file found');
  const env = readEnsEnv(opts);
  const made = createSepoliaRegistry(env, { log: (s) => console.log(`  tx ${s.replace(/(0x[0-9a-f]{64})$/, (h) => links.tx(h))}`) });
  const fleet = made.sender
    ? new FleetManager(made.client, made.sender, env.parentName, contractOverrides(), (s) => console.log(`  ${s}`))
    : undefined;
  return { env, ...made, fleet };
}

/** Optional env overrides for ENSv2 contract addresses (defaults: FACTS.md / docs deployments page). */
function contractOverrides() {
  const pick = (k: string) => (process.env[k]?.trim() || undefined) as Address | undefined;
  return Object.fromEntries(
    Object.entries({
      ethRegistry: pick('ENS_V2_ETH_REGISTRY'),
      verifiableFactory: pick('ENS_V2_VERIFIABLE_FACTORY'),
      userRegistryImpl: pick('ENS_V2_USER_REGISTRY_IMPL'),
      permissionedResolverImpl: pick('ENS_V2_PERMISSIONED_RESOLVER_IMPL'),
    }).filter(([, v]) => v),
  );
}

const EXPLORER = sepolia.blockExplorers.default.url;
/** ENS App for Sepolia, per https://docs.ens.domains/learn/deployments */
const ENS_APP = 'https://sepolia.app.ens.domains';
export const links = {
  tx: (h: string) => `${EXPLORER}/tx/${h}`,
  address: (a: string) => `${EXPLORER}/address/${a}`,
  ens: (name: string) => `${ENS_APP}/${name}`,
};

export function rolesArg(): AgentRole[] {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (args.length === 0) return [...ROLES];
  const bad = args.filter((a) => !isRole(a));
  if (bad.length) usage();
  return args as AgentRole[];
}

export function roleArg(): AgentRole {
  const r = process.argv.slice(2).find((a) => !a.startsWith('--'));
  if (!isRole(r)) usage();
  return r;
}

function usage(): never {
  console.error(`usage: ${process.argv[1]?.split('/').pop()} <reader|challenger|planner>`);
  process.exit(2);
}

const keyVar = (r: AgentRole) => `BALLAST_AGENT_${r.toUpperCase()}_KEY`;

/** Agent signing keys: created once, stored mode 600 in a gitignored file. Only addresses are ever printed. */
export function agentKeys(opts: { create: boolean }): Partial<Record<AgentRole, Hex>> {
  const found: Record<string, Hex> = {};
  for (const r of ROLES) {
    const v = process.env[keyVar(r)]?.trim();
    if (v && /^0x[0-9a-fA-F]{64}$/.test(v)) found[keyVar(r)] = v as Hex;
  }
  if (existsSync(AGENT_KEYS_FILE)) {
    for (const line of readFileSync(AGENT_KEYS_FILE, 'utf8').split('\n')) {
      const m = line.match(/^([A-Z_]+)=(0x[0-9a-fA-F]{64})$/);
      if (m && !found[m[1]!]) found[m[1]!] = m[2] as Hex;
    }
  }
  const keys: Partial<Record<AgentRole, Hex>> = {};
  let created = false;
  for (const r of ROLES) {
    const k = found[keyVar(r)];
    if (k) keys[r] = k;
    else if (opts.create) { keys[r] = generatePrivateKey(); created = true; }
  }
  if (created) {
    const body = ROLES.map((r) => `${keyVar(r)}=${keys[r]}`).join('\n') + '\n';
    writeFileSync(AGENT_KEYS_FILE, `# Ballast agent signing keys. NEVER COMMIT. Written by packages/ens scripts.\n${body}`, { mode: 0o600 });
    console.log(`agent keys: created ${AGENT_KEYS_FILE}`);
  }
  return keys;
}

export const agentAddress = (k: Hex) => privateKeyToAccount(k).address;

export async function main(fn: () => Promise<void>) {
  try {
    await fn();
  } catch (err) {
    console.error(`error: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
    process.exit(1);
  }
}
