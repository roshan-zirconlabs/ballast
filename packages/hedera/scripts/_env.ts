import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadConfig, REQUIRED_ENV, type HederaConfig } from '../src/config.js';

const worktreeRoot = resolve(import.meta.dirname, '../../..');

/** Root of the main checkout (differs from worktreeRoot inside a git worktree). */
function mainCheckoutRoot(): string | null {
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: worktreeRoot, encoding: 'utf8' }).trim();
    return dirname(common);
  } catch {
    return null;
  }
}

/** BALLAST_ENV_FILE, else the first existing .env.local / .env in this checkout, then in the main checkout. */
export function envFilePath(): string {
  if (process.env.BALLAST_ENV_FILE) return resolve(process.env.BALLAST_ENV_FILE);
  const main = mainCheckoutRoot();
  const candidates = [worktreeRoot, ...(main && main !== worktreeRoot ? [main] : [])].flatMap((d) => [resolve(d, '.env.local'), resolve(d, '.env')]);
  return candidates.find(existsSync) ?? resolve(worktreeRoot, '.env');
}

/** Loads the env file (values never printed). */
export function loadEnvFile(): string {
  const path = envFilePath();
  if (existsSync(path)) process.loadEnvFile(path);
  return path;
}

/** Validated testnet config; exits naming the missing vars (names only). */
export function env(extraRequired: string[] = []): HederaConfig {
  const path = loadEnvFile();
  const missing = [...REQUIRED_ENV, ...extraRequired].filter((k) => !process.env[k]?.trim());
  if (missing.length) {
    console.error(
      `Missing in ${path}: ${missing.join(', ')}\n` +
        'Fill them (see .env.example); scripts/setup.ts can create the operator account from the treasury.',
    );
    process.exit(2);
  }
  return loadConfig(process.env);
}

/**
 * Sets KEY=value lines in place (appends missing keys), keeping every other line and the file mode.
 * Also updates process.env. Never logs values.
 */
export function writeEnvVars(path: string, updates: Record<string, string>): void {
  const lines = existsSync(path) ? readFileSync(path, 'utf8').split('\n') : [];
  for (const [k, v] of Object.entries(updates)) {
    if (/[\r\n]/.test(v)) throw new Error(`refusing multi-line value for ${k}`);
    const i = lines.findIndex((l) => l.startsWith(`${k}=`));
    if (i >= 0) lines[i] = `${k}=${v}`;
    else lines.splice(lines.length && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length, 0, `${k}=${v}`);
    process.env[k] = v;
  }
  writeFileSync(path, lines.join('\n'));
  console.log(`wrote ${Object.keys(updates).join(', ')} to ${path}`);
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
