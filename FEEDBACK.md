# Developer Feedback on Bloxchain Protocol (`@bloxchain/contracts@2.0.0`, `@bloxchain/sdk@2.0.2`)

Written while integrating `@ballast/governance`: using a Bloxchain `BasicAccount` (`BasicFactory` -> `BasicAccount`) on Sepolia to govern Ballast's AI agent fleet policies (`revokeAgent` vs. `setPolicy` on ENSv2 `PermissionedResolver` via `BallastPolicyGate`).

## What Worked Well

1. **Official CreateX catalog + SDK resolvers (`official-deployed-addresses.json`)**:
   - Shipping `official-deployed-addresses.json` inside `@bloxchain/contracts` alongside `resolveOfficialNetwork`, `getOfficialBasicMint`, and `basicFactorySendGasLimit` in `@bloxchain/sdk` eliminated address copy-pasting.
   - Having the Sepolia Glamsterdam gas overlay (`sendWithGasLimit: 100000000`) directly in the network config prevented an out-of-gas surprise during `cloneBloxDeterministic` (where the shared catalog default `16777216` is far below the observed ~76.7M on Sepolia).
2. **`readInnerOutcomes` / `assertInnerSuccess` / `ALL_ERROR_ABI` / `explainError`**:
   - Because `EngineBlox._completeTransaction` catches inner target reverts and mines the outer tx with `status: 'success'` and `TxStatus.FAILED`, `readInnerOutcomes` and `assertInnerSuccess` are essential and well-designed.
   - `ALL_ERROR_ABI` + `explainError` cleanly decode custom errors across both Bloxchain components and inner reverts without writing manual selector tables.
3. **Self-contained local signing compatibility**:
   - `MetaTransactionSigner.createUnsignedMetaTransactionForNew` / `createUnsignedMetaTransactionForExisting` returns the contract-generated EIP-712 `message` digest, and `createSignedMetaTransactionWithSignature` attaches an external signature cleanly — allowing our wrapper to keep private keys inside viem `LocalAccount` without handing raw keys to the SDK.
4. **Hybrid timelock + meta-tx approval (`approveTimeLockExecutionWithMetaTx`)**:
   - `BasicAccount` enforces a 1-day `MIN_TIME_LOCK_PERIOD` on `approveTimeLockExecution`, while `txApprovalWithMetaTx` intentionally allows `OWNER_ROLE` + `BROADCASTER_ROLE` to execute a pending request immediately upon human review. That combination is practical for agentic governance: autonomous requests wait 24 hours by default, or settle immediately when a human signs off.
5. **Diagnostic helpers (`flowReadiness`, `assertOwnedAccount`, `metaTxDeadlineFor`)**:
   - `flowReadiness` checks schema, whitelist, and role grants in one read pass, and `metaTxDeadlineFor` handles latest-block timestamp drift cleanly.

## What Was Confusing

1. **Guard checks `(target, selector)` only — never calldata**:
   - Our original design expected the governed Account to allow `resolver.setText(node, "ballast.status", "revoked")` instantly while holding `resolver.setText(node, "ballast.maxUsdPerPlan", ...)` for review. Because `GuardController` inspects only `(target, selector)`, both calls look identical (`0xc7279f88`), forcing us to deploy a custom Solidity gate contract (`BallastPolicyGate.sol`) solely to split one target function into two selectors (`revokeAgent` and `setPolicy`).
2. **Dual-selector permission model for custom roles**:
   - Giving a custom role (`BALLAST_FLEET_AGENT`) permission on an execution selector (`REVOKE_SELECTOR`, `SET_POLICY_SELECTOR`) is not enough: `EngineBlox._validateExecutionAndHandlerPermissions` also requires the role to hold the matching `TxAction` on the handler selector (`REQUEST_AND_APPROVE_EXECUTION_SELECTOR`, `EXECUTE_WITH_TIMELOCK_SELECTOR`). Built-in `OWNER_ROLE` and `BROADCASTER_ROLE` come pre-wired for handlers in `GuardControllerDefinitions`, so custom roles fail with `NoPermission` until you read `EngineBlox.sol` and add the handler grants too.
3. **Runtime-registered selectors silently force `enforceHandlerRelations: true` with `[self]`**:
   - `GuardController._registerGuardedFunction` hard-codes `enforceHandlerRelations: true` and `handlerForSelectors: [self]`, whereas built-in batch handlers like `GUARD_CONFIG_BATCH_META_SELECTOR` point to `[GUARD_CONFIG_BATCH_EXECUTE_SELECTOR]`. Although `encodeAddFunctionToRole` and `resolveHandlerForSelectors` document this in JSDoc, hitting `HandlerForSelectorMismatch` when wiring grants for custom vs. built-in selectors is an easy pitfall.
4. **Role-gated view functions revert `NoPermission(0x0)` for read-only clients**:
   - Queries like `getPendingTransactions`, `getTransaction`, `getFunctionSchema`, `getFunctionWhitelistTargets`, and `getActiveRolePermissions` revert when `walletClient` is omitted unless `readAs` is explicitly set to a role-holding address. This surprises integrators expecting public read-only status dashboards.
5. **Single grant cannot combine `SIGN_META_*` and `EXECUTE_META_*` + self-owner `BasicFactory` mint**:
   - Mixing sign and execute bits in one `FunctionPermission` reverts `ConflictingMetaTxPermissions`, and `BasicFactory` enforces `msg.sender == initialOwner` (so a relayer cannot deploy an account on behalf of an owner EOA). Both are reasonable security invariants, but they shape wallet topology early.

## Documentation & SDK Gaps

1. **README links to missing `../../docs/` paths inside the npm package**:
   - `@bloxchain/sdk/README.md` links to `../../docs/getting-started.md`, `../../docs/runtime-rbac.md`, `../../docs/integrator-checklist.md`, etc., which exist in the GitHub repo but are **not** shipped in the published npm tarball (`node_modules/@bloxchain/sdk/`). Inline or bundled docs would avoid broken links when working from npm alone.
2. **`TxAction` exported as a `const` object without reverse mapping, and `Uint16Bitmap` branded type friction**:
   - `TxAction` is a `const` object (not a TypeScript `enum`), so `TxAction[action]` fails typechecking (`txActionName` exists, which helps once discovered). Similarly, `EngineBlox.hasActionInBitmap` requires a branded `Uint16Bitmap` while `FunctionPermission` views return `number` for `grantedActionsBitmap`.
3. **Batch gas sizing (`gasLimit: 0n` vs explicit gas) could be highlighted in SDK JSDoc**:
   - `EngineBlox.executeTransaction` forwards `gasleft()` when `TxParams.gasLimit == 0`, whereas `GuardController.executeWithTimeLock` / `MetaTransactionSigner` take `gasLimit` as a required parameter with no hint that `0n` means "forward all remaining gas" (critical for multi-action `guardConfigBatch` / `roleConfigBatch` calls so they don't fail inside the inner call).
4. **No built-in `BasicAccount` combined ABI/wrapper**:
   - A `BasicAccount` clone combines `GuardController`, `RuntimeRBAC`, and `SecureOwnable`, yet `GuardController` and `RuntimeRBAC` are separate wrapper classes using separate ABIs (`GuardControllerABIJson`, `RuntimeRBACABIJson`). Having `basicAccountAbi` exported from `@bloxchain/sdk/abi` is helpful, and a unified `BasicAccount` client (or composing `GuardController` + `RuntimeRBAC` + `SecureOwnable` on one instance) would cut boilerplate.

## Found during the live Sepolia deployment (2026-12-05)

- **Minting fails on common public RPCs with an opaque error.** `cloneBloxDeterministic` needs ~77M gas.
  publicnode and 1rpc cap `eth_call` below that, so the SDK's pre-flight simulation reports the factory's
  `OperationFailed()` (the clone's `initialize` ran out of gas), which reads like a bad argument. Suggest:
  catch this in the SDK and say "simulation gas cap too low; this mint needs ~77M", and name RPCs that work.
- **Gas estimation under-estimates meta-tx config batches.** With `gasLimit: 0` the inner call gets
  `gasleft()` inside a try/catch, so `eth_estimateGas` returns the smallest gas at which the *outer* call
  succeeds: 9.76M on our run, inner record `FAILED` with empty revert data, gas spent. `assertInnerSuccess`
  caught it (thank you), but the default path should pad or use a documented gas for
  `guardConfigBatchRequestAndApprove` / `roleConfigBatchRequestAndApprove`.
- **Errors thrown as plain objects** print as `[object Object]` with a naive `String(err)`.
