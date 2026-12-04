# @ballast/hedera — verified facts (gate G1)

Checked 2026-12-04. Testnet only. Every ID below was read from an official source and,
where marked **on-chain**, confirmed by a live read against Hedera testnet that day.

Legend: **FACT** (official source says so) · **ON-CHAIN** (confirmed by a live call) · **INFERENCE** (our reasoning, not stated by a source).

## SaucerSwap (V1) — testnet

| Item | Value | Kind | Source |
|---|---|---|---|
| SaucerSwapV1RouterV3 (current V1 router) | `0.0.19264` (EVM `0x0000000000000000000000000000000000004b40`) | FACT + ON-CHAIN | https://docs.saucerswap.finance/developerx/contract-deployments ("Hedera testnet" table); mirror `/api/v1/contracts/0.0.19264` |
| SaucerSwapV1Factory | `0.0.9959` (`0x…26e7`) | FACT | same page |
| WHBAR contract | `0.0.15057` | FACT | same page |
| WHBAR HTS token (use in swap `path[0]`) | `0.0.15058` (`0x…3ad2`), 8 decimals, name "Wrapped Hbar" | FACT + ON-CHAIN | same page; mirror `/api/v1/tokens/0.0.15058` |
| V2 SwapRouter / QuoterV2 (not used) | `0.0.1414040` / `0.0.1390002` | FACT | same page |
| Swap function | `swapExactETHForTokens(uint amountOutMin, address[] path, address to, uint deadline) external payable returns (uint[] amounts)`; selector `0x7ff36ab5` | FACT | https://docs.saucerswap.finance/v/developer/saucerswap-v1/swap-operations/swap-hbar-for-tokens |
| `path[0]` must be WHBAR | router `require(path[0] == whbar, 'UniswapV2Router: INVALID_PATH')` | FACT | same page |
| HBAR input | sent as payable amount on `ContractExecuteTransaction.setPayableAmount` (tinybars) | FACT | same page (JS SDK example) |
| Recipient must be associated with output token | else `TOKEN_NOT_ASSOCIATED_TO_ACCOUNT` | FACT | same page |
| Quote | `getAmountsOut(uint amountIn, address[] path) view returns (uint[] amounts)`, selector `0xd06ca61f` (Uniswap V2 router interface; the SaucerSwap page shows it only via `UniswapV2Library.getAmountsOut`) | FACT (interface) + ON-CHAIN | router call returned `[100000000, 2503499]` for 1 HBAR → ~2.50 USDC |

### Testnet USDC — two candidates, we use `0.0.5449`

SaucerSwap's deployment page lists **no** testnet USDC. Evidence:

| Token | Facts | Pool with WHBAR on SaucerSwap V1 testnet |
|---|---|---|
| `0.0.5449` "USD Coin" / USDC, 6 decimals, treasury `0.0.3923` | ON-CHAIN (mirror `/api/v1/tokens/0.0.5449`) | **yes**: `factory.getPair(WHBAR, 0.0.5449)` = `0x87664e55d9606657f049139ff654390a72657667`; reserves non-zero |
| `0.0.429274` "USD Coin" / USDC, 6 decimals, treasury `0.0.5176` (Circle's testnet USDC: FACT, https://www.circle.com/en/multi-chain-usdc/hedera lists "Testnet Address 0.0.429274") | ON-CHAIN (mirror) | **no**: `getPair` returns `address(0)` |

**Decision:** `USDC_TOKEN_ID=0.0.5449`, because it is the only USDC with a WHBAR pool on the official V1 factory.
It is a SaucerSwap test token, not Circle USDC; the pool price (~$2.50/HBAR on 2026-12-04) is far from the oracle — this is the known mispricing the UI must show.

## Chainlink HBAR/USD — Hedera testnet

| Item | Value | Kind | Source |
|---|---|---|---|
| Proxy (call this) | `0x59bC155EB6c6C415fE43255aF66EcF0523c92B4a` | FACT + ON-CHAIN | https://reference-data-directory.vercel.app/feeds-hedera-testnet.json (the JSON behind docs.chain.link feed tables), entry `ens: hbar-usd` |
| Aggregator | `0xd4DC5F0a891381D09d6437482a0E4E2dca4ACCAa` | FACT | same |
| Decimals | 8 | FACT + ON-CHAIN (`decimals()` = 8) | same |
| Heartbeat / deviation | 86400 s / 0.5 % | FACT | same |
| Live read 2026-12-04 | `latestRoundData` answer `4944716` → **$0.04944716/HBAR** | ON-CHAIN | `eth_call` via https://testnet.hashio.io/api |
| Mainnet (reference only, never used) | proxy `0xAF685FB45C12b92b5054ccb9313e135525F9b5d5` | FACT | https://reference-data-directory.vercel.app/feeds-hedera-mainnet.json |

⚠ **Integration note:** heartbeat is 24 h, so an answer up to 24 h old is normal for this feed when price moves < 0.5 %.
`DEFAULT_LIMITS.maxOracleAgeSec` in core is 3600 → the calculator will report `oracle_stale` much of the time. Integration should
either raise the limit to ~90000 s for Hedera or accept `ask`/`refuse` on staleness. (Not changed here: core is cross-session.)

### 24 h volatility (documented estimate)

Mirror node has no HBAR/USD price history. `HederaPriceFeed` walks Chainlink rounds backwards via `getRoundData` (max 48 rounds)
over the last 24 h and reports `vol24hPct = (max − min) / latest × 100` (high–low range, not stdev). Because a new round is written
only on a 0.5 % move or the 24 h heartbeat, if no round other than the latest falls inside the window the price moved < 0.5 %,
so we report the deviation threshold `0.5` as an upper bound. **INFERENCE**: range ≥ realised stdev for short windows, so this errs cautious
(higher vol → more `wait`).

## Scheduled transactions wrapping a contract call

| Item | Kind | Source |
|---|---|---|
| As of consensus node release 0.57, `ContractExecuteTransaction` is in the list of schedulable transaction types | FACT | https://docs.hedera.com/learn/core-concepts/transactions/scheduled.md ("transaction types that can be scheduled … as of Consensus Node Release 0.57") |
| A scheduled tx executes as soon as its required signatures are present unless `waitForExpiry`; expiry up to ~2 months (HIP-423) | FACT | same page; https://hips.hedera.com/hip/hip-423 |
| `ScheduleCreate.payerAccountId` sets the fee payer of the inner tx; if unset it defaults to the schedule creator | FACT | same page ("Payer Account ID") |
| Without an admin key the schedule cannot be deleted | FACT | same page |
| HIP-1215 (`scheduleCall` from Solidity via system contract `0x16b`, release 0.68) — different mechanism, not used | FACT | https://docs.hedera.com/evm/hedera-services/system-contracts/schedule-service |
| Setting payer = treasury makes the treasury the `msg.sender` / HBAR source of the router call, so the schedule needs the treasury key; the operator alone cannot execute it | INFERENCE (from HAPI: contract-call sender = tx payer) — **proved or disproved by `scripts/spike.ts`** | — |

Design: operator submits `ScheduleCreate{ inner: ContractExecute(router.swapExactETHForTokens, payable=tinybarsIn), payer=treasury, adminKey=operator, expiration }`.
Treasury (human / HashPack, or `scripts/sign.ts` in the spike) submits `ScheduleSign` → network executes the swap.

## SDK

| Item | Kind | Source |
|---|---|---|
| `@hashgraph/sdk@2.81.0` (last publish 2026-03-13) used, as the task requires | FACT | `npm view @hashgraph/sdk` |
| Hedera docs now say new JS SDK releases ship as `@hiero-ledger/sdk` (2.91.0 on npm). Same API lineage; transaction bytes are protobuf so wallets on either package interoperate. Switch if a needed fix is only in `@hiero-ledger/sdk`. | FACT | header of https://docs.hedera.com/learn/core-concepts/transactions/scheduled.md; `npm view @hiero-ledger/sdk` |

## Mirror node shapes relied on (testnet, observed 2026-12-04)

- `GET /api/v1/schedules/{id}` → `deleted`, `executed_timestamp|null`, `expiration_time|null`, `consensus_timestamp`, `payer_account_id`, `signatures[]`.
- `GET /api/v1/transactions?timestamp={executed_timestamp}` → tx with `scheduled: true`, `result` (`SUCCESS` or error code), `transaction_id`, `token_transfers[]`.
- `GET /api/v1/balances?account.id={id}` → `balances[0].balance` (tinybars), `balances[0].tokens[] {token_id, balance}`.
- When `expiration_time` is null we assume creation + 1800 s (network default `ledger.schedule.txExpiryTimeSecs`; **INFERENCE**). Our scheduler always sets an explicit expiration, so this only affects foreign schedules.

## Fallback (not needed unless the spike fails)

If the scheduled contract call fails on testnet, `DirectSwapScheduler` would submit the same `ContractExecute` signed by the treasury key
only after explicit UI approval. Status of G1 spike: see "Live run" below.

## Live run

_Pending: no `.env` at build time (2026-12-04), so the co-signed swap has NOT been run yet. G1 is unproven until `setup` → `spike` → `sign` succeeds._

Read-only paths were run live on 2026-12-04 without keys:
- `HederaPriceFeed.snapshot()` → oracle $0.04970469 (updated 06:34:55Z), pool $2.503488, vol24h 4.2093 % (range estimate).
- `scripts/status.ts 0.0.11724413` (someone else's executed schedule) → `executed` with the scheduled tx id; confirms the mirror mapping.

## G1 live result — 2026-12-04 (testnet) — PASSED

| Step | Result | Link |
|---|---|---|
| Operator (agent) account created from treasury, 50 HBAR | `0.0.11727646` | https://hashscan.io/testnet/transaction/0.0.11710624%401796383017.227664655 |
| HCS audit topic (submit key = operator) | `0.0.11727647` | https://hashscan.io/testnet/topic/0.0.11727647 |
| Treasury associated with USDC `0.0.5449` | SUCCESS | https://hashscan.io/testnet/transaction/0.0.11727646%401796383019.263298626 |
| Decision posted to HCS before scheduling | seq #4 | topic above |
| ScheduleCreate (swap 1 HBAR, payer = treasury) by operator | `0.0.11727702`, status `awaiting_signature` (did NOT execute without the treasury key) | https://hashscan.io/testnet/schedule/0.0.11727702 |
| ScheduleSign by treasury (the human) | SUCCESS → swap executed | https://hashscan.io/testnet/transaction/0.0.11710624%401796383347.030351987 |
| Swap | SUCCESS: treasury −1 HBAR value (−0.708 HBAR fee), +2.500310 USDC | https://hashscan.io/testnet/transaction/0.0.11727646-1796383327-955342429 |

**ON-CHAIN findings that correct earlier assumptions:**
1. **Recipient must be the EVM alias for ECDSA-alias accounts.** Paying the long-zero address
   (`0x…b2b0a0`) of treasury `0.0.11710624` made the pair's HTS transfer fail with
   `"Safe token transfer failed!"` — both scheduled (`0.0.11727657`) and direct. Paying the alias
   `0x78fab3…1409` succeeds. Fix: `HederaSwapScheduler` resolves the alias via mirror
   `/api/v1/accounts/{id}.evm_address`. Regression test in `test/adapters.test.ts`.
2. **msg.sender of the scheduled ContractCall is the schedule creator** (operator `0x…b2f31e`), but the
   HBAR value and fee were debited from the **payer** (treasury). The security property holds: no
   treasury HBAR moves without the treasury's ScheduleSign. (Earlier INFERENCE "payer becomes
   msg.sender" was wrong; the router does not use msg.sender's balance for `swapExactETHForTokens`
   because value arrives with the call.)
3. **USDC received is visible only in ERC-20 Transfer logs** (`/api/v1/contracts/results/logs`), not in
   the transaction's `token_transfers`. `status()` now reads the logs. Regression test added.

## HCS-14 — Universal Agent ID (UAID)

Checked 2026-12-04. Standard status: **Draft** (Hashgraph Online / Hiero Consensus Specifications).

| Item | Fact | Kind | Source |
|---|---|---|---|
| Standard & status | HCS-14 Universal Agent ID (UAID) Standard — **Draft**; defines globally unique, self-describing W3C DID-compatible identifiers for AI agents | FACT | https://hol.org/docs/standards/hcs-14 |
| Dual target methods | `uaid:aid:{id};{params}` (deterministic hash of canonical metadata, for agents without an existing W3C DID) and `uaid:did:{method-id};{params}` (wraps an existing self-sovereign DID) | FACT | https://hol.org/docs/standards/hcs-14 |
| Canonical input fields (`uaid:aid`) | Required fields: `registry`, `name`, `version`, `protocol`, `nativeId`, `skills` (numeric array; `[0–39]` HCS-14 core skills or `[100+]` OASF skills, `[40–99]` reserved; `[]` permitted) | FACT | https://hol.org/docs/standards/hcs-14 |
| Normalization & canonical JSON | Trim all strings; lowercase `registry` and `protocol`; sort `skills` numerically ascending; serialize JSON with keys sorted lexicographically (`name`, `nativeId`, `protocol`, `registry`, `skills`, `version`), compact (no whitespace) | FACT | https://hol.org/docs/standards/hcs-14 |
| Hash & encoding (`uaid:aid`) | `SHA-384` over the UTF-8 canonical JSON string, encoded with **Base58** (Bitcoin alphabet) | FACT | https://hol.org/docs/standards/hcs-14 |
| Parameter order | Exact sequence: `uid`, `registry`, `proto`, `nativeId`, optional `domain` (`uid` is required and defaults to `"0"` if not applicable) | FACT | https://hol.org/docs/standards/hcs-14 |
| Hedera `nativeId` format | `hedera:testnet:0.0.<id>` (e.g., `hedera:testnet:0.0.11727646`) | FACT | https://hol.org/docs/standards/hcs-14 |
| On-chain publishing | HCS-14 itself does **not** require an on-chain transaction to compute or verify a `uaid:aid`; on Hedera, on-chain profile/topic registration is handled by companion standards (HCS-11 account-memo profiles, HCS-10 inbound/outbound topics) or the HOL Registry Broker. Ballast can optionally record its three UAIDs on its HCS audit topic (`0.0.11727647`). | FACT | https://hol.org/docs/standards/hcs-14 · https://hol.org/docs/standards/hcs-11 · https://hol.org/docs/standards/hcs-10 |
| Official SDK | `@hashgraphonline/standards-sdk` (latest on npm: `0.1.192`; also published as `@hol-org/standards-sdk`), exposing `HCS14Client` / `createUaid(...)`. Not added as a dependency here; `src/identity.ts` implements the `uaid:aid` spec directly with `node:crypto`. | FACT | https://github.com/hashgraph-online/standards-sdk · https://www.npmjs.com/package/@hashgraphonline/standards-sdk |
