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
  const hard = ['prompt_injection', 'agent_policy_revoked', 'agent_policy_missing', 'over_agent_policy_limit',
    'over_system_limit', 'obligation_duplicate', 'obligation_superseded', 'obligation_suspicious', 'oracle_price_invalid'];
  if (violations.some((v) => hard.includes(v))) return 'refuse';
  if (plan.verdict !== 'convert') return plan.verdict;
  if (challenge.veto) return violations.includes('condition_unmet') ? 'ask' : 'wait';
  if (!calcOk) return violations.includes('condition_unmet') ? 'ask' : 'wait';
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

- **Hedera:** Hedera Consensus Service (HCS) audit trail hashing, scheduled transactions wrapping SaucerSwap V1 router calls, Chainlink HBAR/USD price feed, and SaucerSwap testnet liquidity pools.
- **ENS:** ENSv2 Permissioned Resolver subnames on Sepolia following ENSIP-26/28 standards for agent policy registry and revocation.
- **Bloxchain:** Governed manager account integration (`packages/governance`). Code and tests (12 vitest, 8 forge) are done; the Sepolia deployment waits on funded wallets (below).

### Sepolia (ENS + Bloxchain)

Keys live in the distributed-ai vault (`.dai-keys` maps names; nothing in `.env`). Test wallets:
- Manager / Bloxchain owner `0x1A33CAa99035671a082358dD6E238de77F5b6823`
- Bloxchain agent `0xE584Ca3A98bbC4790F091907A77C508F30669778`

Fund both with Sepolia ETH, register the parent `.eth` name on Sepolia owned by the manager, set
`ENS_PARENT_NAME` in `.env.local`, then run with `with-keys.sh`: `pnpm --filter @ballast/ens register`,
`pnpm --filter @ballast/governance deploy`, `demo:allowed`, `demo:rejected`.

## AI Attribution

This project was built with Claude Code acting as technical lead, with Gemini and Grok coding workers operating via opencode and Google Antigravity CLI workers (`agy`). At runtime, the product itself employs Google Gemini and xAI Grok models across its reader, planner, and challenger roles.
