# Ballast — build plan

> Treasury agent for small teams earning HBAR with dollar bills.
> "It knows what you owe, and when not to act."
> ETHGlobal Agentic Markets. Targets: Hedera (Smartest DeFi Agent), ENS. Optional: Particle/Bloxchain (verify rules first).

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

Rules that hold everywhere:
- LLMs never do arithmetic the system relies on. `@ballast/core` `calculate()` does.
- An LLM can only make an outcome *more* cautious. `finalVerdict()` enforces this.
- Decision hash is on HCS **before** a swap is scheduled.
- Operator (agent) key can create schedules and post to HCS; it can never move treasury funds alone.
- Decisions use the Chainlink price; swaps are sized from the SaucerSwap pool quote. The UI shows both, labelled (testnet pool is mispriced).
- Fired agent = ENS policy `status: revoked` → executor refuses even a valid plan.

## Repo layout (pnpm workspace)

| Path | Owner session | Implements |
|---|---|---|
| `packages/core` | this session (done) | types, ports, calculator, decide/hash, demo fixtures, mocks |
| `packages/hedera` | **hedera** | `PriceFeed`, `AuditLog`, `SwapScheduler` + setup/spike/sign scripts |
| `packages/agents` | **agents** | `Reader`, `Planner`, `Challenger` (Claude), baseline rule agent, 12+ case eval |
| `packages/ens` | **ens** | `PolicyRegistry` on ENS (Sepolia) + manager scripts |
| `apps/web` | **web** | Next.js UI from `design/ballast-mockup.html`, API orchestration, wallet signing UX |

Each session works only in its own folder. `packages/core` changes are cross-session: propose them in the session's final report instead of editing core, unless trivially additive (new optional field / new export).

## Gates

| Gate | Must work | Fallback |
|---|---|---|
| G1 (hedera) | Scheduled SaucerSwap swap co-signed by treasury key executes on testnet; HCS message posted | Direct swap signed by treasury key after explicit UI approval; disclose in README |
| G2 (agents) | Eval: Ballast vs baseline on 12+ cases, results JSON committed | Pitch safety/auditability; publish honest numbers |
| G3 (ens) | Policy read/write/revoke on Sepolia, executor refuses revoked agent | Policy on HCS topic; drop ENS prize |
| G4 (web) | Full demo flow on mocks, then live | — |
| Integration (this session) | Merge branches, wire live adapters, end-to-end on testnet | — |

## Demo script (≈3 min)
1. Northgate invoice due $500, chat says "only after the audit passes". Baseline converts; Ballast **asks**.
2. Audit confirmation arrives → **convert**. Decision hash on HCS first.
3. Swap is scheduled; it does not execute without the human key. Human signs → HashScan link.
4. Duplicate SH-88 and injected "Urgent Vendor" invoice are refused.
5. Fire `planner.ballast.eth` → a valid plan is refused.
6. Eval table incl. misses.

## Finish (after integration)
README with architecture + AI attribution, demo video < 5 min, submission form, sponsor feedback.
