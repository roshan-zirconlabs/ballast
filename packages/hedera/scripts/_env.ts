import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadConfig, REQUIRED_ENV, type HederaConfig } from '../src/config.js';

/** Loads the repo-root .env (never printed) and returns a validated testnet config. */
export function env(extraRequired: string[] = []): HederaConfig {
  const path = resolve(import.meta.dirname, '../../../.env');
  if (existsSync(path)) process.loadEnvFile(path);
  const missing = [...REQUIRED_ENV, ...extraRequired].filter((k) => !process.env[k]?.trim());
  if (missing.length) {
    console.error(
      `Missing in ${path}: ${missing.join(', ')}\n` +
        'Create two testnet accounts at https://portal.hedera.com (operator + treasury) and fill .env (see .env.example).',
    );
    process.exit(2);
  }
  return loadConfig(process.env);
}

export function argOrExit(i: number, usage: string): string {
  const v = process.argv[2 + i];
  if (!v) {
    console.error(`usage: ${usage}`);
    process.exit(2);
  }
  return v;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
