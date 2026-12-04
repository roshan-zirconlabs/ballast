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
- Authorisation: a write is allowed if the caller holds the setter role at that argument's resource or at the root resource. `ROLE_SET_ADDRESS = 1<<0`, `ROLE_SET_TEXT = 1<<4`. Roles are granted with `grantRootRoles` / `grantSetterRoles`; `grantRoles` reverts. Role holders can write across every name served by that resolver instance.
- The name owner's registry rights and resolver roles are separate (https://docs.ens.domains/ensv2/subnames).

## 3. Subnames without registering them

Source: https://docs.ens.domains/ensv2/subnames ("Subnames as Resolver Records")

- FACT: if you manage every subname yourself, put the records in one Permissioned Resolver set on the parent, and write records for full names like `alice.wallet.eth`. The Universal Resolver finds the parent's resolver and resolves the full name through wildcard resolution (ENSIP-10). "No subregistry or subname token is required."
- FACT (permissioned-resolver page): the first write to a name creates a record for it; a name with its own record does not fall back to the default record for missing fields.
- INFERENCE: so `planner.<parent>.eth` needs no registration transaction; one `multicall` of `setText`/`setAddress` on the parent's resolver by the manager creates it. **This is what `register.ts` does.** Confirm on the live run.
- Alternative (not used): a `UserRegistry` attached with `setSubregistry(uint256 anyId, address subregistry)` and `register(label, owner, registry, resolver, roleBitmap, expiry)` per label (https://docs.ens.domains/ensv2/permissioned-registry, https://docs.ens.domains/ensv2/tutorial-contract-developers). It would give each agent a token, which Ballast does not need.

## 4. Registering the parent `.eth` name on Sepolia

- FACT: use the ENS App for Sepolia, `https://sepolia.app.ens.domains` (https://docs.ens.domains/learn/deployments).
- FACT: ENSv2 registration is commit → wait ≥ `MIN_COMMITMENT_AGE` (60 s) → `register(label, owner, secret, subregistry, resolver, duration, paymentToken, referrer)`, paid in an ERC-20 (https://docs.ens.domains/ensv2/eth-registrar).
- OPEN: which test stablecoin Sepolia accepts — the deployments page lists MockUSDC `0x240b0316df57887dbbe58b586508b19e633a14aa`, while the readiness page lists Circle Sepolia USDC `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238` and others. The ENS App handles this; we do not register the parent from code.
- NOT FOUND in docs: whether the App gives a new name a Permissioned Resolver by default. `register.ts` checks the resolver at run time and stops with a clear message if the manager cannot write to it.

## 5. Text-record keys

### ENSIP-5 (final) — https://docs.ens.domains/ensip/5
- `text(bytes32 node, string key)`; missing key returns `""`.
- Global keys: `avatar, description, display, email, keywords, mail, notice, location, phone, url`.
- Service keys use reverse-dot notation with at least one dot (`com.github`, `org.telegram`).
- https://docs.ens.domains/web/records: "prefix things with your app or protocol".

### ENSIP-26 (draft) Agent Text Records — https://docs.ens.domains/ensip/26
- `agent-context`: free-form description of the agent, MUST be readable via `text()`.
- `agent-endpoint[<protocol>]`, protocol ∈ `mcp`, `a2a`, `web`.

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

`ballast.*` follows the docs' "prefix with your app" guidance and ENSIP-5's "contains a dot"
rule for non-global keys.

## 6. Verified live (read-only, 2026-12-04, public Sepolia RPC)

- `getEnsAddress('ur.integration-tests.eth')` with viem 2.58.8 on Sepolia → `0x2222…2222`, the "library is current" answer from https://docs.ens.domains/web/ensv2-readiness.
- `EnsPolicyRegistry.get('planner')` for an unregistered parent → `null` (fail closed).
- Not yet verified live: writes (needs a funded manager that owns a parent name).
