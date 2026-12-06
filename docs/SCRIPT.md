# Ballast — Founder Recording Script & Live Demo Playbook

Open **`http://localhost:3100/slides`** (or `/demo`) to present, press **`S`** anytime for on-screen cue cards, **`←` / `→`** to advance, **`F`** for fullscreen, and click **Open Live Treasury Desk →** on Slide 7 to transition straight into `/`.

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

### Slide 01 · Why Most Bots Online Lose Money (`0:00 – 0:40`)
**On screen:** Pure problem slide (no Ballast spoiler yet) — point through cards `01 → 02 → 03` and **`11 / 16 UNSAFE`**.

> "Most people who try trading or treasury bots online end up losing money—not because of a typo in the code, but because static scripts meet live markets and real attackers.
>
> A static `if/else` bot blindly obeys fixed rules: when whales swing pool liquidity, prices skew from oracles, or volatility spikes, rigid code keeps swapping at terrible prices. And if you replace rigid scripts with an unchecked AI connected straight to your wallet, one spoofed urgent invoice, duplicate bill, or foreign-currency email talks it into draining your funds. In our 16-case benchmark, standard automation failed **11 times**."

---

### Slide 02 · Meet Ballast: Solution + Animated Council (`0:40 – 1:25`)
**On screen:** Wait for the 4 stages (`01 → 04`) to animate, then click **`Urgent Vendor · Injection`** and **`Fired Planner (ENSv2)`**.

> "That's why we built **Ballast**—specifically for teams earning volatile HBAR while owing recurring USD bills across messy chats and invoices.
>
> Instead of trusting one bot with a wallet key, four stages check each other:
> 1. **Gemini Reader** extracts claims verbatim inside sanitized document delimiters.
> 2. **Gemini Planner** weighs due dates against 24h volatility—with zero arithmetic power.
> 3. **Grok 4.7 Challenger** takes the adversarial view and tries to veto it.
> 4. **Deterministic TypeScript code** has the last word: checking Chainlink vs SaucerSwap pool sizing, reserve floors, and live ENSv2 permissions. An AI can only pause or refuse—it can never force a bad swap."

---

### Slide 03 · Hedera Partner Track — *Smartest DeFi Agent* (`1:25 – 2:15`)
**On screen:** Slide 03 — point to HCS-first, two-key Schedule Service, Chainlink/Pool split, and `312.83 USDC` proof.

> "On Hedera, we anchor every decision JSON (SHA-256) to HCS topic `0.0.11727647` **before** any swap exists, and rehydrate from Mirror Node on boot.
>
> Agents never move treasury HBAR alone: converts submit a Hedera Scheduled Transaction (`ScheduleCreate`) calling SaucerSwap V1 that sits frozen at `awaiting_signature` until a human co-signs (`ScheduleSign`). We decide timing via Chainlink, size at SaucerSwap `getAmountsOut`, route output to the ECDSA EVM alias, auto-cancel open swaps via `ScheduleDelete` on revocation, publish HCS-14 UAIDs, and expose `/.well-known/ucp`."

---

### Slide 04 · ENS Partner Track — *Best Integration with ENSv2* (`2:15 – 2:55`)
**On screen:** Slide 04 — point to `ballast.eth` subtree (`reader`, `challenger`, `planner`) and `HCS seq 41`.

> "Nothing about permissions is hardcoded. We registered `ballast.eth` on Sepolia via ENSv2 commit-reveal and issued `reader`, `challenger`, and `planner` subnames—each with an isolated `PermissionedResolver`, ENSIP-26 endpoints, and ENSIP-28 Hedera ownership consent read fresh on every run. Flipping `planner.ballast.eth` to `revoked` turns even a clean swap agreed by both Gemini and Grok into an instant refusal (`HCS seq 41`)."

---

### Slide 05 · ParticleCS Bloxchain Track (`2:55 – 3:35`)
**On screen:** Slide 05 — sweep cursor from green **Allowed** column to red **Rejected On-Chain** column.

> "Guarding that ENS kill-switch is a ParticleCS Bloxchain `BasicAccount` wired through `BallastPolicyGate`. An agent fires a rogue planner **instantly** in one meta-tx—but reinstating power or raising spend caps queues a **24-hour timelock** needing human `OWNER_ROLE` approval. Both sides are proven live on Sepolia: calling unallowlisted targets reverts `TargetNotWhitelisted`, raw `setText` bypasses revert `ResourceNotFound`, and agent self-approval reverts `NoPermission`."

---

### Slide 06 · Benchmark & Proof Scorecard (`3:35 – 4:00`)
**On screen:** Slide 06 — `5/16 (11 unsafe)` vs `13/16 (0 unsafe)` vs `15/16 (0 unsafe)` + `198` Vitest + `11/11` Foundry.

> "Across our 16-case adversarial suite, rigid automation lost money 11 times. Ballast hit 13/16 with Grok challenging—and 15/16 on Gemini fallback—with **zero unsafe swaps**. Every miss stayed safe."

---

### Slide 07 → Live Desk Walkthrough: What to Click (`4:00 – 4:50`)
Click **Open Live Treasury Desk →** to jump straight to `http://localhost:3100/`. Follow these clicks in order:

1. **Header bar (`0:05`):** Point out **Treasury `0.0.11710624`**, **`Chainlink` vs `Pool` price + `24h vol`**, and **HBAR + USDC balances**.
2. **`Northgate Audit` (`Ask`) (`0:15`):** Show the condition (*pay only after the audit clears*). Click **`Audit confirmation arrives`** (or submit a reply in the **Ask** box) → re-runs & logs to HCS.
3. **`Skyline Hosting ($310)` (`Convert`) (`0:25`):** Open **`Verbatim evidence`** → expand **`Decision record`** → click **`Verify SHA-256 in browser`** (`Match verified`) → click **`Sign with demo treasury key (server)`** (or HashPack) → show USDC balance update & **HCS audit trail** (`Tab 2`).
4. **`Urgent Vendor` (`Refuse`) + `EUR currency` Preset (`0:10`):** Show `Urgent Vendor` refused (`prompt_injection`), then click **`EUR currency`** in Inbox → submit → show `420 EUR` won't convert as `$420 USDC`.
5. **The Crew (`ENSv2` + `HCS-14`) (`0:15`):** Show UAIDs + live ENS links (`Tab 3`), click **`Fire`** on Planner → live bills turn **`Refuse`** → click **`Hire`** back at the end.
6. **`Allowed vs. blocked on-chain (Bloxchain)` (`0:05`):** Scroll down briefly to show the live Sepolia proof cards.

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
3. **Etherscan (`Tab 4`) + Web UI + `FEEDBACK.md` (`2:00 – 2:45`):** Show Sepolia txs on Etherscan, scroll to **Allowed vs. blocked on-chain (Bloxchain)** in `http://localhost:3100/`, and highlight our 3 SDK findings in `FEEDBACK.md` (`~77M` simulation gas cap, meta-tx gas under-estimation, plain-object errors).
