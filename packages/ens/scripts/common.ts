import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import type { AgentRole } from '@ballast/core';
import { sepolia } from 'viem/chains';
import { createSepoliaRegistry, isRole, loadDotEnv, readEnsEnv } from '../src/index.js';

export const PKG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** gitignored by the root `.env.*` rule; holds per-agent private keys */
export const AGENT_KEYS_FILE = join(PKG_DIR, '.env.agents');

/** Walk up from the package to find `.env` (works from a git worktree too). */
export function findEnvFiles(): string[] {
  const out: string[] = [];
  let d = PKG_DIR;
  while (true) {
    const f = join(d, '.env');
    if (existsSync(f)) out.push(f);
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  return out;
}

export function setup(opts: { needManager: boolean }) {
  const loaded = loadDotEnv(findEnvFiles());
  if (loaded) console.log(`env: loaded ${loaded}`);
  const env = readEnsEnv(opts);
  return { env, ...createSepoliaRegistry(env) };
}

const EXPLORER = sepolia.blockExplorers.default.url;
/** ENS App for Sepolia, per https://docs.ens.domains/learn/deployments */
const ENS_APP = 'https://sepolia.app.ens.domains';
export const links = {
  tx: (h: string) => `${EXPLORER}/tx/${h}`,
  address: (a: string) => `${EXPLORER}/address/${a}`,
  ens: (name: string) => `${ENS_APP}/${name}`,
};

export function roleArg(): AgentRole {
  const r = process.argv[2];
  if (!isRole(r)) {
    console.error(`usage: ${process.argv[1]?.split('/').pop()} <reader|challenger|planner>`);
    process.exit(2);
  }
  return r;
}

export async function main(fn: () => Promise<void>) {
  try {
    await fn();
  } catch (err) {
    console.error(`error: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
    process.exit(1);
  }
}
