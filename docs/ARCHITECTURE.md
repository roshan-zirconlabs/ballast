# Ballast Architecture

This document details the architecture, data flow, and lifecycle states of Ballast.

## System Architecture Diagram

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

## Package Overview

| Path | Package | Implements |
|---|---|---|
| `packages/core` | `@ballast/core` | Shared domain types, ports, calculator, decision hashing, and fixtures |
| `packages/hedera` | `@ballast/hedera` | Price feed, audit log, swap scheduler, and testnet setup/sign scripts |
| `packages/agents` | `@ballast/agents` | Reader, Planner, Challenger roles, baseline rule agent, and 16-case evaluation suite |
| `packages/ens` | `@ballast/ens` | ENSv2 Permissioned Resolver policy registry on Sepolia and manager scripts |
| `packages/governance` | `@ballast/governance` | Bloxchain governed manager account integration |
| `apps/web` | `@ballast/web` | Next.js management UI, API orchestration, and wallet signing workflow |

## Decision Pipeline & Guardrails

1. **Reader:** Transforms raw source documents into structured obligations with verified quote strings. Code validates that every citation is an exact substring.
2. **Planner:** Considers obligation status, due dates, and market volatility to recommend a verdict (`convert`, `wait`, `ask`, `refuse`). The Planner does not perform arithmetic.
3. **Challenger:** Reviews documents independently when a conversion is planned and can issue a veto.
4. **Calculator & Final Verdict:** Deterministic code validates oracle pricing, slippage limits, reserve thresholds, and agent policies. Code enforces the rule that LLMs can only make outcomes more cautious.

## Execution State Machine

The execution lifecycle transitions through the following states (`ExecState` in `packages/core/src/types.ts`):

- `none`: Initial state with a reason string.
- `logged`: Decision hash successfully recorded to Hedera Consensus Service (HCS).
- `scheduled`: Swap scheduled on-chain via Hedera Schedule Service with an expiration time.
- `awaiting_signature`: Awaiting co-signature from the human treasury key.
- `executed`: Scheduled transaction successfully executed on-chain with transaction ID and output amounts.
- `failed`: Execution failed with an error reason.
- `expired`: Scheduled transaction expired without execution.
- `rejected`: Plan or execution rejected by guardrails or policy.
