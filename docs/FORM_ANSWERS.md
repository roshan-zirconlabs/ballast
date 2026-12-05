# Submission Form Answers

## ETHGlobal Submission Form

### Fields

| Field | Value |
|---|---|
| Repo | https://github.com/roshan-zirconlabs/ballast |
| Live demo | https://ballast-treasury.vercel.app |
| Pitch deck / Slides | `docs/slides.html` (open in browser → Save PDF) · `docs/SLIDES.md` |
| Video (Hedera) | VIDEO_LINK_HEDERA |
| Video (Bloxchain) | VIDEO_LINK_BLOXCHAIN |
| Prizes | Hedera "Smartest DeFi Agent"; ENS "Best Integration of AI Agents with ENSv2"; ParticleCS "Bloxchain" |
| AI tools | Claude Code (lead), Gemini and Grok via opencode, Google Antigravity CLI; at runtime Gemini + Grok |

### Short description (≤ 100 chars)

A treasury agent that reads messy bills, decides convert/wait/ask/refuse, and never moves money alone.

### Description

Small teams earn HBAR and pay bills in dollars. Ballast reads their invoices and chats, works out what is really owed, and decides whether to convert HBAR to USDC now, wait, ask a human, or refuse. Three models with different jobs check each other: a Reader (Gemini) extracts obligations with verbatim evidence, a Planner proposes a verdict, and a Challenger (Grok) argues against it. Code has the last word: sizing, reserves, oracle freshness and policy limits are computed deterministically, and an LLM can only make the outcome more cautious. Every decision is hashed to Hedera Consensus Service before anything moves. A convert becomes a Hedera scheduled transaction wrapping a SaucerSwap swap that executes only when the treasury's human key co-signs. Each agent's policy lives in ENS, so firing an agent is one record change.

On a 16-case eval of tricky bills (duplicates, prompt injection, conditional payments, amended amounts), Ballast scored 13/16 with 0 unsafe misses; a simple rule scored 5/16 with 11 unsafe misses.

### How it's made

TypeScript monorepo (pnpm). `@hashgraph/sdk` for HCS (write + Mirror Node history rehydration), ScheduleCreate/ScheduleSign/ScheduleDelete and ContractExecute against the SaucerSwap V1 router; Chainlink HBAR/USD feed via Hedera JSON-RPC; mirror node for status, topic audit verification, and ERC-20 Transfer logs (USDC out). Agents call Gemini and xAI Grok with per-role fallback chains, quota cooldowns, AsyncLocalStorage per-call provenance, and verbatim substring evidence checks. ENSv2 Permissioned Resolver subnames with ENSIP-26/28 records via viem. Bloxchain governed Account + `BallastPolicyGate` on Sepolia with per-agent resolver guards and monotonic timelock checks. Next.js 16 app with HashPack (WalletConnect) co-signing, client-side WebCrypto SHA-256 decision verification, interactive `ask` resolution, and `GET /.well-known/ucp` discovery. Notable hack: ECDSA-alias Hedera accounts must receive swap output at their EVM alias, not the long-zero address, or SaucerSwap reverts with "Safe token transfer failed!".

### Per-prize notes for the judges

- **Hedera:** testnet swap executed with a human co-signature (README "Full app run"), HCS audit trail with Mirror Node rehydration and in-browser WebCrypto SHA-256 verification, automatic `ScheduleDelete` cancellation if a planner is revoked, HCS-14 identities (seq 31–33), `GET /.well-known/ucp` capability discovery, eval 13/16 vs 5/16 with 0 unsafe.
  - Proof links: schedule [0.0.11730623](https://hashscan.io/testnet/schedule/0.0.11730623), swap [tx](https://hashscan.io/testnet/transaction/0.0.11727646-1796398240-990307990), audit topic [0.0.11727647](https://hashscan.io/testnet/topic/0.0.11727647) (decision seq 25, result seq 30, HCS-14 identities seq 31–33).
- **ENS:** `ballast.eth` + three agent subnames on Sepolia (ENSv2, ENSIP-26/28 profile & owned-account verification, a resolver per agent); no hard-coded values: the app reads each policy fresh from Sepolia, and firing the planner (`planner.ballast.eth`) makes the live app refuse every bill and cancel pending schedules. The hosted demo runs mock mode; say in the form that the live ENS run is in the video and README.
- **Bloxchain:** governed account on Sepolia guarded by `BallastPolicyGate` (timelock hardening + RFC 1035 label checks + per-agent resolver mapping); allowed and rejected actions (`TargetNotWhitelisted`, `ResourceNotFound`, `NoPermission`) verified on-chain and surfaced in the web UI; feedback in `FEEDBACK.md`.

---

## Bloxchain Feedback Form

(From `FEEDBACK.md` — full feedback document is also in `FEEDBACK.md` in the repo.)

### Found during the live Sepolia deployment (2026-12-05)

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
