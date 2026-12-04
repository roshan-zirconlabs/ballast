# `@ballast/governance` Design

Ballast's three AI agents (`reader`, `challenger`, `planner`) each have an ENS subname (`<role>.<parent>`) on Sepolia whose text records carry their live policy (`ballast.status`, `ballast.maxUsdPerPlan`, `ballast.updatedAt`). `@ballast/governance` places those policy writes behind a **Bloxchain governed Account** (`BasicFactory` -> `BasicAccount`) and a minimal Solidity wrapper (`BallastPolicyGate`) so that:

- **Firing an agent (`revokeAgent`)** is allowed **instantly** for the fleet agent key in a single meta-transaction.
- **Changing spend limits or reinstating an agent (`setPolicy`)** is **held** (`PENDING`, 24-hour timelock) until the human owner explicitly approves (`approve` via meta-tx immediately, or `execute` after timelock) or cancels (`cancel`).
- **Any unauthorized target, selector, or approval attempt** is **rejected on-chain** by the `GuardController` state machine.

## Architecture & Flow

```
  Human Owner (OWNER_ROLE)                Fleet Agent (BALLAST_FLEET_AGENT)
  ────────────────────────                ─────────────────────────────────
   • signs guard/role config batches       • signs revokeAgent meta-tx (instant)
   • signs meta-approve / meta-cancel      • calls executeWithTimeLock(setPolicy) (held)
   • direct approve after timelock         • CANNOT approve, cancel, config, or call
   • direct cancel anytime                   non-allowlisted targets/selectors
              │                                          │
              └──────────────────┬───────────────────────┘
                                 │  (meta-tx relayed by BROADCASTER_ROLE)
                                 ▼
              ┌────────────────────────────────────────────┐
              │   Bloxchain BasicAccount (GuardController  │
              │       + RuntimeRBAC + SecureOwnable)       │
              │                                            │
              │  Allowlist (target + selector):            │
              │   • 0xba916423 revokeAgent ──► [gate]      │
              │     supported: SIGN/EXEC_META_REQ_APPROVE  │
              │   • 0xd8bf18d5 setPolicy   ──► [gate]      │
              │     supported: TIME_DELAY + META_APP/CAN   │
              │     (NO one-shot meta request-and-approve) │
              └──────────────────┬─────────────────────────┘
                                 │  onlyAccount (msg.sender == account)
                                 ▼
              ┌────────────────────────────────────────────┐
              │         BallastPolicyGate.sol              │
              │                                            │
              │  • revokeAgent(dnsName, updatedAt)         │
              │     ──► status = "revoked" (monotonic)     │
              │  • setPolicy(dnsName, active, max, ts)     │
              │     ──► status + maxUsdPerPlan + updatedAt │
              │  • enforces <label>.<parentDns>            │
              └──────────────────┬─────────────────────────┘
                                 │  per-key ROLE_SET_TEXT (3 keys only)
                                 ▼
              ┌────────────────────────────────────────────┐
              │  ENSv2 PermissionedResolver (or Mock)      │
              │  ballast.status / maxUsdPerPlan / updatedAt│
              └────────────────────────────────────────────┘
```

## Roles & Permissions

Defined as data in [`src/roles.ts`](src/roles.ts) and applied idempotently by `deploy.ts`:

| Role | Who | Permissions on `BallastPolicyGate` | Permissions on Handlers |
|---|---|---|---|
| `OWNER_ROLE` (built-in, protected) | Human operator (`BLOX_OWNER_PRIVATE_KEY`) | `SET_POLICY_SELECTOR`: `EXECUTE_TIME_DELAY_REQUEST`, `EXECUTE_TIME_DELAY_APPROVE`, `EXECUTE_TIME_DELAY_CANCEL`, `SIGN_META_APPROVE`, `SIGN_META_CANCEL` | Built-in `GuardControllerDefinitions` + `RuntimeRBACDefinitions` grants |
| `BROADCASTER_ROLE` (built-in, protected) | Relayer (`BLOX_BROADCASTER_PRIVATE_KEY`, defaults to owner in 2-key setups) | `REVOKE_SELECTOR`: `EXECUTE_META_REQUEST_AND_APPROVE`; `SET_POLICY_SELECTOR`: `EXECUTE_META_APPROVE`, `EXECUTE_META_CANCEL` | Built-in `GuardControllerDefinitions` + `RuntimeRBACDefinitions` grants |
| `BALLAST_FLEET_AGENT` (custom, `maxWallets = 1`) | Fleet agent (`BLOX_AGENT_PRIVATE_KEY`) | `REVOKE_SELECTOR`: `SIGN_META_REQUEST_AND_APPROVE`; `SET_POLICY_SELECTOR`: `EXECUTE_TIME_DELAY_REQUEST` | `REQUEST_AND_APPROVE_EXECUTION`: `SIGN_META_REQUEST_AND_APPROVE`; `EXECUTE_WITH_TIMELOCK`: `EXECUTE_TIME_DELAY_REQUEST` |

Why the extra handler grants are required for `BALLAST_FLEET_AGENT`:
- `EngineBlox._validateExecutionAndHandlerPermissions` validates `hasActionPermission` on **both** the execution selector (`revokeAgent` / `setPolicy`) and the handler selector (`requestAndApproveExecution` / `executeWithTimeLock`).
- `GuardController._registerGuardedFunction` creates runtime-registered schemas with `enforceHandlerRelations: true` and `handlerForSelectors: [self]`, so grants on `REVOKE_SELECTOR` and `SET_POLICY_SELECTOR` must self-reference.
- `EngineBlox._validateMetaTxPermissions` forbids granting both `SIGN_META_*` and `EXECUTE_META_*` on the same role/selector, keeping signing (`FLEET_AGENT` / `OWNER`) separate from broadcasting (`BROADCASTER`).

## Action Matrix (Instant vs. Held vs. Rejected)

1. **Allowed Instantly (`COMPLETED` in 1 tx)** — `FleetGovernance.fireAgent(role)`:
   - Fleet agent signs an EIP-712 `MetaTransaction` (`txId = 0`, `SIGN_META_REQUEST_AND_APPROVE`) for `BallastPolicyGate.revokeAgent(dnsName, updatedAt)`.
   - Broadcaster submits `requestAndApproveExecution(signed)`.
   - `BallastPolicyGate` writes `ballast.status = "revoked"` and `ballast.updatedAt = updatedAt` on the resolver.

2. **Held for Human Review (`PENDING` -> `COMPLETED` / `CANCELLED`)** — `FleetGovernance.proposePolicyChange(change)`:
   - Fleet agent (or owner) calls `executeWithTimeLock(gate, 0, SET_POLICY_SELECTOR, params, 400_000n, OP_SET_POLICY)`.
   - Because `SET_POLICY_SELECTOR` is registered **without** `SIGN_META_REQUEST_AND_APPROVE` in `supportedActions`, nobody — not even the owner — can raise a spend limit in a single step.
   - The record sits in `TxStatus.PENDING` with `releaseTime = block.timestamp + timeLockPeriodSec` (1 day minimum on `BasicAccount`).
   - **Review paths:**
     - `approve(txId)`: owner signs `SIGN_META_APPROVE` off-chain and broadcaster calls `approveTimeLockExecutionWithMetaTx` -> executes **immediately** without waiting 24 hours (intentional Bloxchain hybrid timelock/meta-tx design).
     - `execute(txId)`: owner calls `approveTimeLockExecution(txId)` directly once `block.timestamp >= releaseTime` (reverts `BeforeReleaseTime` if early).
     - `cancel(txId)`: owner calls `cancelTimeLockExecution(txId)` to discard the held request.

3. **Rejected On-Chain** — `FleetGovernance.attempt('agent', ...)`:
   - **Non-allowlisted target**: fleet agent calls `executeWithTimeLock` targeting an arbitrary address (e.g., `0x...dEaD` or the resolver directly) -> reverts `TargetNotWhitelisted`.
   - **Non-allowlisted function**: fleet agent calls `executeWithTimeLock` with an unregistered selector (e.g., `PermissionedResolver.setText(bytes,string,string)` = `0xc7279f88`) -> reverts `ResourceNotFound` (or `NoPermission` if registered to another role).
   - **Self-approval**: fleet agent calls `approveTimeLockExecution(txId)` on its own pending request -> reverts `NoPermission(agentAddress)`.

## Deviations from Naive Brief & Rationale

1. **`BallastPolicyGate` in front of `PermissionedResolver.setText`**:
   Bloxchain's `GuardController` enforces allowlists on `(target, selector)` only and never inspects calldata arguments. Without the gate, `setText(name, "ballast.status", "revoked")` and `setText(name, "ballast.maxUsdPerPlan", "1000000")` would have the identical selector (`0xc7279f88`) and could not have separate policies. `BallastPolicyGate` splits them into `revokeAgent` (`0xba916423`) and `setPolicy` (`0xd8bf18d5`), enforces single-label subnames under `parentDns`, and holds per-key `ROLE_SET_TEXT` grants for only the three `ballast.*` keys.
2. **24-hour `BasicAccount` timelock floor + immediate owner meta-tx approval**:
   `BasicAccount` enforces `MIN_TIME_LOCK_PERIOD = 1 days` (`86400s`), so delayed execution (`approveTimeLockExecution`) takes 24 hours. Rather than blocking interactive demos for a day, human review uses `approveTimeLockExecutionWithMetaTx`, which `EngineBlox._txApprovalWithMetaTx` deliberately allows before `releaseTime` when signed by `OWNER_ROLE`.
3. **2-key vs. 3-key broadcaster operation**:
   Meta-transaction handlers (`requestAndApproveExecution`, `approveTimeLockExecutionWithMetaTx`, `guardConfigBatchRequestAndApprove`, `roleConfigBatchRequestAndApprove`) require `BROADCASTER_ROLE`. Because `EngineBlox` allows a wallet to hold multiple roles (`OWNER_ROLE` + `BROADCASTER_ROLE`), our scripts accept an optional `BLOX_BROADCASTER_PRIVATE_KEY` and fall back to `BLOX_OWNER_PRIVATE_KEY` when only the 2 keys from the spec (`BLOX_OWNER_PRIVATE_KEY`, `BLOX_AGENT_PRIVATE_KEY`) are configured.
4. **Optional `MockTextResolver` for demos without a registered Sepolia ENS parent**:
   `deploy.ts` resolves the live ENSv2 resolver for `ENS_PARENT_NAME` via `getEnsResolver`, and only deploys `MockTextResolver` when `--mock-resolver` is explicitly passed.
