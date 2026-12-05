/**
 * The agent fleet as an ENSv2 subtree of the parent name (FACTS.md §3b):
 *
 *   parent.eth ──setSubregistry──► UserRegistry (manager holds root roles)
 *                                     ├─ planner   → its own PermissionedResolver
 *                                     ├─ reader    → its own PermissionedResolver
 *                                     └─ …
 *
 * spawn = deploy a PermissionedResolver for the agent (manager = root admin; records
 * written in the same transaction via `initialize(grants, calls)`), register the label
 * in the UserRegistry, then delegate a few self-description keys to the agent's own key
 * with Enhanced Access Control (`grantSetterRoles`). The agent can update how to reach
 * it; it can never touch its policy, because it holds no role for `ballast.*` keys.
 *
 * prune = mark revoked, then `unregister` the label (burns the subname).
 */
import {
  type Address,
  type Chain,
  type Client,
  type Hex,
  type Transport,
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  parseEventLogs,
  stringToHex,
  toHex,
} from 'viem';
import { getBlock, readContract } from 'viem/actions';
import { namehash, normalize } from 'viem/ens';
import { permissionedResolverAbi } from './abi.js';
import { assertMayWrite, encodeMulticall, encodeRecordCalls, type RecordSet } from './registry.js';
import type { TxSender } from './tx.js';
import {
  ALL_ROLES,
  REGISTRY_ROLES,
  RESOLVER_ROLES,
  SEPOLIA_V2,
  SUBNAME_OWNER_ROLES,
  permissionedRegistryAbi,
  permissionedResolverAdminAbi,
  verifiableFactoryAbi,
} from './v2.js';

type ReadClient = Client<Transport, Chain | undefined>;
const ZERO = '0x0000000000000000000000000000000000000000';
const isZero = (a: string | null | undefined) => !a || /^0x0{40}$/i.test(a);

/** Same id the registry writes use (`keccak256` of the label). */
function labelAnyId(label: string): bigint {
  return BigInt(keccak256(toHex(label)));
}

export interface FleetContracts {
  ethRegistry: Address;
  verifiableFactory: Address;
  userRegistryImpl: Address;
  permissionedResolverImpl: Address;
}

export interface SpawnInput {
  label: string;
  records: RecordSet;
  /** agent key that may edit `delegateKeys` on its own resolver */
  agent?: Address;
  delegateKeys?: string[];
  /** subname lifetime (default 30 days) */
  durationSec?: number;
}

export interface SpawnResult {
  name: string;
  resolver: Address;
  txs: { label: string; hash: Hex }[];
  registered: boolean;
}

export class FleetManager {
  readonly parentName: string;
  readonly parentLabel: string;
  readonly contracts: FleetContracts;

  constructor(
    private readonly client: ReadClient,
    private readonly sender: TxSender,
    parentName: string,
    contracts: Partial<FleetContracts> = {},
    private readonly log: (s: string) => void = () => {},
  ) {
    this.parentName = normalize(parentName);
    const parts = this.parentName.split('.');
    if (parts.length !== 2 || parts[1] !== 'eth') throw new Error(`fleet parent must be a second-level .eth name, got ${this.parentName}`);
    this.parentLabel = parts[0]!;
    this.contracts = { ...SEPOLIA_V2, ...contracts };
  }

  private normLabel(raw: string): string {
    const label = normalize(raw.trim());
    if (!label || label.includes('.')) throw new Error(`expected single-label subname, got "${raw}"`);
    return label;
  }

  name(label: string) {
    return `${this.normLabel(label)}.${this.parentName}`;
  }

  /** UserRegistry attached to the parent, or null. */
  async subregistry(): Promise<Address | null> {
    const r = await readContract(this.client, {
      address: this.contracts.ethRegistry, abi: permissionedRegistryAbi, functionName: 'getSubregistry', args: [this.parentLabel],
    });
    return isZero(r) ? null : r;
  }

  /** Resolver registered for `label` in the subregistry, or null if not registered. */
  async agentResolver(label: string): Promise<Address | null> {
    const sub = await this.subregistry();
    if (!sub) return null;
    const r = await readContract(this.client, { address: sub, abi: permissionedRegistryAbi, functionName: 'getResolver', args: [this.normLabel(label)] });
    return isZero(r) ? null : r;
  }

  private salt(kind: string, name: string): bigint {
    // https://docs.ens.domains/ensv2/verifiable-factory: keccak256(abi.encode(keccak256(kind), namehash(name), version)).
    // version = current millisecond, so rapid re-spawns do not collide.
    const version = BigInt(Date.now());
    return BigInt(keccak256(encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }],
      [keccak256(stringToHex(kind)), namehash(name), version],
    )));
  }

  private async deployProxy(label: string, implementation: Address, salt: bigint, init: Hex) {
    const res = await this.sender.send({
      to: this.contracts.verifiableFactory,
      data: encodeFunctionData({ abi: verifiableFactoryAbi, functionName: 'deployProxy', args: [implementation, salt, init] }),
      label,
    });
    const ev = parseEventLogs({ abi: verifiableFactoryAbi, eventName: 'ProxyDeployed', logs: res.logs })
      .find((e) => e.args.implementation.toLowerCase() === implementation.toLowerCase());
    if (!ev) throw new Error(`${label}: no ProxyDeployed event in ${res.hash}`);
    return { proxy: ev.args.proxyAddress, hash: res.hash };
  }

  /** Deploy a UserRegistry for the parent and attach it, unless one is attached already. */
  async ensureSubregistry(): Promise<{ registry: Address; txs: { label: string; hash: Hex }[] }> {
    const existing = await this.subregistry();
    if (existing) return { registry: existing, txs: [] };
    const txs: { label: string; hash: Hex }[] = [];
    const init = encodeFunctionData({
      abi: permissionedRegistryAbi, functionName: 'initialize', args: [[{ account: this.sender.address, roleBitmap: ALL_ROLES }]],
    });
    const { proxy, hash } = await this.deployProxy(`${this.parentName}: deploy UserRegistry`, this.contracts.userRegistryImpl, this.salt('UserRegistry', this.parentName), init);
    txs.push({ label: 'deploy UserRegistry', hash });
    this.log(`UserRegistry ${proxy}`);
    await this.assertRegistryRole(this.contracts.ethRegistry, labelAnyId(this.parentLabel), REGISTRY_ROLES.SET_SUBREGISTRY, `${this.parentName}: setSubregistry`);
    const attach = await this.sender.send({
      to: this.contracts.ethRegistry,
      data: encodeFunctionData({ abi: permissionedRegistryAbi, functionName: 'setSubregistry', args: [labelAnyId(this.parentLabel), proxy] }),
      label: `${this.parentName}: setSubregistry`,
    });
    txs.push({ label: 'setSubregistry', hash: attach.hash });
    return { registry: proxy, txs };
  }

  /** Create (or update) an agent subname with its records and delegated keys. */
  async spawn(input: SpawnInput): Promise<SpawnResult> {
    const label = this.normLabel(input.label);
    const name = this.name(label);
    const { registry, txs } = await this.ensureSubregistry();
    const calls = encodeRecordCalls(name, input.records);
    let resolver = await this.agentResolver(label);
    let registered = false;
    if (resolver) {
      await assertMayWrite(this.client, resolver, this.sender.address, name, input.records);
      const r = await this.sender.send({ to: resolver, data: encodeMulticall(calls), label: `${name}: write records` });
      txs.push({ label: 'write records', hash: r.hash });
    } else {
      // One transaction: deploy the agent's resolver, make the manager its root admin, write records.
      const init = encodeFunctionData({
        abi: permissionedResolverAdminAbi, functionName: 'initialize', args: [[{ account: this.sender.address, roleBitmap: ALL_ROLES }], calls],
      });
      const d = await this.deployProxy(`${name}: deploy resolver + records`, this.contracts.permissionedResolverImpl, this.salt('PermissionedResolver', name), init);
      resolver = d.proxy;
      txs.push({ label: 'deploy resolver + records', hash: d.hash });
      const block = await getBlock(this.client);
      const expiry = block.timestamp + BigInt(input.durationSec ?? 30 * 24 * 3600);
      await this.assertRegistryRole(registry, 0n, REGISTRY_ROLES.REGISTRAR, `${name}: register subname`);
      const reg = await this.sender.send({
        to: registry,
        data: encodeFunctionData({
          abi: permissionedRegistryAbi, functionName: 'register',
          args: [label, this.sender.address, ZERO, resolver, SUBNAME_OWNER_ROLES, expiry],
        }),
        label: `${name}: register subname`,
      });
      txs.push({ label: 'register subname', hash: reg.hash });
      registered = true;
    }
    if (input.agent && input.delegateKeys?.length) {
      for (const key of input.delegateKeys) {
        if (!registered && (await this.canEditText(label, key, input.agent))) continue;
        // EAC setter-scoped grant: only the selector and the key matter (FACTS.md §4).
        const setter = encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'setText', args: ['0x', key, ''] });
        const g = await this.sender.send({
          to: resolver,
          data: encodeFunctionData({ abi: permissionedResolverAdminAbi, functionName: 'grantSetterRoles', args: [setter, input.agent] }),
          label: `${name}: delegate ${key}`,
        });
        txs.push({ label: `delegate ${key}`, hash: g.hash });
      }
    }
    return { name, resolver, txs, registered };
  }

  /** Read `hasRoles` and refuse before send. Root grants satisfy `anyId = 0`. */
  private async assertRegistryRole(registry: Address, anyId: bigint, role: bigint, action: string) {
    let allowed = false;
    try {
      allowed = await readContract(this.client, {
        address: registry, abi: permissionedRegistryAbi, functionName: 'hasRoles',
        args: [anyId, role, this.sender.address],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message.split('\n')[0] : String(err);
      throw new Error(`${action}: registry ${registry} refused the write from ${this.sender.address}: owner/manager read failed (${msg})`);
    }
    if (!allowed) {
      throw new Error(`${action}: registry ${registry} refused the write from ${this.sender.address}: account is not owner/manager`);
    }
  }

  /** Can `account` edit text `key` on this agent's resolver? (EAC `hasRoles` at keccak256(key)) */
  async canEditText(label: string, key: string, account: Address): Promise<boolean> {
    const resolver = await this.agentResolver(this.normLabel(label));
    if (!resolver) return false;
    return readContract(this.client, {
      address: resolver, abi: permissionedResolverAdminAbi, functionName: 'hasRoles',
      args: [BigInt(keccak256(stringToHex(key))), RESOLVER_ROLES.SET_TEXT, account],
    });
  }

  /** Revoke, then burn the subname. */
  async prune(rawLabel: string, revokedTexts: Record<string, string>): Promise<{ label: string; hash: Hex }[]> {
    const label = this.normLabel(rawLabel);
    const name = this.name(label);
    const sub = await this.subregistry();
    const resolver = await this.agentResolver(label);
    if (!sub || !resolver) throw new Error(`${name} is not registered`);
    const txs: { label: string; hash: Hex }[] = [];
    const revoked = { texts: revokedTexts };
    await assertMayWrite(this.client, resolver, this.sender.address, name, revoked);
    const r = await this.sender.send({ to: resolver, data: encodeMulticall(encodeRecordCalls(name, revoked)), label: `${name}: revoke` });
    txs.push({ label: 'revoke', hash: r.hash });
    const tokenId = labelAnyId(label);
    await this.assertRegistryRole(sub, tokenId, REGISTRY_ROLES.UNREGISTER, `${name}: unregister`);
    const u = await this.sender.send({
      to: sub,
      data: encodeFunctionData({ abi: permissionedRegistryAbi, functionName: 'unregister', args: [tokenId] }),
      label: `${name}: unregister`,
    });
    txs.push({ label: 'unregister', hash: u.hash });
    return txs;
  }
}
