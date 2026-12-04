import type { AgentPolicy, AgentRole, PolicyRegistry } from '@ballast/core';
import {
  type Account,
  type Address,
  type Chain,
  type Client,
  type Hash,
  type Hex,
  type Transport,
  encodeFunctionData,
  toHex,
  verifyMessage,
} from 'viem';
import {
  getEnsAddress,
  getEnsResolver,
  getEnsText,
  simulateContract,
  waitForTransactionReceipt,
  writeContract,
} from 'viem/actions';
import { normalize, packetToBytes } from 'viem/ens';
import { COIN_TYPE_ETH, permissionedResolverAbi } from './abi.js';
import { KEYS, POLICY_KEYS, agentEnsName, policyToTexts, textsToPolicy } from './records.js';

type ReadClient = Client<Transport, Chain | undefined>;
type WriteClient = Client<Transport, Chain | undefined, Account>;

/** What one ENS read of an agent returns. */
export interface ResolvedAgent {
  ens: string;
  role: AgentRole;
  /** `addr` record: the only key allowed to sign this agent's plans */
  address: Address;
  policy: AgentPolicy;
  /** ms epoch when this was read from chain */
  fetchedAt: number;
}

export interface EnsPolicyRegistryOptions {
  /** reads (any Sepolia RPC); viem's chain config supplies the Universal Resolver */
  client: ReadClient;
  /** manager wallet; omit for a read-only registry (executor side) */
  wallet?: WriteClient;
  /** parent name, e.g. `ballast.eth`. Agent names are `<role>.<parent>`. */
  parentName: string;
  /** a cached read is reused for this long; after that it is refetched (default 10 s) */
  cacheTtlMs?: number;
  /** wait for receipt after writes (default true) */
  waitForReceipt?: boolean;
  now?: () => number;
  /** called on read errors; the read itself returns null */
  onError?: (role: AgentRole, err: unknown) => void;
}

export interface AgentRecordsInput {
  policy: AgentPolicy;
  /** agent signing address → `addr` record */
  address?: Address;
  description?: string;
  url?: string;
  agentContext?: string;
}

/**
 * PolicyRegistry backed by ENS text/addr records on agent subnames.
 *
 * Read path fails closed: RPC error, missing record, malformed value, or a cache
 * entry that expired and could not be refreshed → `null`, and the executor refuses.
 * Writes go to the resolver the name resolves through (looked up per write, never
 * cached, per https://docs.ens.domains/web/ensv2-readiness); the resolver's own
 * role check is the authority on who may write.
 */
export class EnsPolicyRegistry implements PolicyRegistry {
  readonly parentName: string;
  private readonly client: ReadClient;
  private readonly wallet?: WriteClient;
  private readonly ttl: number;
  private readonly wait: boolean;
  private readonly now: () => number;
  private readonly onError?: (role: AgentRole, err: unknown) => void;
  private cache = new Map<AgentRole, ResolvedAgent>();
  /** last read error per role, for diagnostics (never contains secrets) */
  readonly lastError = new Map<AgentRole, string>();

  constructor(o: EnsPolicyRegistryOptions) {
    this.parentName = normalize(o.parentName);
    if (!this.parentName.includes('.')) throw new Error(`parentName must be a full name like ballast.eth`);
    this.client = o.client;
    this.wallet = o.wallet;
    this.ttl = o.cacheTtlMs ?? 10_000;
    this.wait = o.waitForReceipt ?? true;
    this.now = o.now ?? Date.now;
    this.onError = o.onError;
  }

  ensName(role: AgentRole): string {
    return normalize(agentEnsName(role, this.parentName));
  }

  /** Drop cached reads (all roles, or one). */
  invalidate(role?: AgentRole) {
    if (role) this.cache.delete(role);
    else this.cache.clear();
  }

  async get(role: AgentRole): Promise<AgentPolicy | null> {
    return (await this.resolve(role))?.policy ?? null;
  }

  /** Full agent record (policy + signing address). null = refuse. */
  async resolve(role: AgentRole, opts: { fresh?: boolean } = {}): Promise<ResolvedAgent | null> {
    const hit = this.cache.get(role);
    if (!opts.fresh && hit && this.now() - hit.fetchedAt < this.ttl) return hit;
    // Expired or missing: must refetch. A stale entry is never served (fail closed).
    this.cache.delete(role);
    this.lastError.delete(role);
    try {
      const fresh = await this.fetch(role);
      if (fresh) this.cache.set(role, fresh);
      return fresh;
    } catch (err) {
      this.lastError.set(role, err instanceof Error ? err.message.split('\n')[0]! : String(err));
      this.onError?.(role, err);
      return null;
    }
  }

  private async fetch(role: AgentRole): Promise<ResolvedAgent | null> {
    const ens = this.ensName(role);
    const fetchedAt = this.now();
    const [address, ...values] = await Promise.all([
      getEnsAddress(this.client, { name: ens }),
      ...POLICY_KEYS.map((key) => getEnsText(this.client, { name: ens, key })),
    ]);
    const texts = Object.fromEntries(POLICY_KEYS.map((k, i) => [k, values[i]]));
    const policy = textsToPolicy(role, ens, texts);
    if (!policy || !address) {
      this.lastError.set(role, !address ? `no addr record on ${ens}` : `missing/invalid ballast.* records on ${ens}`);
      return null;
    }
    return { ens, role, address, policy, fetchedAt };
  }

  /** Manager-only: write the four policy records. Keeps the existing `addr`. */
  async set(policy: AgentPolicy): Promise<string> {
    return this.writeAgent({ policy });
  }

  /** Manager-only: status → revoked. Writes only status + updatedAt, so it never depends on a read. */
  async revoke(role: AgentRole): Promise<string> {
    return this.writeTexts(role, {
      [KEYS.status]: 'revoked',
      [KEYS.updatedAt]: new Date(this.now()).toISOString(),
    });
  }

  /** Manager-only: status → active. Same shape as revoke. */
  async reinstate(role: AgentRole): Promise<string> {
    return this.writeTexts(role, {
      [KEYS.status]: 'active',
      [KEYS.updatedAt]: new Date(this.now()).toISOString(),
    });
  }

  /** Manager-only: policy + optional addr/description/url/agent-context in one transaction. */
  async writeAgent(input: AgentRecordsInput): Promise<string> {
    const { policy } = input;
    const ens = this.ensName(policy.role);
    if (normalize(policy.ens) !== ens) {
      throw new Error(`policy.ens ${policy.ens} does not match ${ens} (parent ${this.parentName})`);
    }
    const texts: Record<string, string> = {
      ...policyToTexts(policy),
      [KEYS.manager]: this.requireWallet().account.address,
    };
    if (input.description !== undefined) texts[KEYS.description] = input.description;
    if (input.url !== undefined) texts[KEYS.url] = input.url;
    if (input.agentContext !== undefined) texts[KEYS.agentContext] = input.agentContext;
    return this.writeTexts(policy.role, texts, input.address);
  }

  /** Builds the resolver calls for one agent name. Exported for tests and dry runs. */
  buildCalls(role: AgentRole, texts: Record<string, string>, address?: Address): Hex[] {
    const dnsName = toHex(packetToBytes(this.ensName(role)));
    const calls: Hex[] = Object.entries(texts).map(([key, value]) =>
      encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'setText', args: [dnsName, key, value] }),
    );
    if (address) {
      calls.push(
        encodeFunctionData({
          abi: permissionedResolverAbi,
          functionName: 'setAddress',
          args: [dnsName, COIN_TYPE_ETH, address],
        }),
      );
    }
    return calls;
  }

  /** The resolver that serves `<role>.<parent>` (wildcard → the parent's resolver). */
  async resolverFor(role: AgentRole): Promise<Address> {
    const r = await getEnsResolver(this.client, { name: this.ensName(role) });
    if (!r || /^0x0{40}$/i.test(r)) throw new Error(`no resolver set for ${this.ensName(role)} or its parent`);
    return r;
  }

  private requireWallet(): WriteClient {
    if (!this.wallet) throw new Error('EnsPolicyRegistry is read-only: no manager wallet configured');
    return this.wallet;
  }

  private async writeTexts(role: AgentRole, texts: Record<string, string>, address?: Address): Promise<Hash> {
    const wallet = this.requireWallet();
    const resolver = await this.resolverFor(role);
    const calls = this.buildCalls(role, texts, address);
    try {
      // Simulate first: an unauthorised manager reverts here, before any gas is spent.
      await simulateContract(this.client, {
        account: wallet.account,
        address: resolver,
        abi: permissionedResolverAbi,
        functionName: 'multicall',
        args: [calls],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message.split('\n')[0] : String(err);
      throw new Error(
        `resolver ${resolver} refused the write from ${wallet.account.address} for ${this.ensName(role)}: ${msg}. ` +
          `The manager must hold the text/address setter roles on the parent's resolver.`,
      );
    }
    const hash = await writeContract(wallet, {
      account: wallet.account,
      chain: wallet.chain ?? null,
      address: resolver,
      abi: permissionedResolverAbi,
      functionName: 'multicall',
      args: [calls],
    });
    this.invalidate(role);
    if (this.wait) {
      const receipt = await waitForTransactionReceipt(this.client, { hash });
      if (receipt.status !== 'success') throw new Error(`ENS write ${hash} reverted`);
    }
    return hash;
  }

  /** True iff `signature` over `message` was made by the address `<role>.<parent>` resolves to, and the agent is active. */
  async verifyRoleSignature(role: AgentRole, message: string, signature: Hex): Promise<boolean> {
    const agent = await this.resolve(role);
    if (!agent || agent.policy.status !== 'active') return false;
    return safeVerify(agent.address, message, signature);
  }
}

async function safeVerify(address: Address, message: string, signature: Hex): Promise<boolean> {
  try {
    return await verifyMessage({ address, message, signature });
  } catch {
    return false;
  }
}

/**
 * Verify that `signature` over `message` (EIP-191 personal_sign) was made by the
 * address `ensName` currently resolves to. Any error or missing addr → false.
 * This checks identity only; use `EnsPolicyRegistry.verifyRoleSignature` to also require `active`.
 */
export async function verifyAgentSignature(
  client: ReadClient,
  ensName: string,
  message: string,
  signature: Hex,
): Promise<boolean> {
  try {
    const address = await getEnsAddress(client, { name: normalize(ensName) });
    if (!address) return false;
    return await safeVerify(address, message, signature);
  } catch {
    return false;
  }
}
