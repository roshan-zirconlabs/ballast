# What's left for submission (written 2026-12-05)

Everything technical is built, deployed and verified on-chain. What remains is publishing, recording and
forms. Do the steps in order; each says who does it.

## 0. Check the names yourself (2 min)

ENS on Sepolia uses the normal **`.eth`** names (there is no `.sepolia` ending). The Sepolia ENS app is a
separate site from the mainnet one, so the same name can exist on both networks independently.

| Check | Link |
|---|---|
| Parent name | https://sepolia.app.ens.domains/ballast.eth |
| Agents | https://sepolia.app.ens.domains/reader.ballast.eth · …/challenger.ballast.eth · …/planner.ballast.eth |
| Registration tx | https://sepolia.etherscan.io/tx/0xb11f540fd93a7c5cb44b17fa9c1eb3ff710e2e76c3ef6fcbfea3be35e241d051 |
| From the terminal | `bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/ens show` |

Expiry: `ballast.eth` 1 year; the agent subnames expire **2027-01-04** (30 days, set by `register.ts`),
after judging. Use the Sepolia app, not app.ens.domains (mainnet): our names are not on mainnet, and
`ballast.eth` there is a different, unrelated name.

## 1. Put the code on GitHub — DONE

Pushed to `https://github.com/roshan-zirconlabs/ballast` (`git remote -v` configured; `.env.local`, `.vercel`, `briefs/`, `packages/ens/.env.agents` are git-ignored; `.dai-keys` has names only).

## 1b. Partner-prize slides & script — READY

- **Inside the app:** open `http://localhost:3100/slides` (or `/demo`, or click **Pitch deck** in the top nav) for the animated 6-slide presentation with live scenario playback, built-in teleprompter (`S` key), and 1-click transition to `/`.
- **Full presenter script:** `docs/SCRIPT.md` (matches the in-app teleprompter and includes live `/` walkthrough cues).
- **Standalone / PDF export:** `docs/slides.html` (click **Save PDF** / `Cmd+P`) and `docs/SLIDES.md`.

## 2. Before recording (5 min)

- Restart the live app so it decides fresh (the running copy still shows the "planner fired" state):
  ```bash
  BALLAST_MODE=live BALLAST_DEMO_SIGNER=1 bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/web dev
  ```
  Open http://localhost:3100. Each restart posts new decisions to HCS and may schedule a swap; nothing
  moves until you sign.
- Optional, HashPack co-signing instead of the demo button: free project id at cloud.reown.com →
  `NEXT_PUBLIC_WC_PROJECT_ID=...` in `apps/web/.env.local`, restart.
- Have these tabs open: HashScan topic `0.0.11727647`, the ENS planner page, Etherscan for the
  Bloxchain account `0x3984D5EA05883df7b1C0Dd3DD290632F5072152B`.

## 3. Record two videos (you)

Shot lists with timings: `docs/SUBMISSION.md`.

- **Hedera, ≤ 5 min:** ask → convert → HCS → scheduled swap → you co-sign → USDC received → refusals →
  fire planner → scoreboard.
- **Bloxchain, 2–4 min:** governed account; fire is instant; rehire is held until the owner approves;
  three actions rejected on-chain. All tx links are in README "Live on Sepolia". To re-run live
  (costs ~0.0001 test ETH):
  ```bash
  export SEPOLIA_RPC_URL=https://sepolia.gateway.tenderly.co
  ```
  ```bash
  bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/governance run demo:allowed -- planner --max-usd 2000
  ```
  ```bash
  bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/governance run demo:rejected
  ```
  then `run approve -- <txId it printed>` to reinstate the planner. **Always end with the planner ACTIVE**
  (check with `ens show`), or the live app refuses every bill.
- Upload both (YouTube unlisted or Loom).

## 4. ETHGlobal submission form (you)

Copy from `docs/SUBMISSION.md`: short description, description, how it's made.

| Field | Value |
|---|---|
| Repo | the GitHub URL from step 1 |
| Live demo | https://ballast-treasury.vercel.app |
| Videos | the two links from step 3 |
| Prizes | Hedera "Smartest DeFi Agent"; ENS "Best Integration of AI Agents with ENSv2"; ParticleCS "Bloxchain" |
| AI tools | Claude Code (lead), Gemini and Grok via opencode, Google Antigravity CLI; at runtime Gemini + Grok |

Per-prize notes for the judges:
- **Hedera:** testnet swap executed with a human co-signature (README "Full app run"), HCS audit trail,
  HCS-14 identities (seq 31–33), eval 13/16 vs 5/16 with 0 unsafe.
- **ENS:** `ballast.eth` + three agent subnames on Sepolia (ENSv2, ENSIP-26/28 records, a resolver per
  agent); no hard-coded values: the app reads each policy live, and the fired planner made the live app
  refuse a valid plan (HCS seq 41). The hosted demo runs mock mode; say in the form that the live ENS
  run is in the video and README.
- **Bloxchain:** governed account on Sepolia; allowed and rejected actions on-chain (README links);
  feedback in `FEEDBACK.md`.

## 5. Bloxchain feedback form (you)

Paste from `FEEDBACK.md` (the last section has this deployment's findings).

## Known limits (be upfront if asked)

- Hosted demo = mock mode (no keys on a public server). Live runs are local; proof is on-chain.
- The testnet SaucerSwap pool is mispriced vs Chainlink; the app decides at the oracle and sizes at the pool,
  and says so on screen.
- The Bloxchain gate governs the planner's policy (the agent whose revocation the executor enforces);
  reader and challenger are changed by the ENS manager directly.
