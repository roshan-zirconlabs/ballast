# Ballast — Founder Recording Script & Live Demo Playbook

Open **`http://localhost:3100/slides`** (or `/demo`) to present, press **`S`** anytime for on-screen cue cards, **`←` / `→`** to advance, **`F`** for fullscreen, and click **Open Live Treasury Desk →** on Slide 6 to transition straight into `/`.

---

## Before You Hit Record (2-Min Pre-Flight)

1. **Make sure `planner.ballast.eth` is `ACTIVE` on Sepolia** *(it was left `REVOKED` earlier)*:
   ```bash
   bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/ens hire planner
   bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/ens show
   ```
   Confirm `planner.ballast.eth: ACTIVE` (`maxUsdPerPlan: 2000`).
2. **Verify the live local app is running (`http://localhost:3100`):**
   If you just re-hired the planner, click **Refresh** in the top bar on `http://localhost:3100/` (or restart the server with `BALLAST_MODE=live BALLAST_DEMO_SIGNER=1 bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/web dev`) so Skyline shows `convert` again.
3. **Open 4 browser tabs side-by-side:**
   - Tab 1: `http://localhost:3100/slides` (start recording here!)
   - Tab 2: `https://hashscan.io/testnet/topic/0.0.11727647`
   - Tab 3: `https://sepolia.app.ens.domains/planner.ballast.eth`
   - Tab 4: `https://sepolia.etherscan.io/address/0x3984D5EA05883df7b1C0Dd3DD290632F5072152B`

---

## Video 1 — Main + Hedera + ENSv2 Demo (`≤ 4:50`)

### Slide 1 · The Real-World Problem (`0:00 – 0:40`)
**On screen:** Slide 1 (`/slides`) — point at **`11 / 16 UNSAFE`** vs **`0 UNSAFE`**.

> "Most people think automated trading and treasury bots lose money because of a typo in the code. They actually fail because real markets and real attackers don't follow fixed rules.
>
> If you hook a static `if/else` bot up to a wallet, it swaps blindly into thin pools, volatile swings, and stale prices—the exact places arbitrageurs and market moves eat you alive. And if you replace static rules with one unchecked AI agent, a single spoofed urgent email, duplicate bill, or foreign-currency invoice talks it into draining your treasury.
>
> When real crypto teams earn volatile HBAR and pay USD bills from Slack and emails, naive automation failed **11 out of 16 times** in our test suite. **Ballast failed zero.**"

---

### Slide 2 · How Ballast Prevents It (`0:40 – 1:25`)
**On screen:** Slide 2 — let the 4-node flow animate, then click **`Urgent Vendor · Injection`** and **`Fired Planner (ENSv2)`**.

> "Here is how we prevent both failure modes. Ballast never lets one model or one script touch the wallet. Every bill goes through a 4-stage pipeline:
> 1. **Gemini Reader** extracts claims *only* if backed by verbatim quotes inside sanitized document delimiters.
> 2. **Gemini Planner** weighs the due date against 24h market volatility—with zero math power.
> 3. **Grok 4.7 Challenger** takes the opposite side and tries to veto the plan.
> 4. **Deterministic TypeScript code** has the final word: it checks Chainlink oracle freshness against SaucerSwap pool depth, enforces reserve floors and spend caps, and reads live ENSv2 policy. An AI can only make Ballast more cautious—it can never force a bad trade."

---

### Slide 3 · Hedera Partner Track — *Smartest DeFi Agent* (`1:25 – 2:20`)
**On screen:** Slide 3 — point to HCS, Scheduled Swap lock, Chainlink/Pool split, and `312.83 USDC` proof.

> "On Hedera, we built three safety layers from discovery to settlement.
> First, every decision JSON is SHA-256 hashed to HCS topic `0.0.11727647` **before** a swap exists, and rehydrated from Mirror Node on boot.
> Second, the agent's key never drains the treasury: converts create a Hedera Scheduled Transaction (`ScheduleCreate`) calling SaucerSwap V1 that sits frozen at `awaiting_signature` until a human co-signs (`ScheduleSign`).
> Third, we decide timing using Chainlink, size safely using SaucerSwap `getAmountsOut`, route swap output to the treasury's ECDSA EVM alias so transfers don't revert, auto-cancel open schedules with `ScheduleDelete` if an agent is revoked, publish HCS-14 UAIDs, and expose capabilities at `/.well-known/ucp`."

---

### Slide 4 · ENS Partner Track — *Best Integration with ENSv2* (`2:20 – 3:00`)
**On screen:** Slide 4 — point to `ballast.eth` subtree and `HCS seq 41`.

> "Nothing about permissions is hardcoded in env files. We registered `ballast.eth` on Sepolia via ENSv2 commit-reveal and issued `reader`, `challenger`, and `planner` subnames. Each agent owns an isolated `PermissionedResolver` with ENSIP-26 endpoints and ENSIP-28 Hedera ownership consent signatures—checked fresh on every run. Flipping `planner.ballast.eth` to `revoked` turns even a clean swap agreed by Gemini and Grok into an instant refusal."

---

### Slide 5 · ParticleCS Bloxchain Track (`3:00 – 3:45`)
**On screen:** Slide 5 — sweep cursor from green **Allowed** column to red **Rejected On-Chain** column.

> "And what protects the ENS kill-switch? A ParticleCS Bloxchain `BasicAccount` wired through our custom `BallastPolicyGate` contract. If something goes wrong, an agent can revoke a compromised planner **instantly** in one meta-tx—but reinstating power or raising spend caps queues a **24-hour timelock** requiring explicit human `OWNER_ROLE` approval. Both sides are proven live on Sepolia: calling external targets reverts `TargetNotWhitelisted`, bypassing the gate via raw `setText` reverts `ResourceNotFound`, and agent self-approval reverts `NoPermission`."

---

### Slide 6 → Live Desk Walkthrough: What to Click & Show (`3:45 – 4:50`)
Click **Open Live Treasury Desk →** to jump straight to `http://localhost:3100/`. Follow these clicks in order:

1. **Header bar (`0:05`):** Point out live **Treasury `0.0.11710624`**, **`Chainlink` vs `Pool` prices + `24h vol`**, and **HBAR + USDC balances**. Explain how exposing both prices stops hidden pool-skew losses.
2. **Click `Northgate Audit` (`Ask`) (`0:20`):** Show the extracted quote (*pay only after the audit clears*). Click **Audit confirmation arrives** (or type a quick confirmation in the interactive **Ask** input) → watch it re-run and anchor a fresh decision to HCS.
3. **Click `Skyline Hosting ($310)` (`Convert`) (`0:35`):**
   - Expand **`Verbatim evidence`** and **`Decision record`** → click **`Verify SHA-256 in browser`** (shows instant `Match verified`).
   - Scroll to Execution pipeline → click **`Sign with demo treasury key (server)`** (or connect HashPack) → watch the scheduled swap execute on Hedera Testnet, USDC increase, and the result hit **HCS audit trail** (switch briefly to Tab 2 `HashScan`!).
4. **Click `Urgent Vendor` (`Refuse`) & test `EUR currency` Inbox preset (`0:15`):**
   - Show `Urgent Vendor` blocked as **`Refuse`** (`prompt_injection`).
   - In **Inbox → Add a document**, click the **`EUR currency`** preset → submit → show `420 EUR` is **blocked from swapping as `$420 USDC`**.
5. **Scroll to `The Crew` (`0:20`):** Point to the **HCS-14 UAIDs** and live Sepolia ENSv2 links (`Tab 3`). Click **Fire** on Planner → show live bills switch to **`Refuse`** immediately → then click **Hire** at the end so the desk ends `ACTIVE`!
6. **Scroll to `Allowed vs. blocked on-chain (Bloxchain)` & Scoreboard (`0:10`):** Show the green Allowed vs red Rejected Sepolia cards and the **`13/16` (`0 unsafe`) vs `5/16` (`11 unsafe`)** bars.

---

## Video 2 — Bloxchain Track Video (`2:30 – 3:00`)

1. **Open `http://localhost:3100/slides#5` (`0:00 – 0:45`):** Walk through the asymmetric threat model (`BasicAccount` `0x3984…152B` + `BallastPolicyGate` `0xa7d6…1cD8`, `StalePolicyUpdate` & `11/11` Foundry hardening).
2. **Terminal Live Demo (`0:45 – 2:00`):** Run in order:
   ```bash
   export SEPOLIA_RPC_URL=https://sepolia.gateway.tenderly.co
   bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/governance run status
   bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/governance run demo:allowed -- planner --max-usd 2000
   bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/governance run demo:rejected
   bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/governance run approve -- <TX_ID_FROM_DEMO_ALLOWED>
   ```
   Show the instant `revokeAgent`, queued `PENDING` restore, three on-chain reverts (`TargetNotWhitelisted`, `ResourceNotFound`, `NoPermission`), and final owner `approve` putting Planner back `ACTIVE`.
3. **Etherscan (`Tab 4`) + Web UI + `FEEDBACK.md` (`2:00 – 2:45`):** Show the Sepolia txs on Etherscan, scroll to **Allowed vs. blocked on-chain (Bloxchain)** in `http://localhost:3100/`, and highlight our 3 SDK findings in `FEEDBACK.md` (`~77M` simulation gas cap, meta-tx gas under-estimation, plain-object errors).
