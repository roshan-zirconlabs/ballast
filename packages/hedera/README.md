# @ballast/hedera

Live Hedera **testnet** adapters for the `@ballast/core` ports. Every ID and ABI is verified in [FACTS.md](FACTS.md).

| Export | Port | How |
|---|---|---|
| `HederaPriceFeed` | `PriceFeed` | Chainlink HBAR/USD `latestRoundData` (JSON-RPC), SaucerSwap V1 `getAmountsOut` (pool quote), mirror-node balances, 24h vol from Chainlink rounds |
| `HederaAuditLog` | `AuditLog` | `TopicMessageSubmit` of `{app:'ballast',v:1,...AuditMessage}`; returns sequence + consensus time |
| `HederaSwapScheduler` | `SwapScheduler` | `ScheduleCreate(ContractExecute(router.swapExactETHForTokens))` with **payer = treasury**, admin key = operator; `status()` maps the mirror node to `ExecState` (`scheduled`/`awaiting_signature`/`executed`/`failed`/`expired`/`rejected`) |
| `scheduleSignBase64()` / `buildScheduleSignTransaction()` | — | frozen, unsigned `ScheduleSign` paid by the treasury, for HashPack via WalletConnect. Build at click time (valid ~120 s) |
| `createHederaAdapters(loadConfig())` | — | wires all three from env; the treasury key is never used |

`status()` needs the decision's HCS receipt for the `hcs` field: call `swapScheduler.attachHcs(scheduleId, receipt)` after scheduling (otherwise an empty placeholder is returned, like the core mock).

## Env (repo-root `.env`, testnet only)

Env file: `BALLAST_ENV_FILE`, else the first of `.env.local` / `.env` in this checkout, then in the main checkout.
Required: `HEDERA_TREASURY_ID`, `HEDERA_TREASURY_KEY`. `setup` creates the operator from the treasury when `HEDERA_OPERATOR_ID` is empty (new ECDSA key, 50 HBAR) and writes `HEDERA_OPERATOR_ID`/`HEDERA_OPERATOR_KEY`/`HEDERA_AUDIT_TOPIC_ID` back into the env file without printing them.
Keys: DER-encoded (any type) or `0x`-prefixed ECDSA hex, as portal.hedera.com shows them. Router/token/feed IDs default to the verified values in `src/constants.ts`.

## Scripts

```bash
pnpm --filter @ballast/hedera setup                   # create HCS topic, associate USDC to treasury
pnpm --filter @ballast/hedera spike 1                 # HCS decision → schedule a 1 HBAR swap (needs treasury sig)
pnpm --filter @ballast/hedera sign <scheduleId> <decisionId>   # treasury co-signs → swap executes → HCS result
pnpm --filter @ballast/hedera status <scheduleId>     # mirror node → ExecState (no keys)
```
