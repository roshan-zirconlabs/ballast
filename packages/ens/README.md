# @ballast/ens

Sepolia ENSv2 `PolicyRegistry`. Each agent is `<role>.<parent>`: `addr` is its signing key,
`ballast.*` text records are its policy. The manager holds root setter roles on that name's
resolver. A write reads `hasRootRoles` and refuses before sending if the caller is not the
manager. Reads fail closed (`null`). Sources: [FACTS.md](FACTS.md).

## Setup

1. Fund the manager with Sepolia ETH (gas only; ENS registration fees are a test stablecoin).
2. Register the parent `.eth` name to that wallet at https://sepolia.app.ens.domains.
3. `pnpm --filter @ballast/ens register`, then `show`.

## Env (names only; values are never printed)

Required: `SEPOLIA_RPC_URL`, `ENS_PARENT_NAME`. Writes also need `ENS_MANAGER_PRIVATE_KEY`.

Optional: `BALLAST_URL`, `BALLAST_ENV_FILE`, `BALLAST_AGENT_KEYS_FILE`,
`ENS_V2_ETH_REGISTRY`, `ENS_V2_VERIFIABLE_FACTORY`, `ENS_V2_USER_REGISTRY_IMPL`,
`ENS_V2_PERMISSIONED_RESOLVER_IMPL`.

`register` writes `BALLAST_AGENT_READER_KEY`, `BALLAST_AGENT_CHALLENGER_KEY`, and
`BALLAST_AGENT_PLANNER_KEY` once into `packages/ens/.env.agents` (gitignored, mode 600).

## Scripts

```bash
pnpm --filter @ballast/ens register -- --dry-run
pnpm --filter @ballast/ens register
pnpm --filter @ballast/ens fire planner
pnpm --filter @ballast/ens hire planner
pnpm --filter @ballast/ens show
```

`register` creates the three subnames through `FleetManager` (UserRegistry + one resolver
each). `fire` / `hire` set `ballast.status` to `revoked` / `active`. `show` prints each
policy plus Sepolia ENS app and Etherscan links.

## Record keys

`addr` (coin type 60), `ballast.status`, `ballast.maxUsdPerPlan`, `ballast.role`,
`ballast.updatedAt`, `ballast.manager`, `description`, `url`, `agent-context`,
`agent-endpoint[mcp|a2a|web]`.

ENSIP-28 (optional, with a signed consent proof): `accounts[296]` for Hedera testnet,
`accounts[296][<account>]`, `accounts-chains`. List the account's ECDSA EVM address if the
proof must verify by `ecrecover`; the long-zero entity id does not.

## Read path

```ts
import { EnsPolicyRegistry } from '@ballast/ens';
const policy = await reg.get('planner'); // null → refuse
const ok = await reg.verifyRoleSignature('planner', planJson, signature);
```

RPC error, missing record, or invalid value → `null`. Cache TTL defaults to 10s; a failed
refresh is `null`, never a stale value. A write on the same instance drops the cache, so
`fire` then `get` is already `revoked`.
