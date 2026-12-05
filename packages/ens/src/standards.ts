/**
 * Encoders for the agent-related ENSIPs (see FACTS.md §5, §7).
 *  - ERC-7930 interoperable addresses (used by ENSIP-25 and ENSIP-31)
 *  - ENSIP-28 name-owned accounts (listing + EIP-712 consent proofs)
 *  - ENSIP-31 payment preferences
 *  - ENSIP-25 agent-registration key
 */
import {
  type Address,
  type Hex,
  concatHex,
  decodeAbiParameters,
  encodeAbiParameters,
  getAddress,
  numberToHex,
  recoverTypedDataAddress,
  size,
} from 'viem';

/**
 * ERC-7930 v1 for an EVM chain: 0x0001 | chainType 0x0000 | refLen | chainRef | addrLen | addr.
 * chainRef = chain id as minimal big-endian bytes; matches every example in ERC-7930,
 * ENSIP-25 and ENSIP-31 (chain 1 → `01`, Base 8453 → `2105`). `address` omitted = chain identifier.
 */
export function erc7930(chainId: number | bigint, address?: Address): Hex {
  const id = BigInt(chainId);
  if (id <= 0n) throw new Error('chainId must be positive');
  const ref = numberToHex(id);
  const refHex: Hex = ref.length % 2 ? `0x0${ref.slice(2)}` : ref;
  const refLen = numberToHex(size(refHex), { size: 1 });
  const addr = address ? getAddress(address).toLowerCase() as Hex : undefined;
  return concatHex(['0x0001', '0x0000', refLen, refHex, numberToHex(addr ? 20 : 0, { size: 1 }), ...(addr ? [addr] : [])]);
}

/** ENSIP-25 text key linking a name to an ERC-8004 registry entry. Value SHOULD be "1". */
export function agentRegistrationKey(registryChainId: number, registry: Address, agentId: bigint | string): string {
  const id = String(agentId);
  if (/[[\]]/.test(id)) throw new Error('agentId must not contain [ or ]');
  return `agent-registration[${erc7930(registryChainId, registry)}][${id}]`;
}

/** ENSIP-31 `payment-preference` value: concatenated ERC-7930 entries, most preferred first. */
export function paymentPreference(entries: { chainId: number; token?: Address }[]): Hex {
  if (entries.length === 0) return '0x';
  return concatHex(entries.map((e) => erc7930(e.chainId, e.token)));
}

// ---------------- ENSIP-28 ----------------

/** ENSIP-26 text keys. https://docs.ens.domains/ensip/26 */
export const AGENT_CONTEXT_KEY = 'agent-context';
export const AGENT_ENDPOINT_PROTOCOLS = ['mcp', 'a2a', 'web'] as const;
export type AgentEndpointProtocol = (typeof AGENT_ENDPOINT_PROTOCOLS)[number];

export function isAgentEndpointProtocol(x: string): x is AgentEndpointProtocol {
  return (AGENT_ENDPOINT_PROTOCOLS as readonly string[]).includes(x);
}

export function agentEndpointKey(protocol: AgentEndpointProtocol): string {
  return `agent-endpoint[${protocol}]`;
}

/** ENSIP-26: endpoint values MUST be URLs, including `ipfs://`. */
export function agentEndpointUrl(value: string): string {
  if (!/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(value)) {
    throw new Error(`agent-endpoint value must be a URL, got ${value}`);
  }
  return value;
}

export function agentProfileTexts(p: {
  description?: string;
  url?: string;
  agentContext?: string;
  endpoints?: Partial<Record<AgentEndpointProtocol, string>>;
}): Record<string, string> {
  const texts: Record<string, string> = {};
  if (p.description !== undefined) texts.description = p.description;
  if (p.url !== undefined) texts.url = p.url;
  if (p.agentContext !== undefined) texts[AGENT_CONTEXT_KEY] = p.agentContext;
  if (p.endpoints) {
    for (const [protocol, value] of Object.entries(p.endpoints)) {
      if (value === undefined) continue;
      if (!isAgentEndpointProtocol(protocol)) throw new Error(`unsupported agent endpoint protocol: ${protocol}`);
      texts[agentEndpointKey(protocol)] = agentEndpointUrl(value);
    }
  }
  return texts;
}

export const accountsKey = (chainId: number) => `accounts[${chainId}]`;
export const accountProofKey = (chainId: number, account: Address) => `accounts[${chainId}][${getAddress(account).toLowerCase()}]`;
/** Optional chain index from ENSIP-28. */
export const ACCOUNTS_CHAINS_KEY = 'accounts-chains';

export function encodeAccountsChains(chainIds: readonly number[]): Hex {
  return encodeAbiParameters(
    chainIds.map(() => ({ type: 'uint256' as const })),
    chainIds.map((id) => {
      if (!Number.isInteger(id) || id <= 0) throw new Error(`chain id must be a positive integer, got ${id}`);
      return BigInt(id);
    }),
  );
}

export function decodeAccountsChains(data: Hex): number[] {
  if (data === '0x') return [];
  const n = (data.length - 2) / 64;
  if (!Number.isInteger(n)) throw new Error('accounts-chains is not a sequence of 32-byte words');
  const vals = decodeAbiParameters(Array.from({ length: n }, () => ({ type: 'uint256' as const })), data) as bigint[];
  return vals.map((v) => Number(v));
}

export function encodeAccountsList(accounts: Address[]): Hex {
  return encodeAbiParameters(accounts.map(() => ({ type: 'address' as const })), accounts.map((a) => getAddress(a)));
}

export function decodeAccountsList(data: Hex): Address[] {
  if (data === '0x') return [];
  const n = (data.length - 2) / 64;
  if (!Number.isInteger(n)) throw new Error('accounts list is not a sequence of 32-byte words');
  return decodeAbiParameters(Array.from({ length: n }, () => ({ type: 'address' as const })), data) as Address[];
}

export function encodeAccountProof(expiresAt: bigint, signature: Hex): Hex {
  return encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], [expiresAt, signature]);
}

export function decodeAccountProof(data: Hex): { expiresAt: bigint; signature: Hex } {
  const [expiresAt, signature] = decodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], data);
  return { expiresAt, signature };
}

/** EIP-712 typed data the listed account signs (https://docs.ens.domains/ensip/28). */
export function consentTypedData(p: { recordsChainId: number; node: Hex; accountChainId: number; account: Address; expiresAt: bigint }) {
  return {
    domain: { name: 'ENS Name Owned Accounts', version: '1', chainId: p.recordsChainId },
    types: {
      Consent: [
        { name: 'node', type: 'bytes32' },
        { name: 'accountChainId', type: 'uint256' },
        { name: 'account', type: 'address' },
        { name: 'expiresAt', type: 'uint256' },
      ],
    },
    primaryType: 'Consent' as const,
    message: { node: p.node, accountChainId: BigInt(p.accountChainId), account: p.account, expiresAt: p.expiresAt },
  };
}

const TWO_YEARS_SEC = 2n * 366n * 24n * 3600n;

/**
 * Verify an ENSIP-28 proof for an EOA-style account (ecrecover). Contract accounts need
 * ERC-1271 on the account's own chain, which this helper does not do: it returns false.
 */
export async function verifyAccountProof(p: {
  recordsChainId: number; node: Hex; accountChainId: number; account: Address; proof: Hex; nowSec: bigint;
}): Promise<boolean> {
  try {
    const { expiresAt, signature } = decodeAccountProof(p.proof);
    if (expiresAt === 0n || expiresAt <= p.nowSec || expiresAt > p.nowSec + TWO_YEARS_SEC) return false;
    if (signature === '0x') return false;
    const signer = await recoverTypedDataAddress({ ...consentTypedData({ ...p, expiresAt }), signature });
    return signer.toLowerCase() === p.account.toLowerCase();
  } catch {
    return false;
  }
}

export interface OwnedAccountInput {
  chainId: number;
  account: Address;
  expiresAt: bigint;
  signature: Hex;
}

/** ENSIP-28 data records for one name: the list, each proof, and `accounts-chains`. */
export function ownedAccountData(listings: readonly OwnedAccountInput[]): Record<string, Hex> {
  if (listings.length === 0) return {};
  const byChain = new Map<number, Map<string, OwnedAccountInput>>();
  for (const item of listings) {
    if (!Number.isInteger(item.chainId) || item.chainId <= 0) throw new Error(`chain id must be a positive integer, got ${item.chainId}`);
    if (item.expiresAt === 0n) throw new Error('ENSIP-28 expiresAt must be non-zero');
    if (item.signature === '0x') throw new Error('ENSIP-28 signature must not be empty');
    const addr = getAddress(item.account);
    const group = byChain.get(item.chainId) ?? new Map<string, OwnedAccountInput>();
    group.set(addr.toLowerCase(), { ...item, account: addr });
    byChain.set(item.chainId, group);
  }
  const data: Record<string, Hex> = {};
  const chainIds = [...byChain.keys()].sort((a, b) => a - b);
  for (const chainId of chainIds) {
    const items = [...byChain.get(chainId)!.values()];
    data[accountsKey(chainId)] = encodeAccountsList(items.map((i) => i.account));
    for (const item of items) {
      data[accountProofKey(chainId, item.account)] = encodeAccountProof(item.expiresAt, item.signature);
    }
  }
  data[ACCOUNTS_CHAINS_KEY] = encodeAccountsChains(chainIds);
  return data;
}

// ---------------- Hedera helpers ----------------

/**
 * Chain ids from https://docs.hedera.com/evm/development/json-rpc (Hashio table).
 * Ballast is testnet-only; mainnet is listed so a caller cannot mix the numbers up.
 */
export const HEDERA_CHAIN_ID = { mainnet: 295, testnet: 296, previewnet: 297 } as const;

/**
 * Hedera long-zero (hex-encoded shard.realm.num): 4-byte shard, 8-byte realm, 8-byte num.
 * Same layout as `0.0.19264` → `0x…4b40` in packages/hedera/FACTS.md.
 * This is not the ECDSA "EVM address from public key"; ecrecover will not match it.
 */
export function hederaLongZero(id: string): Address {
  const m = id.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!m) throw new Error(`not a Hedera id: ${id}`);
  const [shard, realm, num] = [BigInt(m[1]!), BigInt(m[2]!), BigInt(m[3]!)];
  return getAddress(concatHex([numberToHex(shard, { size: 4 }), numberToHex(realm, { size: 8 }), numberToHex(num, { size: 8 })]));
}

/**
 * ENSIP-28 listing for a Hedera account on testnet (chain 296) unless `network` says otherwise.
 * Pass `evmAddress` (the account's ECDSA EVM address) when the proof is an ecrecover signature.
 * Omit it only to list the long-zero entity id; that form does not verify by ecrecover.
 */
export function hederaOwnedAccount(p: {
  id: string;
  expiresAt: bigint;
  signature: Hex;
  evmAddress?: Address;
  network?: keyof typeof HEDERA_CHAIN_ID;
}): OwnedAccountInput {
  return {
    chainId: HEDERA_CHAIN_ID[p.network ?? 'testnet'],
    account: p.evmAddress ? getAddress(p.evmAddress) : hederaLongZero(p.id),
    expiresAt: p.expiresAt,
    signature: p.signature,
  };
}
