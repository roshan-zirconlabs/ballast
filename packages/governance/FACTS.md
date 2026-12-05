# Bloxchain & ENSv2 Facts Used by `@ballast/governance`

Every address, selector, role hash, gas limit, and contract rule below was verified directly from the installed packages (`@bloxchain/contracts@2.0.0`, `@bloxchain/sdk@2.0.2`), the ENSv2 facts already verified in `packages/ens/FACTS.md`, and the contracts in `packages/governance/contracts/src/`. Nothing comes from memory.

## 1. Official Bloxchain Deployment Addresses (Sepolia `chainId: 11155111`)

Source: `node_modules/@bloxchain/contracts/official-deployed-addresses.json` (mirrored at `https://github.com/PracticalParticle/Bloxchain-Protocol/blob/main/official-deployed-addresses.json`), format `bloxchain-official-addresses/2`, catalog `createx-v1.1.0` (updated `2026-12-02`).

| Contract | Address | Kind | Notes |
|---|---|---|---|
| `CreateX` | `0xba5ed099633d3b313e4d5f7bdc1305d3c28ba5ed` | deployer | Upstream `pcaversaccio/createx` |
| `EngineBlox` | `0x3500b5a7b73d691b32cec7bb7346dc16e78808a3` | library | Link-time library for `BasicAccount` |
| `SecureOwnableDefinitions` | `0x45daf8a1ad56f9d6095df38e562dddcdbc2652e7` | definition-library | Link-time definitions |
| `RuntimeRBACDefinitions` | `0xebf95ea80e5a5576f49b1458babbe5694e01c895` | definition-library | Link-time definitions |
| `GuardControllerDefinitions` | `0xc3978841885f8c6f7b408b7264c63842d66d0b2c` | definition-library | Link-time definitions |
| `BasicAccount` | `0xcd82b509a099b69e612ebc8c20bbe9f900b17402` | template | `initializersDisabled: true`; clone source only |
| `BasicFactory` | `0xd0b7fb73518a6f02a06213c909ecb9f410c48da8` | factory | Official mint (`BasicFactory -> BasicAccount`) |

Sepolia network row (`networks.sepolia`):
- `chainId`: `11155111`
- `status`: `"official"`
- `explorer`: `https://sepolia.etherscan.io`
- `gas.BasicFactory`: `cloneBloxObserved: 76742295`, `sendWithGasLimit: 100000000`, `maxTxGas: 100000000` (Glamsterdam raised-tx-gas network overlay; SDK helper `basicFactorySendGasLimit(network)` resolves this).

Resolved programmatically via `@bloxchain/sdk`:
- `resolveOfficialNetwork(official, 11155111)` (`node_modules/@bloxchain/sdk/dist/utils/official-addresses.d.ts`)
- `getOfficialBasicMint(network)` -> `{ factory, implementation }`
- `basicFactorySendGasLimit(network)` -> `100000000n`

## 2. Official Mint (`BasicFactory` -> `BasicAccount`)

Sources:
- `node_modules/@bloxchain/contracts/factory/BasicFactory.sol`
- `node_modules/@bloxchain/contracts/account/BasicAccount.sol`
- `node_modules/@bloxchain/sdk/dist/contracts/factories/BasicFactory.d.ts`

Facts:
- **Self-owner rule** (`BasicFactory.sol` lines 286-291): `cloneBlox` and `cloneBloxDeterministic` revert `RestrictedOwner(msg.sender, initialOwner)` unless `initialOwner == msg.sender`. `broadcaster` and `recovery` may be separate non-zero wallets or the owner wallet.
- **Deterministic CREATE2 salt** (`BasicFactory.sol` lines 276-283): `keccak256(abi.encode(minter, initialOwner, index, salt))`. Broadcaster, recovery, and timelock are `initialize` arguments only and are not hashed.
- **Forwarder wiring** (`BasicFactory.sol` lines 302-306): `clone` is initialized with `address(factory)` as `eventForwarder`.
- **Timelock bounds** (`BasicAccount.sol` lines 30-33, 110-114): `MIN_TIME_LOCK_PERIOD = 1 days` (`86400`), `MAX_TIME_LOCK_PERIOD = 90 days` (`7776000`). Any value outside `[86400, 7776000]` reverts `InvalidTimeLockPeriod(provided)`.
- **Attached payment disabled** (`BasicAccount.sol` lines 62-94): `executeWithPayment` reverts `NotSupported()`; `requestAndApprove` requires empty `PaymentDetails`; adding targets to `ATTACHED_PAYMENT_RECIPIENT_SELECTOR` reverts `NotSupported()`.
- **Account shape gate** (`node_modules/@bloxchain/sdk/dist/utils/account-gate.d.ts`): `assertOwnedAccount(client, address, expectedOwner)` checks bytecode, `owner() == expectedOwner`, `initialized() == true`, and ERC-165 `ISecureOwnable`.

## 3. State Machine, Selectors, Roles & Permissions

Sources:
- `node_modules/@bloxchain/contracts/core/lib/EngineBlox.sol`
- `node_modules/@bloxchain/contracts/core/execution/GuardController.sol`
- `node_modules/@bloxchain/contracts/core/execution/lib/definitions/GuardControllerDefinitions.sol`
- `node_modules/@bloxchain/contracts/core/access/RuntimeRBAC.sol`
- `node_modules/@bloxchain/contracts/core/access/lib/definitions/RuntimeRBACDefinitions.sol`
- `node_modules/@bloxchain/sdk/dist/lib/EngineBlox.d.ts`
- `node_modules/@bloxchain/sdk/dist/types/core.execution.index.js`
- `node_modules/@bloxchain/sdk/dist/types/core.access.index.js`

### Built-in & Custom Role Hashes

Role hashes are derived as `keccak256(bytes(roleName))` (`EngineBlox.sol` lines 210, 900):

| Role | `roleName` | `roleHash` | Protected | Max Wallets |
|---|---|---|---|---|
| `OWNER_ROLE` | `"OWNER_ROLE"` | `0xb19546dff01e856fb3f010c267a7b1c60363cf8a4664e21cc89c26224620214e` | `true` | `1` (`EngineBlox.sol:295`) |
| `BROADCASTER_ROLE` | `"BROADCASTER_ROLE"` | `0x4a20cc833c13f0b7e71c8c74810a8f97737829513da1fbb806c0d9d370cf497e` | `true` | `3` (`EngineBlox.sol:296`) |
| `RECOVERY_ROLE` | `"RECOVERY_ROLE"` | `0x0acf805600123ef007091da3b3ffb39474074c656c127aa68cb0ffec232a8ff8` | `true` | `1` (`EngineBlox.sol:297`) |
| `FLEET_AGENT_ROLE` | `"BALLAST_FLEET_AGENT"` | `0x686e6ee81e9c2c967288665345404e8761a45958fb99d2cab43b5908dafbbf8d` | `false` | `1` (`src/roles.ts:30`) |

### Handler & Execution Selectors

From `@bloxchain/sdk` (`GUARD_CONTROLLER_FUNCTION_SELECTORS`, `RUNTIME_RBAC_FUNCTION_SELECTORS`) and `packages/governance/src/roles.ts`:

| Name | Signature | Selector | Source |
|---|---|---|---|
| `executeWithTimeLock` | `executeWithTimeLock(address,uint256,bytes4,bytes,uint256,bytes32)` | `0xe85b3c5e` | `GuardControllerDefinitions.sol:41` |
| `approveTimeLockExecution` | `approveTimeLockExecution(uint256)` | `0x805f14ab` | `GuardControllerDefinitions.sol:47` |
| `cancelTimeLockExecution` | `cancelTimeLockExecution(uint256)` | `0x97b292fa` | `GuardControllerDefinitions.sol:50` |
| `approveTimeLockExecutionWithMetaTx` | `approveTimeLockExecutionWithMetaTx(EngineBlox.MetaTransaction)` | `0x532abced` | `GuardControllerDefinitions.sol:54` |
| `cancelTimeLockExecutionWithMetaTx` | `cancelTimeLockExecutionWithMetaTx(EngineBlox.MetaTransaction)` | `0x4420bbdc` | `GuardControllerDefinitions.sol:61` |
| `requestAndApproveExecution` | `requestAndApproveExecution(EngineBlox.MetaTransaction)` | `0xde0df793` | `GuardControllerDefinitions.sol:68` |
| `guardConfigBatchRequestAndApprove` | `guardConfigBatchRequestAndApprove(EngineBlox.MetaTransaction)` | `0xc696bdee` | `GuardControllerDefinitions.sol:75` |
| `executeGuardConfigBatch` | `executeGuardConfigBatch((uint8,bytes)[])` | `0x0be9292f` | `GuardControllerDefinitions.sol:82` |
| `roleConfigBatchRequestAndApprove` | `roleConfigBatchRequestAndApprove(EngineBlox.MetaTransaction)` | `0xdfcd4035` | `RUNTIME_RBAC_FUNCTION_SELECTORS` |
| `executeRoleConfigBatch` | `executeRoleConfigBatch((uint8,bytes)[])` | `0xb8fa7b40` | `RUNTIME_RBAC_FUNCTION_SELECTORS` |
| `BallastPolicyGate.revokeAgent` | `revokeAgent(bytes,string)` | `0xba916423` | `contracts/src/BallastPolicyGate.sol:60` |
| `BallastPolicyGate.setPolicy` | `setPolicy(bytes,bool,uint256,string)` | `0xd8bf18d5` | `contracts/src/BallastPolicyGate.sol:69` |
| `PermissionedResolver.setText` | `setText(bytes,string,string)` | `0xc7279f88` | `contracts/src/BallastPolicyGate.sol:8` |

### Guard & RBAC Enforcement Rules

1. **Guard checks `(target, selector)` only, never calldata** (`EngineBlox.sol` lines 359, 683, `_validateTargetWhitelist`): `GuardController` checks function schema existence, RBAC action permissions on both execution and handler selectors, and `target` membership in the per-selector whitelist. It does not inspect `executionParams`.
2. **Dual-selector permission checks** (`EngineBlox.sol` lines 2432-2464, `_validateExecutionAndHandlerPermissions`): every guarded request/approve/cancel checks `hasActionPermission` on **both** `executionSelector` and `handlerSelector` (`msg.sig`). `GuardControllerDefinitions` pre-grants `OWNER_ROLE` and `BROADCASTER_ROLE` on the built-in handler selectors (`GuardControllerDefinitions.sol` lines 377-507), whereas a custom runtime role (`BALLAST_FLEET_AGENT`) starts with zero permissions and must be granted both the execution selector (`REVOKE_SELECTOR`, `SET_POLICY_SELECTOR`) and the handler selector (`REQUEST_AND_APPROVE_EXECUTION_SELECTOR`, `EXECUTE_WITH_TIMELOCK_SELECTOR`).
3. **Runtime-registered selectors enforce self-reference** (`GuardController.sol` lines 441-452, `_registerGuardedFunction`): `REGISTER_FUNCTION` registers a schema with `enforceHandlerRelations: true`, `isProtected: false`, `isGrantRevocable: true`, and `handlerForSelectors: [functionSelector]`. Any `ADD_FUNCTION_TO_ROLE` grant for a runtime-registered selector must pass `[functionSelector]` (or omit `handlerForSelectors` so `encodeAddFunctionToRole` defaults to `[functionSelector]`); otherwise `addFunctionToRole` reverts `HandlerForSelectorMismatch`.
4. **Separate meta-sign and meta-execute permissions** (`EngineBlox.sol` lines 2527-2557, `_validateMetaTxPermissions`): a single `FunctionPermission` bitmap cannot mix meta-sign actions (`SIGN_META_*`, bits 3..5) and meta-execute actions (`EXECUTE_META_*`, bits 6..8); mixing them reverts `ConflictingMetaTxPermissions(functionSelector)`.
5. **Timelock enforcement vs meta-tx bypass** (`EngineBlox.sol` lines 486, 557-561):
   - `txDelayedApproval` (`approveTimeLockExecution`) enforces `block.timestamp >= releaseTime` (`SharedValidation.validateReleaseTime`, reverting `BeforeReleaseTime(releaseTime, block.timestamp)` if early).
   - `txApprovalWithMetaTx` (`approveTimeLockExecutionWithMetaTx`) **intentionally skips `releaseTime`** (`@custom:security TIMELOCK: The releaseTime (timelock) is intentionally NOT enforced on this path`), allowing immediate execution once an authorized `OWNER_ROLE` signs `SIGN_META_APPROVE` and `BROADCASTER_ROLE` submits `EXECUTE_META_APPROVE`.
6. **Outer mined != inner success** (`EngineBlox.sol` `_completeTransaction`, `node_modules/@bloxchain/sdk/dist/utils/tx-inner-status.d.ts`): when a guarded inner target call reverts, `EngineBlox` catches the revert, sets `TxStatus.FAILED`, emits `TransactionEvent(..., status=6, ...)` and `TxExecutionResult(txId, returndata)`, and the outer transaction still mines with `receipt.status === 'success'`. Both `FleetGovernance` and provisioning batches inspect `readInnerOutcomes` / `assertInnerSuccess`.
7. **EIP-712 MetaTransaction domain (`1.1.0`)** (`EngineBlox.sol` lines 581-583, `node_modules/@bloxchain/sdk/dist/utils/metaTx/metaTransaction.d.ts`):
   - Domain: `name: "Bloxchain"`, `version: "1.1.0"`, `chainId`, `verifyingContract: account`.
   - For `requestAndApprove` on `1.1.0`, signed `txRecord.txId` MUST be `0n` (`usesRequestAndApproveZeroTxId`). The ledger `txId` is assigned upon execution and read from `TransactionEvent`.
   - `metaTxDeadlineFor(client, ttlSeconds)` adds `now - latestBlock.timestamp` drift to `ttlSeconds` because `createMetaTxParams` computes `block.timestamp + deadlineDuration` as a view against the latest block.
8. **Permissioned views** (`node_modules/@bloxchain/sdk/dist/contracts/core/BaseStateMachine.d.ts`): `getTransaction`, `getPendingTransactions`, `getFunctionSchema`, `getFunctionWhitelistTargets`, `getActiveRolePermissions`, `getRole`, and `getAuthorizedWallets` are gated by `_validateAnyRole()`. Read-only wrappers must pass `readAs` holding a role or reads revert `NoPermission(0x0)`.
9. **Gas forwarding (`gasLimit == 0`)** (`EngineBlox.sol` lines 673-678): `TxParams.gasLimit == 0` forwards `gasleft()`. Config batches (`executeGuardConfigBatch`, `executeRoleConfigBatch`) pass `0n`; `BallastPolicyGate` calls pass `GATE_CALL_GAS = 400_000n`.

## 4. ENSv2 PermissionedResolver & `BallastPolicyGate`

Sources:
- `packages/ens/FACTS.md` (verified against `docs.ens.domains` & `ensdomains/contracts-v2 @ 07e55a056f5b6a9c90119f501bdd05714e67dddd`)
- `packages/governance/contracts/src/BallastPolicyGate.sol`
- `packages/governance/contracts/src/MockTextResolver.sol`

Facts:
- **ENSv2 `setText`**: `setText(bytes name, string key, string value)` takes a DNS-encoded name (`dnsEncode` in `src/ens-name.ts`, RFC 1035 wire format matching `packetToBytes(normalize(name))`).
- **Sepolia Universal Resolver**: viem's `sepolia` chain sets `ensUniversalResolver = 0xeeeeeeee14d718c2b47d9923deab1335e144eeee` (`UpgradableUniversalResolverProxy` on Sepolia).
- **Per-key resolver delegation**: `PermissionedResolver.grantSetterRoles(bytes setter, address account)` grants `ROLE_SET_TEXT` (`1 << 4 = 16`) scoped to the selector + key prefix in `setter = encodeFunctionData(setText, ['0x', key, ''])` (`packages/ens/FACTS.md` §2, `packages/ens/src/fleet.ts:196`).
- **Policy keys** (`packages/ens/FACTS.md` §5, `BallastPolicyGate.sol` lines 26-28): `ballast.status` (`"active"` | `"revoked"`), `ballast.maxUsdPerPlan` (non-negative integer decimal string), `ballast.updatedAt` (ISO timestamp `1..64` bytes).
- **Gate invariants** (`BallastPolicyGate.sol`):
  - `onlyAccount`: only `account` (the Bloxchain `BasicAccount` clone) may invoke `revokeAgent` or `setPolicy`; any other caller reverts `NotAccount(msg.sender)`.
  - `_checkName`: requires an exact single label directly under `parentDns` (`<len><label><parentDns>`), reverting `NameOutsideParent(name)` for unrelated names, deep subnames, or the parent itself.
  - `MockTextResolver` (`contracts/src/MockTextResolver.sol`): test/demo-only resolver stand-in with `grantTextKey(key, account)` when no live Sepolia ENS parent resolver is available.

## Live deployment notes (2026-12-05, Sepolia)

- FACT (observed): `cloneBloxDeterministic` needs ~77.1M gas (`eth_estimateGas` on Tenderly's public gateway: 77,130,931). Sepolia block gas limit is 200M. publicnode and 1rpc cap `eth_call` below that and return the factory's `OperationFailed()` (0x0364eed2) because the inner `initialize` runs out of gas. Tenderly's gateway simulates it but refuses the 100M-gas raw transaction (429 "Request exceeds defined limit"), hence `SEPOLIA_SEND_RPC_URL` (`sepoliaTransport` in `src/config.ts`).
- FACT (observed): config batches forward `gasleft()` to the inner execution inside a try/catch, so `eth_estimateGas` under-estimates: estimate 9.76M, outer success, inner `FAILED` with empty revert data. `CONFIG_BATCH_GAS = 30M` fixes it.
- Deployed: account `0x3984D5EA05883df7b1C0Dd3DD290632F5072152B`, gate `0xa7d62828e26d23d32940959e243877B4a3901cD8` over the planner's resolver `0x605E9F4777e27C86B8F065cf2eAA03769E21977C`. The gate writes one resolver, and each agent has its own (ENS fleet design), so this deployment governs the planner, whose revocation the executor enforces.
