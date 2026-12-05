# ENS facts used by `@ballast/ens`

Every fact below was read on 2026-12-04 from official ENS sources (docs.ens.domains or
github.com/ensdomains). **FACT** = stated by the source. **INFERENCE** = our reading of it,
which the live run must confirm. Nothing here comes from model memory.

## 1. Sepolia is on ENSv2

| Fact | Source |
|---|---|
| Sepolia has an "ENSv2" deployment that the ENS apps for Sepolia resolve through, and a "Legacy" (ENSv1) set that "still exist on Sepolia but are no longer in use". | https://docs.ens.domains/learn/deployments |
| ENSv1 `.eth` controllers: "new .eth registrations through the controllers on this page are permanently disabled". | https://docs.ens.domains/registry/eth |
| ENSv2 names are not wrapped; fuses are replaced by roles. ENSv2 Permissioned Resolver setters take a **DNS-encoded name** (`bytes`), not a namehash. Registration fees are paid in stablecoins, not ETH. | https://docs.ens.domains/web/ensv2-readiness |
| Read-only clients are unchanged: "If your application only reads ENS data, you're done!". Minimum viem `>= v2.35.0`. Test name `ur.integration-tests.eth` must resolve to `0x2222…2222`. | https://docs.ens.domains/web/ensv2-readiness |
| Look up a name's configured resolver at write time; do not cache it. | https://docs.ens.domains/web/ensv2-readiness |

### Sepolia ENSv2 addresses (https://docs.ens.domains/learn/deployments)

| Contract | Address |
|---|---|
| UpgradableUniversalResolverProxy | `0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe` |
| UniversalResolverV2 (implementation) | `0x24e1d8e068620b647ca097f961a61055f4f42d72` |
| ETHRegistry | `0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4` |
| ETHRegistrar | `0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3` |
| PublicResolverV2 | `0xdc4a563d00f5c3012b699794eb9e13a561be386f` |
| RootRegistry | `0xb458d6a3a77919449d03e7a6903c26827c1ec43f` |
| VerifiableFactory | `0xda70306c98e97ece36f997a21368e53298572991` |
| UserRegistryImpl | `0x9bd8a88719068d09ecee662f36c0e3856708366a` |
| PermissionedResolverImpl | `0x115eb53f0c60696633855f90b138178fb40b2b2c` |

viem 2.58.8's built-in `sepolia` chain uses `ensUniversalResolver = 0xeeeeeeee14d718c2b47d9923deab1335e144eeee`
(`viem/chains/definitions/sepolia.ts`), i.e. the same upgradable proxy. **We hard-code no
ENS address**: reads go through viem's chain config, and the resolver to write to is
discovered per name with `UniversalResolver.findResolver` (viem `getEnsResolver`).

### Sepolia legacy (ENSv1) addresses, for reference only — not used

Registry `0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e`, NameWrapper `0x0635513f179D50A207757E05759CbD106d7dFcE8`,
PublicResolver `0xE99638b40E4Fff0129D56f03b55b6bbC4BBE49b5`, ETHRegistrarController `0xfb3cE5D01e0f33f41DbB39035dB9745962F1f968`.
Source: https://docs.ens.domains/learn/deployments, cross-checked with
https://github.com/ensdomains/ens-contracts/tree/staging/deployments/sepolia (`ENSRegistry.json`, `NameWrapper.json`,
`PublicResolver.json`, `ETHRegistrarController.json`).

## 2. Writing records (ENSv2 Permissioned Resolver)

Source: https://github.com/ensdomains/contracts-v2/blob/07e55a056f5b6a9c90119f501bdd05714e67dddd/contracts/src/resolver/PermissionedResolver.sol
and https://docs.ens.domains/ensv2/permissioned-resolver

- `setText(bytes name, string key, string value)`
- `setAddress(bytes name, uint256 coinType, bytes addressBytes)` — ETH is `coinType = 60`. There is **no** `setAddr(bytes32,address)` on this resolver.
- `multicall(bytes[] calls)` (inherited; listed in the docs reference).
- `name` is DNS-encoded: the docs' viem example uses `packetToBytes(normalize(name))`.
- Authorisation: a write is allowed if the caller holds the setter role at that argument's resource or at the root resource. `ROLE_SET_ADDRESS = 1<<0`, `ROLE_SET_TEXT = 1<<4`, `ROLE_SET_DATA = 1<<24`. Roles are granted with `grantRootRoles` / `grantSetterRoles`; `grantRoles` reverts. Role holders can write across every name served by that resolver instance. To limit a grant to one name, serve that name from its own resolver (https://docs.ens.domains/ensv2/permissioned-resolver, "Delegating a Single Text Key").
- FACT: `hasRootRoles(roleBitmap, account)` is a view. It returns whether the account holds every role in the bitmap on `ROOT_RESOURCE`. `hasRoles(resource, roleBitmap, account)` checks that resource and `ROOT_RESOURCE`. Source: https://docs.ens.domains/ensv2/enhanced-access-control (View Functions).
- INFERENCE: a missing role makes those views return false; they are not documented as reverting. This package reads `hasRootRoles` (and, for registry actions, `hasRoles`) and refuses before `eth_sendTransaction` when the read is false or the read itself fails. It does not treat a reverted write as the authorisation check.
- The name owner's registry rights and resolver roles are separate (https://docs.ens.domains/ensv2/subnames).

## 3. Subnames without registering them

Source: https://docs.ens.domains/ensv2/subnames ("Subnames as Resolver Records")

- FACT: if you manage every subname yourself, put the records in one Permissioned Resolver set on the parent, and write records for full names like `alice.wallet.eth`. The Universal Resolver finds the parent's resolver and resolves the full name through wildcard resolution (ENSIP-10). "No subregistry or subname token is required."
- FACT (permissioned-resolver page): the first write to a name creates a record for it; a name with its own record does not fall back to the default record for missing fields.
- FACT: a role on one resolver applies to every name that resolver serves. Isolating an agent's self-edit keys requires a resolver per agent (same permissioned-resolver page).
- `register.ts` therefore uses `FleetManager`: deploy a `UserRegistry` (impl above) via `VerifiableFactory.deployProxy`, `ETHRegistry.setSubregistry`, then per role deploy a `PermissionedResolver` with `initialize(grants, calls)` and `UserRegistry.register`. Wildcard records on the parent resolver are not what the script sends. Confirm on the live run: the docs do not say the ENS App grants `ROLE_SET_SUBREGISTRY` to a new name's owner.

## 4. Registering the parent `.eth` name on Sepolia

- FACT: use the ENS App for Sepolia, `https://sepolia.app.ens.domains` (https://docs.ens.domains/learn/deployments).
- FACT: ENSv2 registration is commit → wait ≥ `MIN_COMMITMENT_AGE` (60 s) → `register(label, owner, secret, subregistry, resolver, duration, paymentToken, referrer)`, paid in an ERC-20 (https://docs.ens.domains/ensv2/eth-registrar).
- VERIFIED LIVE (2026-12-05): the deployed ETHRegistrar matches `contracts-v2` `IETHRegistrar` (commit, register, getRegisterPrice, isAvailable, makeCommitment; MIN_COMMITMENT_AGE 60 s, MAX 86400 s, MIN_REGISTER_DURATION 28 days). `getRegisterPrice` accepts both MockUSDC `0x240b…14aa` and Circle USDC `0x1c7D…7238` (1 year of a 7-letter name = 8.000021). MockUSDC has a permissionless `mint`, so `scripts/register-parent.ts` registers the parent from code: `ballast.eth`, tx `0xb11f540f…d051`. Subregistry and resolver were left zero; `register.ts` then attached a UserRegistry (the owner did hold `ROLE_SET_SUBREGISTRY`).
- NOT FOUND in docs: whether the App gives a new name a Permissioned Resolver by default. `register.ts` checks the resolver at run time and stops with a clear message if the manager cannot write to it.

## 5. Text-record keys

### ENSIP-5 (final) — https://docs.ens.domains/ensip/5
- `text(bytes32 node, string key)`; missing key returns `""`.
- Global keys: `avatar, description, display, email, keywords, mail, notice, location, phone, url`.
- Service keys use reverse-dot notation with at least one dot (`com.github`, `org.telegram`).
- https://docs.ens.domains/web/records: "prefix things with your app or protocol".

### ENSIP-26 (draft) Agent Text Records — https://docs.ens.domains/ensip/26
- `agent-context`: free-form description of the agent, MUST be readable via `text()`.
- `agent-endpoint[<protocol>]`, protocol ∈ `mcp`, `a2a`, `web`. Value MUST be a URL (`https://`, `ipfs://`, …).

### ENSIP-25 (draft) AI Agent Registry ENS Name Verification — https://docs.ens.domains/ensip/25
- `agent-registration[<ERC-7930 registry>][<agentId>] = "1"` links a name to an ERC-8004 agent entry. Ballast agents are not in an ERC-8004 registry, so we do **not** set it (setting it without a registry entry would be a false claim).

### Keys Ballast writes on each `<role>.<parent>`

| Key | Kind | Value |
|---|---|---|
| `addr` (coinType 60) | standard | the agent's signing address |
| `ballast.status` | app-prefixed | `active` \| `revoked` |
| `ballast.maxUsdPerPlan` | app-prefixed | decimal string, ≥ 0 |
| `ballast.role` | app-prefixed | `reader` \| `challenger` \| `planner` |
| `ballast.updatedAt` | app-prefixed | ISO timestamp |
| `ballast.manager` | app-prefixed | manager address that wrote the policy (informational; the authority is the resolver's role check) |
| `description` | ENSIP-5 global | human description of the agent |
| `url` | ENSIP-5 global | link to the project |
| `agent-context` | ENSIP-26 | what the agent does and that its policy lives in `ballast.*` |
| `agent-endpoint[mcp\|a2a\|web]` | ENSIP-26 | optional URL for that protocol |
| `accounts[<chainId>]` | ENSIP-28 data | `abi.encode(address, …)` of accounts the name lists on that chain |
| `accounts[<chainId>][<account>]` | ENSIP-28 data | `abi.encode(uint256 expiresAt, bytes signature)` consent proof |
| `accounts-chains` | ENSIP-28 data | optional `abi.encode(uint256, …)` of chain ids that have a list |

`ballast.*` follows the docs' "prefix with your app" guidance and ENSIP-5's "contains a dot"
rule for non-global keys. `description`, `url`, and `agent-context` may be delegated to the
agent key. `ballast.*` is not delegated.

### ENSIP-28 (draft) — https://docs.ens.domains/ensip/28

- List key: `accounts[<chain-id>]`, chain id as base-10 without leading zeros. Value is consecutive 32-byte address words (`abi.encode(address, …)`).
- Proof key: `accounts[<chain-id>][0x` + lowercase address + `]`. Value is `abi.encode(uint256 expiresAt, bytes signature)`.
- Optional `accounts-chains` = `abi.encode(uint256, …)`.
- EIP-712 domain: name `ENS Name Owned Accounts`, version `1`, `chainId` = the chain the name's records are on (Sepolia `11155111`). No `verifyingContract`.
- `Consent(bytes32 node, uint256 accountChainId, address account, uint256 expiresAt)`.
- Proof is invalid if `expiresAt` is 0, `signature` is empty, now ≥ `expiresAt`, or `expiresAt` is more than two years ahead. EOA check is `ecrecover`. A contract account needs ERC-1271 on its own chain; `verifyAccountProof` returns false for that case (it does not call ERC-1271).

## 6. Verified live (read-only, 2026-12-04, public Sepolia RPC)

- `getEnsAddress('ur.integration-tests.eth')` with viem 2.58.8 on Sepolia → `0x2222…2222`, the "library is current" answer from https://docs.ens.domains/web/ensv2-readiness.
- `EnsPolicyRegistry.get('planner')` for an unregistered parent → `null` (fail closed).
- VERIFIED LIVE (2026-12-05): `register.ts` deployed the UserRegistry, three per-agent Permissioned Resolvers, wrote records, delegated profile keys; `show.ts` resolved all three through the Universal Resolver.

## 7. Hedera accounts listed under ENSIP-28

Ballast agents operate Hedera testnet accounts (`0.0.N`). Those are listed as ENSIP-28
accounts on the Hedera chain id, not as the ENS `addr` record (`addr` stays the Sepolia
signing key).

| Fact | Source |
|---|---|
| Hedera JSON-RPC chain ids: mainnet `295`, testnet `296`, previewnet `297`. | https://docs.hedera.com/evm/development/json-rpc |
| A contract/account can be referenced by a hex-encoded entity id (example on that page: `0x00000000000000000000000000000000002cd37f`) as well as by an EVM address. | https://docs.hedera.com/evm/development/addresses |
| Long-zero layout used here is 4-byte shard + 8-byte realm + 8-byte num. Cross-check: SaucerSwap testnet router `0.0.19264` is documented as EVM `0x0000000000000000000000000000000000004b40` (`19264 = 0x4b40`). | https://docs.saucerswap.finance/developerx/contract-deployments via packages/hedera/FACTS.md |
| The addresses page shows two forms: a hex-encoded entity id, and a separate EVM address. Docs pages state an ECDSA account's EVM address is set from the public key at creation and is not updated by key rotation. | https://docs.hedera.com/evm/development/addresses |

INFERENCE: `ecrecover` recovers the public-key EVM address, not `hederaLongZero`. ENSIP-28
requires the recovered address to equal the listed account, so a verifying proof must list
that EVM address (`hederaOwnedAccount({ evmAddress })`). Listing only the long-zero id does
not verify. Ballast does not list mainnet (`295`).
