# @ballast/ens

ENS (Sepolia, ENSv2) implementation of the `PolicyRegistry` port. Each agent is a name
`<role>.<parent>`; its `addr` record is the agent's signing key and its `ballast.*` text
records are its policy. Only the manager (holder of the setter roles on the parent's
resolver) can write. See [FACTS.md](FACTS.md) for every ENS fact and its source.

## Use (executor side, read-only)

```ts
import { EnsPolicyRegistry } from '@ballast/ens';
const reg = new EnsPolicyRegistry({ client /* viem public client, chain: sepolia */, parentName: process.env.ENS_PARENT_NAME! });
const policy = await reg.get('planner');           // null → refuse
const ok = await reg.verifyRoleSignature('planner', planJson, signature); // signer = ENS addr AND status active
```

- `get` / `resolve` fail closed: RPC error, missing or malformed record, or no `addr` → `null`.
- Reads are cached for `cacheTtlMs` (default 10 s). An expired entry is refetched; if the
  refetch fails the answer is `null`, never the stale value. Writes from the same instance
  invalidate the cache immediately; other processes see a revoke within one TTL.
- `verifyAgentSignature(client, ensName, message, sig)`: EIP-191 signature check against the
  address the name resolves to (identity only, ignores status).

## Records on `<role>.<parent>`

`addr` (coinType 60), `ballast.status`, `ballast.maxUsdPerPlan`, `ballast.role`,
`ballast.updatedAt`, `ballast.manager`, `description`, `url`, `agent-context` (ENSIP-26).

## Scripts (manager)

Env (root `.env`, found by walking up from this package): `SEPOLIA_RPC_URL`,
`ENS_PARENT_NAME`, `ENS_MANAGER_PRIVATE_KEY`; optional `BALLAST_URL`.

```bash
pnpm --filter @ballast/ens register -- --dry-run   # preflight only
pnpm --filter @ballast/ens register                # addr + records for all three agents
pnpm --filter @ballast/ens fire planner            # status → revoked
pnpm --filter @ballast/ens hire planner            # status → active
pnpm --filter @ballast/ens show                    # what the executor sees, with links
```

`register` generates the agent signing keys once into `packages/ens/.env.agents`
(gitignored, mode 600) as `BALLAST_AGENT_<ROLE>_KEY`. `@ballast/agents` signs plans with them.

## One-time setup

1. Fund the manager address with Sepolia ETH (any Sepolia faucet).
2. Register the parent `.eth` name with the manager wallet at https://sepolia.app.ens.domains
   (ENSv2 charges in a test stablecoin; the app handles it). The name needs a resolver the
   manager can write to. The docs do not say which resolver the app assigns by default, so
   `register` checks: it simulates the write first and stops with the reason if refused.
3. `register`, then `show`.
