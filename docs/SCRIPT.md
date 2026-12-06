# Ballast — Recording & Live Demo Presenter Script

Use `/slides` (or `/demo`) inside the app (`http://localhost:3100/slides`) while recording. Press **`S`** inside `/slides` to toggle the built-in teleprompter per slide, **`←`/`→`** to advance, **`F`** for fullscreen, and click **Open Live Treasury Desk →** on Slide 6 (or use **← Live Desk** in the header) to switch straight into `/`.

> **Before hitting Record:** make sure `planner.ballast.eth` is `ACTIVE` (`pnpm --filter @ballast/ens show`) before starting the live app; fire it mid-demo to prove the kill-switch live, and reinstate it at the end.

---

## Video 1 — Hedera & Partner Overview (`≤ 4:45`)

### Slide 1 · The Problem (`0:00 – 0:35`)
**Show:** Slide 1 (`http://localhost:3100/slides`) — point at `11 / 16 UNSAFE` vs `0 UNSAFE`.

> "Small crypto teams earn treasury revenue in volatile HBAR while owing bills in USDC. Today those bills arrive across messy PDFs, emails, and Slack threads. If you connect a single AI agent or rule directly to a wallet, one prompt injection, one duplicate invoice, or one foreign-currency bill triggers an unintended swap. Across 16 adversarial test cases, a simple rule made **11 unsafe misses**—moving money wrongly 11 times. Ballast made **zero**."

---

### Slide 2 · Multi-Agent Council + Deterministic Gate (`0:35 – 1:20`)
**Show:** Slide 2 — wait for flow animation (`Reader → Planner → Challenger → Code`), then click **Urgent Vendor · Injection** and **Fired Planner (ENSv2)**.

> "Ballast separates reasoning from authority across four steps. First, Gemini Reader extracts obligations using verbatim quotes inside sanitized document tags—flagging duplicates, currencies, and injections. Next, Gemini Planner checks due dates and volatility without touching arithmetic. Third, an independent model—Grok 4.7 as Challenger—tries to veto the plan. Finally, deterministic TypeScript code computes sizing, oracle freshness, reserves, and live ENSv2 policy. An LLM can **only** make a decision more cautious—even if all three models fail, code enforces hard refusals."

---

### Slide 3 · Hedera Track — Smartest DeFi Agent (`1:20 – 2:15`)
**Show:** Slide 3 — point at the 3 cards (`SHA-256 → HCS`, `ScheduleCreate/Sign/Delete`, `Oracle + Pool + ECDSA EVM Alias`) and bottom proof bar (`312.83 USDC` / `/.well-known/ucp`).

> "On Hedera, Ballast implements safety from discovery to settlement. Before any swap is scheduled, the canonical decision is SHA-256 hashed to HCS topic `0.0.11727647` and rehydrated via Mirror Node on restart. For swaps, our agent submits a Hedera `ScheduleCreate` wrapping SaucerSwap V1—it stays frozen at `awaiting_signature` until a human co-signs with `ScheduleSign`. We use Chainlink HBAR/USD to decide timing, SaucerSwap `getAmountsOut` to size slippage safely, send output to the treasury's ECDSA EVM alias instead of long-zero, auto-cancel via `ScheduleDelete` if revoked, publish HCS-14 UAIDs, and expose capabilities at `/.well-known/ucp`."

---

### Slide 4 · ENSv2 Track — Live Sepolia Policy Kill-Switch (`2:15 – 2:55`)
**Show:** Slide 4 — point at `ballast.eth` subtree (`reader`, `challenger`, `planner`) and `HCS seq 41`.

> "Nothing about permissions is hardcoded. Ballast registered `ballast.eth` on Sepolia via ENSv2 commit-reveal and issued subnames for Reader, Challenger, and Planner—each with its own `PermissionedResolver`, ENSIP-26 endpoints, and ENSIP-28 Hedera ownership consent. The executor reads those ENS text records fresh on every run: flipping `planner.ballast.eth` to `revoked` turns valid swaps into immediate refusals."

---

### Slide 5 · Bloxchain Track — Allowed vs. Rejected Governance (`2:55 – 3:30`)
**Show:** Slide 5 — sweep cursor from mint `Allowed` column to tomato `Rejected On-Chain` column.

> "Controlling that ENS kill-switch is a ParticleCS Bloxchain governed `BasicAccount` wired to our `BallastPolicyGate` contract. A fleet agent can revoke a rogue planner **instantly** in one meta-transaction, while reinstating or raising spend caps waits behind a **24-hour timelock** requiring human `OWNER_ROLE` approval. And we proved bypasses revert on-chain: unallowlisted targets hit `TargetNotWhitelisted`, raw `setText` calls hit `ResourceNotFound`, and agent self-approvals hit `NoPermission`."

---

### Slide 6 → Live Treasury Desk Walkthrough (`3:30 – 4:45`)
**Action:** Click **Open Live Treasury Desk →** to transition seamlessly into `http://localhost:3100/`.

1. **Header (`0:05`):** Point out live Treasury `0.0.11710624`, Chainlink vs Pool price, `24h` volatility, HBAR + USDC balance.
2. **Northgate `Ask` (`0:15`):** Show how Northgate stops at **Ask** because of an audit condition, then click **Audit confirmation arrives** (or type confirmation in the inline Ask box) → re-evaluates & hashes decision to HCS.
3. **Skyline `Convert` & Co-sign (`0:30`):** Open `Verbatim evidence`, expand `Decision record` and click **Verify SHA-256 in browser** (`Match verified`), then co-sign the scheduled swap (`ScheduleSign` / demo treasury signer) → watch Hedera Mirror Node confirm `USDC` arrival and log result to HCS.
4. **Refusals + ENS Kill-Switch (`0:20`):** Briefly click `Duplicate` & `Urgent Vendor` (**Refuse**), scroll to **Crew** to show `HCS-14` UAIDs + live ENS status, fire Planner → watch valid bills immediately turn into **Refuse** (and re-hire afterward!).
5. **Bloxchain & Eval Footer (`0:10`):** Show **Allowed vs. blocked on-chain (Bloxchain)** proofs and **`13/16` (`0 unsafe`) vs `5/16` (`11 unsafe`)**.

---

## Video 2 — Bloxchain Track Focused (`2:30 – 3:30`)

1. **Open Slide 5 (`/slides#5` or click `05` tab, `0:00 – 0:45`):** Explain why agent permissions shouldn't allow self-escalation (`BallastPolicyGate.sol` + `BasicAccount` `0x3984…152B` + gate `0xa7d6…1cD8`), instant `revokeAgent` vs. 24h timelocked `setPolicy`, and Foundry hardening (`StalePolicyUpdate`, `11/11` tests).
2. **Terminal Live Run (`0:45 – 2:00`):** Run `status`, `demo:allowed -- planner --max-usd 2000` (show instant revoke + queued restore), `demo:rejected` (show `TargetNotWhitelisted`, `ResourceNotFound`, `NoPermission`), then `approve -- <txId>` to reinstate the planner.
3. **Etherscan & Desk Proofs (`2:00 – 2:45`):** Show Sepolia tx links and scroll to **Allowed vs. blocked on-chain (Bloxchain)** in `http://localhost:3100/` + mention `FEEDBACK.md` (`~77M` gas simulation cap, meta-tx gas estimation, plain-object errors).
