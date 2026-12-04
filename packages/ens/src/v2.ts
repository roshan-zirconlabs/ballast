/**
 * ENSv2 contracts used to manage the agent fleet as a subtree of the parent name.
 * Every address, signature and constant here is from FACTS.md (official ENS docs and
 * github.com/ensdomains/contracts-v2 @ 07e55a056f5b6a9c90119f501bdd05714e67dddd).
 * Addresses can be overridden by env so nothing is locked to one deployment.
 */
import type { Address } from 'viem';

/** https://docs.ens.domains/learn/deployments — "Sepolia (ENSv2)" */
export const SEPOLIA_V2 = {
  ethRegistry: '0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4',
  verifiableFactory: '0xda70306c98e97ece36f997a21368e53298572991',
  userRegistryImpl: '0x9bd8a88719068d09ecee662f36c0e3856708366a',
  permissionedResolverImpl: '0x115eb53f0c60696633855f90b138178fb40b2b2c',
} as const satisfies Record<string, Address>;

/** ERC-8004 IdentityRegistry on Ethereum Sepolia, https://github.com/erc-8004/erc-8004-contracts */
export const ERC8004_IDENTITY_REGISTRY_SEPOLIA: Address = '0x8004A818BFB912233c491871b3d84c89A494BD9e';

/** EACBaseRolesLib.ALL_ROLES (regular + admin nybbles) */
export const ALL_ROLES = 0x1111111111111111111111111111111111111111111111111111111111111111n;
const admin = (r: bigint) => r << 128n;

/** https://docs.ens.domains/ensv2/permissioned-registry */
export const REGISTRY_ROLES = {
  REGISTRAR: 1n << 0n,
  UNREGISTER: 1n << 12n,
  RENEW: 1n << 16n,
  SET_SUBREGISTRY: 1n << 20n,
  SET_RESOLVER: 1n << 24n,
} as const;

/** Roles the manager keeps on each registered agent name (it also holds root ALL_ROLES on the UserRegistry). */
export const SUBNAME_OWNER_ROLES =
  REGISTRY_ROLES.SET_RESOLVER | admin(REGISTRY_ROLES.SET_RESOLVER) |
  REGISTRY_ROLES.UNREGISTER | admin(REGISTRY_ROLES.UNREGISTER) |
  REGISTRY_ROLES.RENEW | admin(REGISTRY_ROLES.RENEW);

/** https://docs.ens.domains/ensv2/permissioned-resolver */
export const RESOLVER_ROLES = {
  SET_ADDRESS: 1n << 0n,
  SET_TEXT: 1n << 4n,
  SET_DATA: 1n << 24n,
} as const;

const grantTuple = {
  type: 'tuple[]',
  name: 'grants',
  components: [
    { name: 'account', type: 'address' },
    { name: 'roleBitmap', type: 'uint256' },
  ],
} as const;

/** https://docs.ens.domains/ensv2/verifiable-factory */
export const verifiableFactoryAbi = [
  {
    type: 'function', name: 'deployProxy', stateMutability: 'nonpayable',
    inputs: [{ name: 'implementation', type: 'address' }, { name: 'salt', type: 'uint256' }, { name: 'data', type: 'bytes' }],
    outputs: [{ name: 'proxy', type: 'address' }],
  },
  {
    type: 'event', name: 'ProxyDeployed',
    inputs: [
      { name: 'sender', type: 'address', indexed: true },
      { name: 'proxyAddress', type: 'address', indexed: true },
      { name: 'salt', type: 'uint256', indexed: false },
      { name: 'implementation', type: 'address', indexed: false },
    ],
  },
] as const;

/** UserRegistry.initialize + PermissionedRegistry (ETHRegistry and UserRegistry share it). */
export const permissionedRegistryAbi = [
  { type: 'function', name: 'initialize', stateMutability: 'nonpayable', inputs: [grantTuple], outputs: [] },
  {
    type: 'function', name: 'register', stateMutability: 'nonpayable',
    inputs: [
      { name: 'label', type: 'string' }, { name: 'owner', type: 'address' }, { name: 'registry', type: 'address' },
      { name: 'resolver', type: 'address' }, { name: 'roleBitmap', type: 'uint256' }, { name: 'expiry', type: 'uint64' },
    ],
    outputs: [{ type: 'uint256' }],
  },
  { type: 'function', name: 'unregister', stateMutability: 'nonpayable', inputs: [{ name: 'anyId', type: 'uint256' }], outputs: [] },
  {
    type: 'function', name: 'setSubregistry', stateMutability: 'nonpayable',
    inputs: [{ name: 'anyId', type: 'uint256' }, { name: 'registry', type: 'address' }], outputs: [],
  },
  { type: 'function', name: 'getSubregistry', stateMutability: 'view', inputs: [{ name: 'label', type: 'string' }], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'getResolver', stateMutability: 'view', inputs: [{ name: 'label', type: 'string' }], outputs: [{ type: 'address' }] },
  {
    type: 'function', name: 'hasRoles', stateMutability: 'view',
    inputs: [{ name: 'anyId', type: 'uint256' }, { name: 'roleBitmap', type: 'uint256' }, { name: 'account', type: 'address' }],
    outputs: [{ type: 'bool' }],
  },
] as const;

/** PermissionedResolver initialize + EAC grants (setters live in abi.ts). */
export const permissionedResolverAdminAbi = [
  {
    type: 'function', name: 'initialize', stateMutability: 'nonpayable',
    inputs: [grantTuple, { name: 'calls', type: 'bytes[]' }], outputs: [],
  },
  {
    type: 'function', name: 'grantSetterRoles', stateMutability: 'nonpayable',
    inputs: [{ name: 'setter', type: 'bytes' }, { name: 'account', type: 'address' }], outputs: [{ type: 'bool' }],
  },
  {
    type: 'function', name: 'hasRoles', stateMutability: 'view',
    inputs: [{ name: 'resource', type: 'uint256' }, { name: 'roleBitmap', type: 'uint256' }, { name: 'account', type: 'address' }],
    outputs: [{ type: 'bool' }],
  },
  {
    type: 'function', name: 'hasRootRoles', stateMutability: 'view',
    inputs: [{ name: 'roleBitmap', type: 'uint256' }, { name: 'account', type: 'address' }], outputs: [{ type: 'bool' }],
  },
] as const;

/** ERC-8004 IdentityRegistry, https://eips.ethereum.org/EIPS/eip-8004 */
export const erc8004IdentityAbi = [
  { type: 'function', name: 'register', stateMutability: 'nonpayable', inputs: [{ name: 'agentURI', type: 'string' }], outputs: [{ name: 'agentId', type: 'uint256' }] },
  {
    type: 'event', name: 'Registered',
    inputs: [
      { name: 'agentId', type: 'uint256', indexed: true },
      { name: 'agentURI', type: 'string', indexed: false },
      { name: 'owner', type: 'address', indexed: true },
    ],
  },
] as const;

/** ENSIP-24 read, https://docs.ens.domains/ensip/24 */
export const dataResolverAbi = [
  { type: 'function', name: 'data', stateMutability: 'view', inputs: [{ name: 'node', type: 'bytes32' }, { name: 'key', type: 'string' }], outputs: [{ type: 'bytes' }] },
] as const;
