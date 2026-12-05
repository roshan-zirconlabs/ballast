# Ballast — Partner-Prize Pitch Deck

9-slide deck tailored for **ETHGlobal Agentic Markets** partner tracks:
- **Hedera** — *Smartest DeFi Agent*
- **ENS** — *Best Integration of AI Agents with ENSv2*
- **ParticleCS** — *Bloxchain*

Open `docs/slides.html` in any browser to present (`←` / `→` keys) or click **Save PDF** (`Cmd+P`) to export a 16:9 PDF.

---

## Slide 1 — Ballast: Guardrailed Treasury Agent for Hedera, ENSv2 & Bloxchain
**Tagline:** *Read messy bills. Debate convert, wait, ask, or refuse. Never move money alone.*

- Built specifically around three guardrails judges can inspect on-chain:
  1. **Hedera (*Smartest DeFi Agent*):** Chainlink + SaucerSwap V1 + HCS audit hashing (`0.0.11727647`) + Scheduled Transactions (`ScheduleCreate` / `ScheduleSign` / `ScheduleDelete`) + HCS-14 UAIDs + `/.well-known/ucp`.
  2. **ENS (*Best Integration of AI Agents with ENSv2*):** Live Sepolia `ballast.eth` subtree (`reader` / `challenger` / `planner`), per-agent `PermissionedResolver`, ENSIP-26/28 + Hedera consent, live policy kill-switch.
  3. **ParticleCS (*Bloxchain*):** Governed Account (`0x3984…152B`) + `BallastPolicyGate` (`0xa7d6…1cD8`) enforcing asymmetric RBAC: instant agent fire vs. 24h timelocked human-approved restore.

---

## Slide 2 — Problem & Safety Architecture: LLMs Debate, Code Has the Last Word
**Problem:** Small crypto teams earn HBAR and pay USD bills across messy invoices & Slack threads. A single agent falls for prompt injections, duplicate invoices, or stale prices.

**4-Stage Pipeline (`Reader → Planner ↔ Challenger → Code`):**
1. **Reader (Gemini):** Extracts structured obligations with verbatim quote evidence; delimits untrusted docs and flags mismatches (`currency_mismatch`, `unknown_payee`, `prompt_injection`).
2. **Planner (Gemini):** Weighs due dates vs. HBAR volatility; proposes `convert | wait | ask | refuse` with **zero arithmetic**.
3. **Challenger (Grok 4.7):** Independent model that reviews raw source docs and can veto `convert`.
4. **Calculator & `finalVerdict` (Deterministic Code):** Fetches Chainlink oracle + SaucerSwap pool quote + live ENSv2 policy; an LLM can only make the verdict *more cautious*, never override code safety.

**Eval (16 adversarial cases):**
- Simple rule baseline: **5/16** correct (**11 unsafe misses** — moved money on duplicates, prompt injections, EUR bills)
- Ballast (Gemini + Grok 4.7): **13/16** correct (**0 unsafe misses**)
- Ballast (Gemini fallback): **15/16** correct (**0 unsafe misses**)

---

## Slide 3 — Hedera (*Smartest DeFi Agent*): Architecture & Financial Safety
How Ballast satisfies Hedera's Smartest DeFi Agent rubric end to end:

- **HCS Audit Before Execution (`0.0.11727647`):** Canonical decision JSON is SHA-256 hashed and published to HCS *before* scheduling any swap. App rehydrates audit history from Mirror Node (`readHistory`, `verifyDecision`) and provides in-browser WebCrypto SHA-256 verification.
- **Human Co-Signed Swaps (Hedera Schedule Service):** `ScheduleCreate` submits SaucerSwap V1 `swapExactETHForTokens` (`WHBAR 0.0.15058 → USDC 0.0.5449`, payer = treasury `0.0.11710624`). The operator key cannot execute alone — execution waits for human `ScheduleSign` (HashPack / Treasury signer).
- **Auto-Cancel on Revocation (`ScheduleDelete`):** Firing the planner automatically cancels awaiting scheduled swaps.
- **Oracle + Pool Separation & Alias Fix:** Decides on Chainlink HBAR/USD (`0x59bC...92B4a`) + 24h volatility (`vol24h`), sizes at SaucerSwap V1 (`0.0.19264`) `getAmountsOut`, and routes swap output to the treasury's ECDSA EVM alias (avoiding long-zero `"Safe token transfer failed!"` reverts).
- **HCS-14 Identities + UCP Discovery:** All 3 agent UAIDs anchored to HCS (seq `31–33`) and served alongside `GET /.well-known/ucp`.

---

## Slide 4 — Hedera Proof on Testnet (Verified On-Chain)
Real end-to-end Hedera testnet execution (no mocks):

- **Accounts & Topic:** Treasury `0.0.11710624` · Operator `0.0.11727646` · Audit Topic `0.0.11727647`
- **Live Full Run (`Skyline Hosting`, `$310` invoice):**
  1. Decision hashed & logged to HCS (`seq 25`)
  2. Swap scheduled on Hedera (`0.0.11730623`) at status `awaiting_signature`
  3. Human co-signed → executed (`0.0.11727646-1796398240-990307990`): `125.25 HBAR` (+`0.70 HBAR` fee) → **`312.830095 USDC`**
  4. Settlement result logged to HCS (`seq 30`)
- **Smoke Test Proof:** `1 HBAR` swap scheduled (`0.0.11727702`) → `2.500310 USDC` (`0.0.11727646-1796383327-955342429`)
- **Identity Proof:** Reader / Challenger / Planner HCS-14 UAIDs anchored at HCS `seq 31–33`.

---

## Slide 5 — ENS (*Best Integration of AI Agents with ENSv2*): Live Sepolia Policy & Discovery
How Ballast uses real ENSv2 primitives instead of hardcoded config:

- **Parent & Subtree Fleet (`ballast.eth` on Sepolia):**
  - Parent registered programmatically via commit-reveal (`0xb11f540fd93a7c5cb44b17fa9c1eb3ff710e2e76c3ef6fcbfea3be35e241d051`, paid in Sepolia MockUSDC).
  - Three subnames managed via `UserRegistry`: `reader.ballast.eth`, `challenger.ballast.eth`, `planner.ballast.eth` (active until `2027-01-04`).
- **Enhanced Access Control (Per-Agent `PermissionedResolver`):**
  - Each subname gets its own `PermissionedResolver` with key-scoped `grantSetterRoles` (`ROLE_SET_TEXT`) isolating write privileges per role.
- **ENSIP-26 (`endpoints`) & ENSIP-28 (`ownedAccounts`) + Consent:**
  - `resolveProfile()` checks capability endpoints, deduplicated `ownedAccountData`, and Hedera operator consent signatures via Sepolia `UniversalResolver` (`0xeeeeeeee14d718c2b47d9923deab1335e144eeee`), with `{ fresh: true }` auth checks (`verifyRoleSignature`).
- **Live Runtime Policy Enforcement (Kill Switch):**
  - Executor reads `ballast.status`, `ballast.role`, `ballast.maxUsdPerPlan`, `ballast.updatedAt` live on every run.
  - Firing `planner.ballast.eth` instantly switched live app decisions to `refuse` (HCS `seq 41`) and cancels pending schedules.

---

## Slide 6 — ParticleCS (*Bloxchain*): Asymmetric Governance via `BallastPolicyGate`
On-chain control plane preventing rogue fleet agents from escalating their own ENS permissions:

- **Deployed Governed Account:** Official `BasicFactory` clone [`0x3984D5EA05883df7b1C0Dd3DD290632F5072152B`](https://sepolia.etherscan.io/address/0x3984D5EA05883df7b1C0Dd3DD290632F5072152B) owns `planner.ballast.eth` setter roles through [`BallastPolicyGate.sol`](https://sepolia.etherscan.io/address/0xa7d62828e26d23d32940959e243877B4a3901cD8).
- **Asymmetric Safety Rules:**
  - **Fire is Instant:** `FLEET_AGENT_ROLE` can call `revokeAgent(bytes,string)` (`0xba916423`) via `requestAndApproveExecution` in one meta-tx (`active = false`).
  - **Rehire / Cap Raise Requires Human + Time:** `setPolicy(bytes,bool,uint256,string)` (`0xd8bf18d5`) must go through `executeWithTimeLock` (24h timelock) and explicit `OWNER_ROLE` `approveTimeLockExecution`.
  - **Raw Resolver Bypass Blocked:** Raw `PermissionedResolver.setText` selector (`0xc7279f88`) is *not* registered in Bloxchain RBAC — only the narrow gate selectors are allowlisted.
- **Contract Hardening & Builder Feedback (`FEEDBACK.md`):**
  - Hardened `BallastPolicyGate.sol` with monotonic `lastUpdatedAt` (`StalePolicyUpdate`), RFC 1035 DNS label bounds (`<= 63`), `setAgentResolver` routing, and indexed events (**11/11 Foundry tests**, including 256 fuzz runs).
  - Documented actionable Sepolia SDK findings in `FEEDBACK.md` (~77M clone simulation gas cap on public RPCs, meta-tx gas estimation, plain-object error wrapping).

---

## Slide 7 — Bloxchain Proof Matrix: Allowed vs. Rejected On-Chain
Exact Sepolia transactions proving both allowed governance transitions and rejected bypass attempts:

| Outcome | Action | On-Chain Result & Proof |
|---|---|---|
| **Allowed (Instant)** | Fleet agent fires planner (`revokeAgent`) | Meta-tx executed [`0xbb78a9b2…cb53b`](https://sepolia.etherscan.io/tx/0xbb78a9b2462fe2a83b4e908da4d990c25a114283a8b5e27494976eb9264cb53b) → `planner.ballast.eth` revoked → live swap refused (HCS `seq 41`) |
| **Held (24h Timelock)** | Fleet agent requests planner rehire (`setPolicy`, `$2,000`) | Queued `PENDING` [`0xb4106377…78eca`](https://sepolia.etherscan.io/tx/0xb410637745b7ab1e0b30944f50074e2970e91ad98f90976c5caf86bcc2178eca) → held until owner approval |
| **Approved (Owner)** | Human `OWNER_ROLE` signs `approveTimeLockExecution` | Executed [`0xa64494c0…3f93`](https://sepolia.etherscan.io/tx/0xa64494c014883d777cabb2aad5b06934891e35c4e7e33e834a1d095953553f93) → planner reinstated (`ACTIVE`, `$2,000` cap) |
| **Rejected On-Chain** | Agent calls non-allowlisted target | Reverted **`TargetNotWhitelisted`** [`0xb2c18f7a…0c152`](https://sepolia.etherscan.io/tx/0xb2c18f7a3af27844b4c14f0da8d0888c91b939862980f4d3479095607290c152) |
| **Rejected On-Chain** | Agent tries raw `setText(bytes,string,string)` bypass | Reverted **`ResourceNotFound`** [`0x505e1dee…7054`](https://sepolia.etherscan.io/tx/0x505e1dee5ca4c3ef31b0c185426ed4df2e4efac6274b4260a8110e32bbbe7054) |
| **Rejected On-Chain** | Agent tries approving its own timelocked restore | Reverted **`NoPermission`** [`0x07c4406f…1290`](https://sepolia.etherscan.io/tx/0x07c4406fe0976eef66cdc8f30ce5c67410f4cd28daef803c42461d48c1ff1290) |

---

## Slide 8 — Verification, Web Desk & Transparent Limits
- **Automated Verification:** **197 Vitest tests** passing across 6 TypeScript packages (`core` 11, `agents` 72, `ens` 30, `governance` 15, `hedera` 37, `apps/web` 32) + **11 Foundry contract tests** (`forge test`, 256 fuzz runs) + workspace `tsc --noEmit`.
- **Judge-Ready Desk (`apps/web`):**
  - Verbatim quote + Council debate inspector + client-side WebCrypto SHA-256 verification against HCS payload hashes.
  - Interactive `ask` resolution + Bloxchain `Allowed vs. blocked on-chain` proofs panel + `GET /.well-known/ucp`.
  - Clean separation: hosted Vercel URL runs **mock mode** (clearly labeled `"Simulated testnet"`, no leaked keys); live mode connects to Hedera Testnet + Sepolia ENSv2/Bloxchain.
- **Explicit Known Limits:**
  - Hosted Vercel demo uses mock mode on purpose; live proof comes from HCS/Sepolia explorer links & local demo video.
  - Testnet SaucerSwap WHBAR/USDC pool is mispriced relative to Chainlink (`oracle` used for verdict timing, `pool` used for sizing, surfaced in header).
  - Live Sepolia `BallastPolicyGate` governs `planner.ballast.eth` (the agent whose revocation cancels swaps).

---

## Slide 9 — Judge Verification Links
- **GitHub Repo:** https://github.com/roshan-zirconlabs/ballast
- **Public Demo (Mock Mode + Verified Proofs Panel):** https://ballast-treasury.vercel.app
- **Hedera Testnet:** Audit Topic [`0.0.11727647`](https://hashscan.io/testnet/topic/0.0.11727647) · Live Schedule [`0.0.11730623`](https://hashscan.io/testnet/schedule/0.0.11730623) · Executed Swap [`0.0.11727646-1796398240-990307990`](https://hashscan.io/testnet/transaction/0.0.11727646-1796398240-990307990)
- **ENSv2 Sepolia:** [`ballast.eth`](https://sepolia.app.ens.domains/ballast.eth) · [`reader.ballast.eth`](https://sepolia.app.ens.domains/reader.ballast.eth) · [`challenger.ballast.eth`](https://sepolia.app.ens.domains/challenger.ballast.eth) · [`planner.ballast.eth`](https://sepolia.app.ens.domains/planner.ballast.eth) · [Parent Register Tx](https://sepolia.etherscan.io/tx/0xb11f540fd93a7c5cb44b17fa9c1eb3ff710e2e76c3ef6fcbfea3be35e241d051)
- **Bloxchain Sepolia:** Account [`0x3984…152B`](https://sepolia.etherscan.io/address/0x3984D5EA05883df7b1C0Dd3DD290632F5072152B) · `BallastPolicyGate` [`0xa7d6…1cD8`](https://sepolia.etherscan.io/address/0xa7d62828e26d23d32940959e243877B4a3901cD8) · `FEEDBACK.md`
