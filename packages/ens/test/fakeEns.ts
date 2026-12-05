/**
 * In-memory Sepolia ENS behind a viem `custom` transport. It answers the JSON-RPC
 * calls viem actually makes: UniversalResolver `resolveWithGateways` / `findResolver`,
 * resolver `multicall` (simulate via eth_call, write via eth_sendTransaction), and receipts.
 * Writes are applied only for `authorised` senders, mirroring PermissionedResolver roles.
 */
import {
  type Account,
  type Address,
  type Chain,
  type Client,
  type Transport,
  type Hex,
  createPublicClient,
  createWalletClient,
  custom,
  decodeFunctionData,
  encodeAbiParameters,
  encodeErrorResult,
  encodeFunctionResult,
  hexToBytes,
  keccak256,
  toHex,
} from 'viem';
import { sepolia } from 'viem/chains';
import { namehash } from 'viem/ens';
import { permissionedResolverAbi } from '../src/abi.js';
import { permissionedResolverAdminAbi } from '../src/v2.js';

const UR = sepolia.contracts.ensUniversalResolver.address.toLowerCase();
export const RESOLVER: Address = '0x1111111111111111111111111111111111111111';

const urAbi = [
  {
    type: 'function', name: 'resolveWithGateways', stateMutability: 'view',
    inputs: [{ name: 'name', type: 'bytes' }, { name: 'data', type: 'bytes' }, { name: 'gateways', type: 'string[]' }],
    outputs: [{ type: 'bytes' }, { type: 'address' }],
  },
  {
    type: 'function', name: 'findResolver', stateMutability: 'view',
    inputs: [{ type: 'bytes' }], outputs: [{ type: 'address' }, { type: 'bytes32' }, { type: 'uint256' }],
  },
  { type: 'error', name: 'ResolverNotFound', inputs: [{ name: 'name', type: 'bytes' }] },
] as const;

const recordAbi = [
  { type: 'function', name: 'text', stateMutability: 'view', inputs: [{ type: 'bytes32' }, { type: 'string' }], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'addr', stateMutability: 'view', inputs: [{ type: 'bytes32' }], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'addr', stateMutability: 'view', inputs: [{ type: 'bytes32' }, { type: 'uint256' }], outputs: [{ type: 'bytes' }] },
  { type: 'function', name: 'data', stateMutability: 'view', inputs: [{ type: 'bytes32' }, { type: 'string' }], outputs: [{ type: 'bytes' }] },
] as const;

const unauthorisedAbi = [{ type: 'error', name: 'Unauthorised', inputs: [] }] as const;
const resolverReadAbi = [...permissionedResolverAdminAbi, ...permissionedResolverAbi] as const;

/** DNS wire format → dotted name */
function dnsDecode(hex: Hex): string {
  const b = hexToBytes(hex);
  const labels: string[] = [];
  let i = 0;
  while (i < b.length && b[i] !== 0) {
    const len = b[i]!;
    labels.push(new TextDecoder().decode(b.slice(i + 1, i + 1 + len)));
    i += len + 1;
  }
  return labels.join('.');
}

class RpcError extends Error {
  constructor(public code: number, message: string, public data?: Hex) { super(message); }
}

export class FakeEns {
  /** node → records */
  texts = new Map<Hex, Map<string, string>>();
  addrs = new Map<Hex, Address>();
  data = new Map<Hex, Map<string, Hex>>();
  authorised = new Set<string>();
  /** successful hasRootRoles reads (false is a read, not a revert) */
  roleReads: { account: string; allowed: boolean }[] = [];
  /** force the role view to revert, to prove we still do not send */
  roleReadReverts = false;
  /** parent names that have RESOLVER set */
  parents = new Set<string>();
  /** when set, every request fails like a dead RPC */
  down = false;
  txs: { from: string; to: string; data: Hex; hash: Hex }[] = [];
  calls: string[] = [];

  constructor(parent: string, manager: Address) {
    this.parents.add(parent);
    this.authorised.add(manager.toLowerCase());
  }

  setText(name: string, key: string, value: string) {
    const node = namehash(name);
    if (!this.texts.has(node)) this.texts.set(node, new Map());
    this.texts.get(node)!.set(key, value);
  }
  setAddr(name: string, a: Address) { this.addrs.set(namehash(name), a); }

  private hasResolver(name: string) {
    // wildcard: any name at or under a configured parent
    return [...this.parents].some((p) => name === p || name.endsWith(`.${p}`));
  }

  private applyMulticall(from: string, data: Hex, apply: boolean): Hex {
    if (!this.authorised.has(from.toLowerCase())) {
      throw new RpcError(3, 'execution reverted', encodeErrorResult({ abi: unauthorisedAbi, errorName: 'Unauthorised' }));
    }
    const { functionName, args } = decodeFunctionData({ abi: permissionedResolverAbi, data });
    if (functionName !== 'multicall') throw new RpcError(3, 'execution reverted', '0x');
    if (apply) {
      for (const call of args[0]) {
        const inner = decodeFunctionData({ abi: permissionedResolverAbi, data: call });
        if (inner.functionName === 'setText') {
          const [name, key, value] = inner.args;
          this.setText(dnsDecode(name), key, value);
        } else if (inner.functionName === 'setAddress') {
          const [name, coin, bytes] = inner.args;
          if (coin !== 60n) throw new Error('fake only supports coinType 60');
          this.setAddr(dnsDecode(name), bytes as Address);
        } else if (inner.functionName === 'setData') {
          const [name, key, value] = inner.args;
          const node = namehash(dnsDecode(name));
          if (!this.data.has(node)) this.data.set(node, new Map());
          this.data.get(node)!.set(key, value);
        }
      }
    }
    return encodeFunctionResult({ abi: permissionedResolverAbi, functionName: 'multicall', result: args[0].map(() => '0x' as Hex) });
  }

  private ethCall(tx: { to: string; data: Hex; from?: string }): Hex {
    const to = tx.to.toLowerCase();
    if (to === RESOLVER.toLowerCase()) {
      const decoded = decodeFunctionData({ abi: resolverReadAbi, data: tx.data });
      if (decoded.functionName === 'hasRootRoles' || decoded.functionName === 'hasRoles') {
        if (this.roleReadReverts) throw new RpcError(-32603, 'role read unavailable');
        const account = (decoded.functionName === 'hasRootRoles' ? decoded.args[1] : decoded.args[2]).toLowerCase();
        const allowed = this.authorised.has(account);
        this.roleReads.push({ account, allowed });
        if (decoded.functionName === 'hasRootRoles') {
          return encodeFunctionResult({ abi: permissionedResolverAdminAbi, functionName: 'hasRootRoles', result: allowed });
        }
        return encodeFunctionResult({ abi: permissionedResolverAdminAbi, functionName: 'hasRoles', result: allowed });
      }
      return this.applyMulticall(tx.from ?? '0x0', tx.data, false);
    }
    if (to !== UR) throw new RpcError(3, 'execution reverted', '0x');
    const { functionName, args } = decodeFunctionData({ abi: urAbi, data: tx.data });
    const name = dnsDecode(args[0]);
    if (!this.hasResolver(name)) {
      throw new RpcError(3, 'execution reverted', encodeErrorResult({ abi: urAbi, errorName: 'ResolverNotFound', args: [args[0]] }));
    }
    if (functionName === 'findResolver') {
      return encodeFunctionResult({ abi: urAbi, functionName: 'findResolver', result: [RESOLVER, namehash(name), 0n] });
    }
    const inner = decodeFunctionData({ abi: recordAbi, data: args[1] });
    let out: Hex;
    const node = inner.args[0];
    if (inner.functionName === 'text') {
      const v = this.texts.get(node)?.get(inner.args[1] as string) ?? '';
      out = encodeAbiParameters([{ type: 'string' }], [v]);
    } else if (inner.functionName === 'data') {
      const v = this.data.get(node)?.get(inner.args[1] as string) ?? '0x';
      out = encodeAbiParameters([{ type: 'bytes' }], [v]);
    } else if (inner.args.length === 1) {
      out = encodeAbiParameters([{ type: 'address' }], [this.addrs.get(node) ?? '0x0000000000000000000000000000000000000000']);
    } else {
      const a = this.addrs.get(node);
      out = encodeAbiParameters([{ type: 'bytes' }], [a ?? '0x']);
    }
    return encodeFunctionResult({ abi: urAbi, functionName: 'resolveWithGateways', result: [out, RESOLVER] });
  }

  request = async ({ method, params }: { method: string; params?: any }): Promise<unknown> => {
    this.calls.push(method);
    if (this.down) throw new RpcError(-32603, 'upstream RPC unavailable');
    switch (method) {
      case 'eth_chainId': return toHex(sepolia.id);
      case 'eth_blockNumber': return '0x100';
      case 'eth_call': return this.ethCall(params[0]);
      case 'eth_estimateGas': return '0x30000';
      case 'eth_sendTransaction': {
        const tx = params[0];
        this.applyMulticall(tx.from, tx.data, true);
        const hash = keccak256(toHex(`tx${this.txs.length}`));
        this.txs.push({ from: tx.from, to: tx.to, data: tx.data, hash });
        return hash;
      }
      case 'eth_getTransactionReceipt': {
        const t = this.txs.find((x) => x.hash === params[0]);
        if (!t) return null;
        return {
          transactionHash: t.hash, status: '0x1', blockNumber: '0x100', blockHash: keccak256('0x01'),
          from: t.from, to: t.to, logs: [], gasUsed: '0x1', cumulativeGasUsed: '0x1', effectiveGasPrice: '0x1',
          transactionIndex: '0x0', type: '0x2', contractAddress: null, logsBloom: `0x${'0'.repeat(512)}`,
        };
      }
      case 'eth_getTransactionByHash': return null;
      default: throw new RpcError(-32601, `fake: unsupported ${method}`);
    }
  };

  clients(manager: Address): { client: Client<Transport, Chain>; wallet: Client<Transport, Chain, Account> } {
    const transport = custom({ request: this.request }, { retryCount: 0 });
    return {
      client: createPublicClient({ chain: sepolia, transport, pollingInterval: 5 }),
      wallet: createWalletClient({ chain: sepolia, transport, account: manager }),
    };
  }
}
