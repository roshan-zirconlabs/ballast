import type { AgentPolicy, AgentRole, PolicyRegistry } from '@ballast/core';
import {
  type Account,
  type Address,
  type Chain,
  type Client,
  type Hash,
  type Hex,
  type Transport,
  BaseError,
  decodeFunctionResult,
  encodeFunctionData,
  toHex,
} from 'viem';
import { getEnsAddress, getEnsResolver, getEnsText, readContract, verifyMessage } from 'viem/actions';
import { namehash, normalize, packetToBytes } from 'viem/ens';
import { COIN_TYPE_ETH, permissionedResolverAbi } from './abi.js';
import { KEYS, POLICY_KEYS, agentEnsName, policyToTexts, textsToPolicy } from './records.js';
import {
  ACCOUNTS_CHAINS_KEY,
  HEDERA_CHAIN_ID,
  accountProofKey,
  accountsKey,
  agentEndpointKey,
  agentProfileTexts,
  decodeAccountsChains,
  decodeAccountsList,
  ownedAccountData,
  verifyAccountProof,
  type OwnedAccountInput,
} from './standards.js';
import { RESOLVER_ROLES, dataResolverAbi, permissionedResolverAdminAbi } from './v2.js';
import { eoaSender, type TxSender } from './tx.js';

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

export interface AgentProfileView extends ResolvedAgent {
  manager: string | null;
  description: string | null;
  url: string | null;
  agentContext: string | null;
  endpoints: { web?: string; mcp?: string; a2a?: string };
  ownedAccountChains: number[];
  hederaAccounts: { account: Address; verified: boolean }[];
}

export interface EnsPolicyRegistryOptions {
  /** reads (any Sepolia RPC); viem's chain config supplies the Universal Resolver */
  client: ReadClient;
  /** manager EOA wallet (shorthand for `sender: eoaSender(client, wallet)`) */
  wallet?: WriteClient;
  /** manager transaction sender (EOA or smart account). Omit both for a read-only registry. */
  sender?: TxSender;
  /** parent name, e.g. `ballast.eth`. Agent names are `<role>.<parent>`. */
  parentName: string;
  /** a cached read is reused for this long; after that it is refetched (default 10 s) */
  cacheTtlMs?: number;
  now?: () => number;
  /** called on read errors; the read itself returns null */
  onError?: (role: AgentRole, err: unknown) => void;
}

export interface RecordSet {
  texts?: Record<string, string>;
  /** ENSIP-24 data records (bytes) */
  data?: Record<string, Hex>;
  /** ETH `addr` record */
  address?: Address;
}

export interface AgentWriteInput extends RecordSet {
  policy: AgentPolicy;
  /** ENSIP-5 `description` */
  description?: string;
  /** ENSIP-5 `url` */
  url?: string;
  /** ENSIP-26 `agent-context` */
  agentContext?: string;
  /** ENSIP-26 `agent-endpoint[<protocol>]` */
  endpoints?: Parameters<typeof agentProfileTexts>[0]['endpoints'];
  /** ENSIP-28 listings, each with a signed consent proof */
  ownedAccounts?: readonly OwnedAccountInput[];
}

/** Policy + optional profile/account records. `manager` is written into `ballast.manager`. */
export function agentRecords(input: AgentWriteInput, manager: Address): RecordSet {
  const texts: Record<string, string> = {
    ...input.texts,
    ...policyToTexts(input.policy),
    [KEYS.manager]: manager,
    ...agentProfileTexts({
      description: input.description,
      url: input.url,
      agentContext: input.agentContext,
      endpoints: input.endpoints,
    }),
  };
  const data = { ...input.data, ...ownedAccountData(input.ownedAccounts ?? []) };
  return { texts, data: Object.keys(data).length ? data : undefined, address: input.address };
}

/** Encode PermissionedResolver setter calls for one name (DNS-encoded, per ENSv2). */
export function encodeRecordCalls(name: string, r: RecordSet): Hex[] {
  const dnsName = toHex(packetToBytes(normalize(name)));
  const calls: Hex[] = [];
  for (const [key, value] of Object.entries(r.texts ?? {})) {
    calls.push(encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'setText', args: [dnsName, key, value] }));
  }
  for (const [key, value] of Object.entries(r.data ?? {})) {
    calls.push(encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'setData', args: [dnsName, key, value] }));
  }
  if (r.address) {
    calls.push(encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'setAddress', args: [dnsName, COIN_TYPE_ETH, r.address] }));
  }
  return calls;
}

export function encodeMulticall(calls: Hex[]): Hex {
  return encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'multicall', args: [calls] });
}

function firstLine(err: unknown): string {
  return err instanceof Error ? err.message.split('\n')[0]! : String(err);
}

/**
 * Manager check before any send. Reads `hasRootRoles` on the resolver (ENSv2 EAC view;
 * false means the account is not the root setter, it does not revert). A failed read
 * also refuses — we never send and hope the transaction reverts.
 */
export async function assertMayWrite(
  client: ReadClient,
  resolver: Address,
  account: Address,
  name: string,
  records: RecordSet,
): Promise<void> {
  let bitmap = 0n;
  if (records.texts && Object.keys(records.texts).length > 0) bitmap |= RESOLVER_ROLES.SET_TEXT;
  if (records.address) bitmap |= RESOLVER_ROLES.SET_ADDRESS;
  if (records.data && Object.keys(records.data).length > 0) bitmap |= RESOLVER_ROLES.SET_DATA;
  if (bitmap === 0n) return;
  let allowed = false;
  try {
    allowed = await readContract(client, {
      address: resolver,
      abi: permissionedResolverAdminAbi,
      functionName: 'hasRootRoles',
      args: [bitmap, account],
    });
  } catch (err) {
    throw new Error(
      `resolver ${resolver} refused the write from ${account} for ${name}: owner/manager read failed (${firstLine(err)})`,
    );
  }
  if (!allowed) {
    throw new Error(
      `resolver ${resolver} refused the write from ${account} for ${name}: account is not owner/manager (hasRootRoles false)`,
    );
  }
}

const universalResolverAbi = [
  {
    type: 'function', name: 'resolveWithGateways', stateMutability: 'view',
    inputs: [{ name: 'name', type: 'bytes' }, { name: 'data', type: 'bytes' }, { name: 'gateways', type: 'string[]' }],
    outputs: [{ type: 'bytes' }, { name: 'address', type: 'address' }],
  },
] as const;

/** ENSIP-24 data record through the Universal Resolver. Throws on RPC error; `null` if unset or unsupported. */
export async function readEnsData(client: ReadClient, name: string, key: string): Promise<Hex | null> {
  const ur = client.chain?.contracts?.ensUniversalResolver;
  const urAddress = ur && 'address' in ur ? (ur.address as Address) : undefined;
  if (!urAddress) throw new Error('client chain has no ensUniversalResolver');
  const n = normalize(name);
  let res: Hex;
  try {
    [res] = await readContract(client, {
      address: urAddress,
      abi: universalResolverAbi,
      functionName: 'resolveWithGateways',
      args: [
        toHex(packetToBytes(n)),
        encodeFunctionData({ abi: dataResolverAbi, functionName: 'data', args: [namehash(n), key] }),
        [],
      ],
    });
  } catch (err) {
    const msg = err instanceof BaseError ? `${err.shortMessage} ${err.details ?? ''}` : String(err);
    if (/ResolverNotFound|UnsupportedResolverProfile|execution reverted/i.test(msg)) return null;
    throw err;
  }
  if (!res || res === '0x') return null;
  try {
    const v = decodeFunctionResult({ abi: dataResolverAbi, functionName: 'data', data: res });
    return !v || v === '0x' ? null : v;
  } catch {
    return null;
  }
}

/**
 * PolicyRegistry backed by ENS text/addr records on agent names.
 *
 * Read path fails closed: RPC error, missing record, malformed value, or a cache
 * entry that expired and could not be refreshed → `null`, and the executor refuses.
 * Writes go to the resolver the name resolves through (looked up per write, never
 * cached, per https://docs.ens.domains/web/ensv2-readiness); the resolver's own
 * role check (ENSv2 Enhanced Access Control) is the authority on who may write.
 */
export class EnsPolicyRegistry implements PolicyRegistry {
  readonly parentName: string;
  readonly client: ReadClient;
  private readonly sender?: TxSender;
  private readonly ttl: number;
  private readonly now: () => number;
  private readonly onError?: (role: AgentRole, err: unknown) => void;
  private cache = new Map<AgentRole, ResolvedAgent>();
  private inflight = new Map<AgentRole, Promise<ResolvedAgent | null>>();
  /** last read error per role, for diagnostics (never contains secrets) */
  readonly lastError = new Map<AgentRole, string>();

  constructor(o: EnsPolicyRegistryOptions) {
    this.parentName = normalize(o.parentName);
    if (!this.parentName.includes('.')) throw new Error(`parentName must be a full name like ballast.eth`);
    this.client = o.client;
    this.sender = o.sender ?? (o.wallet ? eoaSender(o.client, o.wallet) : undefined);
    this.ttl = o.cacheTtlMs ?? 10_000;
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

  async get(role: AgentRole, opts: { fresh?: boolean } = {}): Promise<AgentPolicy | null> {
    return (await this.resolve(role, opts))?.policy ?? null;
  }

  /** Full agent record (policy + signing address). null = refuse. */
  async resolve(role: AgentRole, opts: { fresh?: boolean } = {}): Promise<ResolvedAgent | null> {
    const hit = this.cache.get(role);
    if (!opts.fresh && hit && this.now() - hit.fetchedAt < this.ttl) return hit;
    if (!opts.fresh) {
      const pending = this.inflight.get(role);
      if (pending) return pending;
    }
    // Expired or missing: must refetch. A stale entry is never served (fail closed).
    this.cache.delete(role);
    this.lastError.delete(role);
    const p = (async () => {
      try {
        const fresh = await this.fetch(role);
        if (fresh) this.cache.set(role, fresh);
        return fresh;
      } catch (err) {
        this.lastError.set(role, err instanceof Error ? err.message.split('\n')[0]! : String(err));
        this.onError?.(role, err);
        return null;
      } finally {
        this.inflight.delete(role);
      }
    })();
    this.inflight.set(role, p);
    return p;
  }

  /** Reads full ENSIP-5/26/28 profile and verifies listed Hedera testnet account proofs. */
  async resolveProfile(
    role: AgentRole,
    opts: { fresh?: boolean; nowSec?: bigint; recordsChainId?: number } = {},
  ): Promise<AgentProfileView | null> {
    const base = await this.resolve(role, { fresh: opts.fresh });
    if (!base) return null;
    const ens = base.ens;
    const [manager, description, url, agentContext, webEp, mcpEp, a2aEp, chainsHex, hederaListHex] = await Promise.all([
      getEnsText(this.client, { name: ens, key: KEYS.manager }).catch(() => null),
      getEnsText(this.client, { name: ens, key: KEYS.description }).catch(() => null),
      getEnsText(this.client, { name: ens, key: KEYS.url }).catch(() => null),
      getEnsText(this.client, { name: ens, key: KEYS.agentContext }).catch(() => null),
      getEnsText(this.client, { name: ens, key: agentEndpointKey('web') }).catch(() => null),
      getEnsText(this.client, { name: ens, key: agentEndpointKey('mcp') }).catch(() => null),
      getEnsText(this.client, { name: ens, key: agentEndpointKey('a2a') }).catch(() => null),
      readEnsData(this.client, ens, ACCOUNTS_CHAINS_KEY).catch(() => null),
      readEnsData(this.client, ens, accountsKey(HEDERA_CHAIN_ID.testnet)).catch(() => null),
    ]);
    const endpoints: AgentProfileView['endpoints'] = {};
    if (webEp) endpoints.web = webEp;
    if (mcpEp) endpoints.mcp = mcpEp;
    if (a2aEp) endpoints.a2a = a2aEp;

    const ownedAccountChains = chainsHex ? decodeAccountsChains(chainsHex) : [];
    const accounts = hederaListHex ? decodeAccountsList(hederaListHex) : [];
    const recordsChainId = opts.recordsChainId ?? this.client.chain?.id ?? 11155111;
    const nowSec = opts.nowSec ?? BigInt(Math.floor(this.now() / 1000));
    const node = namehash(ens);
    const hederaAccounts = await Promise.all(
      accounts.map(async (account) => {
        const proof = await readEnsData(this.client, ens, accountProofKey(HEDERA_CHAIN_ID.testnet, account)).catch(() => null);
        const verified = proof
          ? await verifyAccountProof({
              recordsChainId, node, accountChainId: HEDERA_CHAIN_ID.testnet, account, proof, nowSec,
            })
          : false;
        return { account, verified };
      }),
    );

    return {
      ...base,
      manager: manager || null,
      description: description || null,
      url: url || null,
      agentContext: agentContext || null,
      endpoints,
      ownedAccountChains,
      hederaAccounts,
    };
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

  /** Manager-only ("fire"): status → revoked. Writes only status + updatedAt, so it never depends on a read. */
  async revoke(role: AgentRole): Promise<string> {
    return this.writeRecords(role, { texts: { [KEYS.status]: 'revoked', [KEYS.updatedAt]: new Date(this.now()).toISOString() } });
  }

  /** Manager-only ("hire"): status → active. */
  async reinstate(role: AgentRole): Promise<string> {
    return this.writeRecords(role, { texts: { [KEYS.status]: 'active', [KEYS.updatedAt]: new Date(this.now()).toISOString() } });
  }

  /** Manager-only: policy plus optional ENSIP-5/26 text and ENSIP-28 account data, in one transaction. */
  async writeAgent(input: AgentWriteInput): Promise<string> {
    const { policy } = input;
    const ens = this.ensName(policy.role);
    if (normalize(policy.ens) !== ens) {
      throw new Error(`policy.ens ${policy.ens} does not match ${ens} (parent ${this.parentName})`);
    }
    return this.writeRecords(policy.role, agentRecords(input, this.requireSender().address));
  }

  /** Records for a role in one multicall on the resolver that serves the name. */
  async writeRecords(role: AgentRole, r: RecordSet): Promise<Hash> {
    const sender = this.requireSender();
    const resolver = await this.resolverFor(role);
    const name = this.ensName(role);
    await assertMayWrite(this.client, resolver, sender.address, name, r);
    const { hash } = await sender.send({
      to: resolver,
      data: encodeMulticall(encodeRecordCalls(name, r)),
      label: `${name}: write ${Object.keys(r.texts ?? {}).join(', ')}`,
    });
    this.invalidate(role);
    return hash;
  }

  /** Exposed for tests and dry runs. */
  buildCalls(role: AgentRole, texts: Record<string, string>, address?: Address): Hex[] {
    return encodeRecordCalls(this.ensName(role), { texts, address });
  }

  /** The resolver that serves `<role>.<parent>` (its own, or the parent's by wildcard). */
  async resolverFor(role: AgentRole): Promise<Address> {
    const r = await getEnsResolver(this.client, { name: this.ensName(role) });
    if (!r || /^0x0{40}$/i.test(r)) throw new Error(`no resolver set for ${this.ensName(role)} or its parent`);
    return r;
  }

  private requireSender(): TxSender {
    if (!this.sender) throw new Error('EnsPolicyRegistry is read-only: no manager wallet configured');
    return this.sender;
  }

  /** True iff `signature` over `message` was made by the address `<role>.<parent>` resolves to, and the agent is active. */
  async verifyRoleSignature(role: AgentRole, message: string, signature: Hex, opts: { fresh?: boolean } = { fresh: true }): Promise<boolean> {
    const agent = await this.resolve(role, { fresh: opts.fresh ?? true });
    if (!agent || agent.policy.status !== 'active') return false;
    return safeVerify(this.client, agent.address, message, signature);
  }
}

async function safeVerify(client: ReadClient, address: Address, message: string, signature: Hex): Promise<boolean> {
  try {
    return await verifyMessage(client, { address, message, signature });
  } catch {
    return false;
  }
}

/**
 * Verify that `signature` over `message` (EIP-191 personal_sign or ERC-1271) was made by the
 * address `ensName` currently resolves to. Any error or missing addr → false.
 * This checks identity only; use `EnsPolicyRegistry.verifyRoleSignature` to also require `active`.
 */
export async function verifyAgentSignature(client: ReadClient, ensName: string, message: string, signature: Hex): Promise<boolean> {
  try {
    const address = await getEnsAddress(client, { name: normalize(ensName) });
    if (!address) return false;
    return await safeVerify(client, address, message, signature);
  } catch {
    return false;
  }
}
