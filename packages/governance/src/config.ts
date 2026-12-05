import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  createPublicClient,
  createWalletClient,
  getAddress,
  http,
  isAddress,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { GovernanceError, type Signer } from './governance.js';

/** Only Ethereum Sepolia (11155111) is permitted for live scripts. */
export const SEPOLIA_CHAIN_ID = 11155111;

export interface GovernanceEnv {
  rpcUrl: string;
  ownerKey: Hex;
  agentKey: Hex;
  broadcasterKey: Hex;
  accountAddress?: Address;
  gateAddress?: Address;
  resolverAddress?: Address;
  recoveryAddress?: Address;
  parentName: string;
  timeLockPeriodSec: bigint;
}

export interface SepoliaContext {
  chain: Chain;
  chainId: number;
  publicClient: PublicClient;
  owner: Signer;
  agent: Signer;
  broadcaster: Signer;
}

/** Throws GovernanceError when chainId is anything other than Sepolia (11155111). */
export function assertSepoliaChainId(chainId: number): void {
  if (!Number.isInteger(chainId) || chainId !== SEPOLIA_CHAIN_ID) {
    throw new GovernanceError(`refusing to run on chainId ${chainId}; only Sepolia (${SEPOLIA_CHAIN_ID}) is allowed`);
  }
}

/**
 * Env files to load, in priority order: $BALLAST_ENV_FILE, then `.env.local` and `.env`
 * from `startDir` up to the filesystem root. Node's `loadEnvFile` never overrides already-set vars.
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

/** Loads existing env candidate files without ever printing variable values. */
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

function normalizePrivateKey(raw: string, varName: string): Hex {
  const prefixed = raw.startsWith('0x') ? raw : `0x${raw}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(prefixed)) {
    throw new GovernanceError(`${varName} is not a 32-byte hex private key`);
  }
  return prefixed as Hex;
}

function normalizeAddress(raw: string | undefined, varName: string): Address | undefined {
  if (!raw) return undefined;
  if (!isAddress(raw)) {
    throw new GovernanceError(`${varName} is not a valid EVM address`);
  }
  return getAddress(raw);
}

/**
 * Reads governance environment variables. Lists ONLY missing variable names (never values).
 * Required: SEPOLIA_RPC_URL, BLOX_OWNER_PRIVATE_KEY, BLOX_AGENT_PRIVATE_KEY, ENS_PARENT_NAME,
 * plus BLOX_ACCOUNT_ADDRESS when `requireAccount` is true.
 */
export function readGovernanceEnv(
  opts: { requireAccount: boolean },
  source: Record<string, string | undefined> = process.env,
): GovernanceEnv {
  const rpcUrl = source.SEPOLIA_RPC_URL?.trim();
  const rawOwnerKey = source.BLOX_OWNER_PRIVATE_KEY?.trim();
  const rawAgentKey = source.BLOX_AGENT_PRIVATE_KEY?.trim();
  const rawBroadcasterKey = source.BLOX_BROADCASTER_PRIVATE_KEY?.trim();
  const rawAccount = source.BLOX_ACCOUNT_ADDRESS?.trim();
  const parentName = source.ENS_PARENT_NAME?.trim();

  const missing = [
    !rpcUrl && 'SEPOLIA_RPC_URL',
    !rawOwnerKey && 'BLOX_OWNER_PRIVATE_KEY',
    !rawAgentKey && 'BLOX_AGENT_PRIVATE_KEY',
    opts.requireAccount && !rawAccount && 'BLOX_ACCOUNT_ADDRESS',
    !parentName && 'ENS_PARENT_NAME',
  ].filter(Boolean) as string[];

  if (missing.length > 0) {
    throw new GovernanceError(`missing env: ${missing.join(', ')}`);
  }

  const ownerKey = normalizePrivateKey(rawOwnerKey!, 'BLOX_OWNER_PRIVATE_KEY');
  const agentKey = normalizePrivateKey(rawAgentKey!, 'BLOX_AGENT_PRIVATE_KEY');
  const broadcasterKey = rawBroadcasterKey
    ? normalizePrivateKey(rawBroadcasterKey, 'BLOX_BROADCASTER_PRIVATE_KEY')
    : ownerKey;

  const accountAddress = normalizeAddress(rawAccount, 'BLOX_ACCOUNT_ADDRESS');
  const gateAddress = normalizeAddress(source.BALLAST_GATE_ADDRESS?.trim(), 'BALLAST_GATE_ADDRESS');
  const resolverAddress = normalizeAddress(source.BALLAST_RESOLVER_ADDRESS?.trim(), 'BALLAST_RESOLVER_ADDRESS');
  const recoveryAddress = normalizeAddress(source.BLOX_RECOVERY_ADDRESS?.trim(), 'BLOX_RECOVERY_ADDRESS');

  const rawLock = source.BLOX_TIMELOCK_SEC?.trim();
  let timeLockPeriodSec = 86_400n;
  if (rawLock) {
    if (!/^\d+$/.test(rawLock)) {
      throw new GovernanceError('BLOX_TIMELOCK_SEC must be a non-negative integer');
    }
    timeLockPeriodSec = BigInt(rawLock);
    if (timeLockPeriodSec < 86_400n || timeLockPeriodSec > 7_776_000n) {
      throw new GovernanceError('BLOX_TIMELOCK_SEC must be between 86400 (1 day) and 7776000 (90 days)');
    }
  }

  return {
    rpcUrl: rpcUrl!,
    ownerKey,
    agentKey,
    broadcasterKey,
    accountAddress,
    gateAddress,
    resolverAddress,
    recoveryAddress,
    parentName: parentName!,
    timeLockPeriodSec,
  };
}

function makeSigner(chain: Chain, transport: Transport, key: Hex): Signer {
  const account = privateKeyToAccount(key);
  const wallet = createWalletClient({ chain, transport, account });
  return { wallet, account };
}

/**
 * The official BasicFactory clone needs ~77M gas (FACTS.md §1). Many public RPCs cap eth_call /
 * eth_estimateGas below that (geth's default 50M) or refuse such large raw transactions. Optional
 * SEPOLIA_SEND_RPC_URL broadcasts signed transactions through a second RPC while reads and
 * simulations stay on SEPOLIA_RPC_URL.
 */
export function sepoliaTransport(rpcUrl: string, sendRpcUrl?: string): Transport {
  const read = http(rpcUrl);
  if (!sendRpcUrl) return read;
  const send = http(sendRpcUrl);
  return ((args) => {
    const r = read(args);
    const s = send(args);
    return { ...r, request: ((req) => (req.method === 'eth_sendRawTransaction' ? s.request(req) : r.request(req))) as typeof r.request };
  }) as Transport;
}

/**
 * Builds Sepolia public & wallet clients and verifies the connected RPC reports chainId 11155111.
 */
export async function createSepoliaContext(
  env: GovernanceEnv,
  opts: { transport?: Transport } = {},
): Promise<SepoliaContext> {
  const chain = sepolia;
  assertSepoliaChainId(chain.id);
  const transport = opts.transport ?? sepoliaTransport(env.rpcUrl, process.env.SEPOLIA_SEND_RPC_URL?.trim());
  const publicClient = createPublicClient({ chain, transport });
  const rpcChainId = await publicClient.getChainId();
  assertSepoliaChainId(rpcChainId);

  return {
    chain,
    chainId: rpcChainId,
    publicClient,
    owner: makeSigner(chain, transport, env.ownerKey),
    agent: makeSigner(chain, transport, env.agentKey),
    broadcaster: makeSigner(chain, transport, env.broadcasterKey),
  };
}
