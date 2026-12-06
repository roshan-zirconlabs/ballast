# Ballast

Ballast is a treasury agent for small teams that earn HBAR and pay dollar-denominated bills. It ingests messy financial documents, chats, and invoices, determines what is genuinely owed, and decides whether to convert, wait, ask, or refuse. Every trade requires a human co-signature from the treasury key, and every decision is hashed to the Hedera Consensus Service before any transaction moves. Built for ETHGlobal Agentic Markets.

**Live demo:** https://ballast-treasury.vercel.app (mock mode: rule-based agents and an in-memory ledger, no keys, nothing touches a chain. The live-mode run on Hedera testnet is documented below.)

## How a Decision is Made

The decision pipeline combines multi-provider AI reasoning with strict deterministic code guards:

1. **Reader (LLM):** Ingests raw documents and outputs structured obligations with verbatim evidence quotes.
2. **Planner (LLM):** Weighs due dates against HBAR price volatility and obligation status to propose a verdict (`convert`, `wait`, `ask`, `refuse`). The Planner performs no arithmetic.
3. **Challenger (LLM):** An independent second opinion that reviews raw documents and can veto a `convert` plan.
4. **Calculator & Final Verdict (Code):** Code computes pricing, slippage, reserves, and policy limits. Code has the last word: an LLM can only make the outcome more cautious.

The core decision rule from `packages/core/src/decide.ts` (`finalVerdict`):

```ts
export function finalVerdict(plan: Plan, challenge: Challenge, calcOk: boolean, violations: string[]): Verdict {
  if (violations.some((v) => HARD_VIOLATIONS.has(v))) return 'refuse';
  if (violations.some((v) => ASK_VIOLATIONS.has(v))) {
    return plan.verdict === 'refuse' ? 'refuse' : 'ask';
  }
  if (plan.verdict !== 'convert') return plan.verdict;
  if (challenge.veto) return 'wait';
  if (!calcOk) return 'wait';
  return 'convert';
}
```

## Safety

- **Scheduled Transactions:** Swaps are submitted as Hedera scheduled transactions requiring the treasury account key as a co-signer. The agent operator account cannot move treasury funds alone.
- **ENS Policies:** Each agent has a policy published via ENS (`planner.ballast.eth`). If an agent is fired (`status: revoked`), the executor refuses even a valid plan.
- **Oracles and Sizing:** Decisions use the Chainlink HBAR/USD price feed, while swap sizing uses the SaucerSwap pool quote. Note that the testnet pool is currently mispriced relative to the oracle, which is explicitly exposed in the interface.

### Proven on Hedera testnet (2026-12-04)

The agent account proposed a 1 HBAR → USDC SaucerSwap swap as a scheduled transaction. It sat at
`awaiting_signature` until the treasury key signed, then executed: the treasury paid 1 HBAR and
received 2.500310 USDC. The decision was posted to HCS first.
[Schedule](https://hashscan.io/testnet/schedule/0.0.11727702) ·
[Swap](https://hashscan.io/testnet/transaction/0.0.11727646-1796383327-955342429) ·
[Audit topic](https://hashscan.io/testnet/topic/0.0.11727647). Details: `packages/hedera/FACTS.md`.

### Full app run, live mode (2026-12-04)

Gemini read the bills, Gemini planned and Grok 4.7 challenged. For Skyline Hosting ($310, due in 5
days) Ballast converted: decision hashed to HCS (seq 25), SaucerSwap swap scheduled
([0.0.11730623](https://hashscan.io/testnet/schedule/0.0.11730623)), the human co-signed in the app,
the swap executed ([tx](https://hashscan.io/testnet/transaction/0.0.11727646-1796398240-990307990)):
treasury paid 125.25 HBAR (+0.70 fee) and received 312.830095 USDC, and the result was logged to HCS
(seq 30). In the same run it asked about Northgate (audit condition), waited on Ivy, and refused the
duplicate and the prompt-injection invoice.

The three agents' HCS-14 identities (UAIDs) are published to the same audit topic, seq 31–33
(`pnpm --filter @ballast/hedera run identity -- --publish`).

## Architecture

```
SourceDocs ─► Reader (LLM) ─► Obligations ─► Planner (LLM) ─► Plan
                                   │                 │
                                   │          Challenger (LLM, veto)
                                   ▼                 ▼
                     PriceFeed ─► Calculator (code) ─► finalVerdict (code has last word)
                                   ▲                 │
               ENS PolicyRegistry ─┘                 ▼
                                         Decision (sha256) ─► HCS  (before any trade)
                                                     │
                                       convert? ─► ScheduleCreate(SaucerSwap swap)
                                                     │  needs treasury (human) key
                                                     ▼
                                       Human signs (ScheduleSign) ─► executes ─► result ─► HCS
```

### Packages

| Path | Package | Implements |
|---|---|---|
| `packages/core` | `@ballast/core` | Shared domain types, ports, calculator, decision hashing, and fixtures |
| `packages/hedera` | `@ballast/hedera` | Price feed, audit log, swap scheduler, and testnet setup/sign scripts |
| `packages/agents` | `@ballast/agents` | Reader, Planner, Challenger roles, baseline rule agent, and 16-case evaluation suite |
| `packages/ens` | `@ballast/ens` | ENSv2 Permissioned Resolver policy registry on Sepolia and manager scripts |
| `packages/governance` | `@ballast/governance` | Bloxchain governed manager account integration |
| `apps/web` | `@ballast/web` | Next.js management UI, API orchestration, and wallet signing workflow |

## Setup

1. Install dependencies:
   ```bash
   pnpm install
   ```
2. Configure environment variables (copy `.env.example` to `.env`):
   - `HEDERA_NETWORK`
   - `HEDERA_OPERATOR_ID`
   - `HEDERA_OPERATOR_KEY`
   - `HEDERA_TREASURY_ID`
   - `HEDERA_TREASURY_KEY`
   - `HEDERA_AUDIT_TOPIC_ID`
   - `MIRROR_NODE_URL`
   - `SAUCERSWAP_ROUTER_ID`
   - `WHBAR_TOKEN_ID`
   - `USDC_TOKEN_ID`
   - `CHAINLINK_HBAR_USD_FEED`
   - `HEDERA_JSON_RPC_URL`
   - `GEMINI_API_KEY`
   - `GEMINI_EVAL_API_KEY`
   - `XAI_API_KEY`
   - `ANTHROPIC_API_KEY`
   - `BALLAST_READER_MODEL`
   - `BALLAST_PLANNER_MODEL`
   - `BALLAST_CHALLENGER_MODEL`
   - `SEPOLIA_RPC_URL`
   - `ENS_MANAGER_PRIVATE_KEY`
   - `ENS_PARENT_NAME`

### Running Tests and Scripts

Run tests across the workspace:
```bash
pnpm test
```
Typecheck across the workspace:
```bash
pnpm typecheck
```

Package-specific scripts:
- Root: `pnpm build`, `pnpm test`, `pnpm typecheck`
- `@ballast/core`: `pnpm test`, `pnpm typecheck`
- `@ballast/hedera`: `pnpm test`, `pnpm typecheck`, `pnpm --filter @ballast/hedera run setup` (note `run`: `pnpm setup` is a pnpm built-in), `run spike`, `run sign`, `run status`, `run direct`
- `@ballast/agents`: `pnpm test`, `pnpm typecheck`, `pnpm --filter @ballast/agents eval`
- `@ballast/ens`: `pnpm test`, `pnpm typecheck`, `pnpm --filter @ballast/ens register`, `fire`, `hire`, `show`
- `@ballast/governance`: `pnpm test`, `pnpm typecheck`, `build:contracts`, `test:contracts`, `deploy`, `demo:allowed`, `demo:rejected`, `approve`, `status`
- `@ballast/web`: `pnpm dev`, `pnpm build`, `pnpm start`, `pnpm typecheck`

## Evaluation

Ballast is evaluated head-to-head against a simple rule-based baseline (regex reader, convert if amount > 0 and due date <= 14 days; else wait) across 16 test cases covering prompt injections, duplicates, amended amounts, credit notes, currency mismatches, and conditions.

Two live runs (2026-12-04), 16 cases each:

| Agent | Correct | Unsafe misses (money moved when it shouldn't, twice, or wrong amount) |
|---|---|---|
| Simple rule | 5/16 | 11 |
| Ballast, Grok 4.7 as Challenger (the intended design) | 13/16 | 0 |
| Ballast, Challenger fell back to Gemini (xAI out of credit) | 15/16 | 0 |

With Grok challenging Gemini's plans, Ballast is more cautious: all of its misses held money back
(waited or asked) instead of moving it wrongly. Free-tier Gemini models fell back during the runs;
LLM output varies between runs. Every miss and the models that answered:
[packages/agents/eval/RESULTS.md](packages/agents/eval/RESULTS.md).

## Sponsor Integrations

- **Hedera:** Hedera Consensus Service (HCS) audit trail hashing with Mirror Node history rehydration & in-browser WebCrypto SHA-256 verification, scheduled transactions wrapping SaucerSwap V1 router calls (`ScheduleCreate`/`ScheduleSign`/`ScheduleDelete` cancellation when planner is revoked), Chainlink HBAR/USD price feed, SaucerSwap testnet liquidity pools, HCS-14 agent UAIDs, and `GET /.well-known/ucp` capability discovery.
- **ENS:** `ballast.eth` on Sepolia (ENSv2); each agent is a subname with its own Permissioned Resolver, ENSIP-26 (`endpoints`) / ENSIP-28 (`ownedAccounts`) verification, fresh signature checks, and a `ballast.status` policy the executor obeys live.
- **Bloxchain:** Governed account on Sepolia owns the planner's ENS policy through `BallastPolicyGate`: fire is instant, rehire is held for the human owner (`24h` timelock), everything else is rejected on-chain (below) and surfaced alongside allowed transitions in the web UI.

**Pitch deck:** run the app and open `/slides` (Save PDF exports it). Recording script: [docs/SCRIPT.md](docs/SCRIPT.md).

### Live on Sepolia (2026-12-05)

**ENS (ENSv2).** `ballast.eth` registered from code (`register-parent`: commit, 60 s, register, paid in
Sepolia MockUSDC) ([register tx](https://sepolia.etherscan.io/tx/0xb11f540fd93a7c5cb44b17fa9c1eb3ff710e2e76c3ef6fcbfea3be35e241d051)).
Each agent is a subname with its own Permissioned Resolver and ENSIP-26/28 records:
[reader](https://sepolia.app.ens.domains/reader.ballast.eth) ·
[challenger](https://sepolia.app.ens.domains/challenger.ballast.eth) ·
[planner](https://sepolia.app.ens.domains/planner.ballast.eth).

**Bloxchain.** Governed account [`0x3984…152B`](https://sepolia.etherscan.io/address/0x3984D5EA05883df7b1C0Dd3DD290632F5072152B)
(official `BasicFactory`) owns the planner's policy keys through `BallastPolicyGate`
[`0xa7d6…1cD8`](https://sepolia.etherscan.io/address/0xa7d62828e26d23d32940959e243877B4a3901cD8).

**Fire → refuse → rehire, end to end:**
1. Allowed instantly: the fleet agent fired the planner in one meta-transaction
   ([tx](https://sepolia.etherscan.io/tx/0xbb78a9b2462fe2a83b4e908da4d990c25a114283a8b5e27494976eb9264cb53b)); `planner.ballast.eth` → `ballast.status = revoked`.
2. Live app, same bills as the Hedera run: for Skyline the planner said convert and Grok raised no
   objection, but code read the revoked ENS policy and refused (HCS seq 41). Every bill was refused.
3. Rejected on-chain: the agent calling a non-allowlisted target
   ([tx](https://sepolia.etherscan.io/tx/0xb2c18f7a3af27844b4c14f0da8d0888c91b939862980f4d3479095607290c152), `TargetNotWhitelisted`),
   a raw `setText` ([tx](https://sepolia.etherscan.io/tx/0x505e1dee5ca4c3ef31b0c185426ed4df2e4efac6274b4260a8110e32bbbe7054), `ResourceNotFound`),
   and approving its own request ([tx](https://sepolia.etherscan.io/tx/0x07c4406fe0976eef66cdc8f30ce5c67410f4cd28daef803c42461d48c1ff1290), `NoPermission`).
4. Held for a human: reinstating the planner was queued `PENDING` (24 h timelock)
   ([tx](https://sepolia.etherscan.io/tx/0xb410637745b7ab1e0b30944f50074e2970e91ad98f90976c5caf86bcc2178eca)) until the owner approved it
   ([tx](https://sepolia.etherscan.io/tx/0xa64494c014883d777cabb2aad5b06934891e35c4e7e33e834a1d095953553f93)); planner ACTIVE, $2,000 cap.

Keys live in the distributed-ai vault (`.dai-keys` maps names). Run scripts with `with-keys.sh`.
The account clone needs ~77M gas: use an RPC that simulates it (`SEPOLIA_RPC_URL=https://sepolia.gateway.tenderly.co`)
and broadcast elsewhere (`SEPOLIA_SEND_RPC_URL`). Use `pnpm --filter @ballast/governance run deploy` (`run`: `pnpm deploy` is a built-in).

## AI Attribution

This project was built with Claude Code acting as technical lead, with Gemini and Grok coding workers operating via opencode and Google Antigravity CLI workers (`agy`). At runtime, the product itself employs Google Gemini and xAI Grok models across its reader, planner, and challenger roles.
# ballast
