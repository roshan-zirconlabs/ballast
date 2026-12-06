# Submission kit

## Links
- Live demo (mock mode, no keys, nothing touches a chain): https://ballast-treasury.vercel.app
- GitHub repo: https://github.com/roshan-zirconlabs/ballast
- In-app interactive presentation & script: `/slides` (alias `/demo`) inside the web app + `docs/SCRIPT.md`
- Standalone deck / PDF export: `docs/slides.html` (interactive 16:9 deck, Print → Save as PDF) and `docs/SLIDES.md`
- Hedera testnet proof: schedule [0.0.11730623](https://hashscan.io/testnet/schedule/0.0.11730623),
  swap [tx](https://hashscan.io/testnet/transaction/0.0.11727646-1796398240-990307990),
  audit topic [0.0.11727647](https://hashscan.io/testnet/topic/0.0.11727647) (decision seq 25, result seq 30,
  HCS-14 identities seq 31–33)
- Repo README: decision logic, architecture, eval numbers, Bloxchain Allowed vs. Rejected Sepolia proofs

## Short description (≤ 100 chars)
A treasury agent that reads messy bills, decides convert/wait/ask/refuse, and never moves money alone.

## Description
Small teams earn HBAR and pay bills in dollars. Ballast reads their invoices and chats, works out what is
really owed, and decides whether to convert HBAR to USDC now, wait, ask a human, or refuse. Three models
with different jobs check each other: a Reader (Gemini) extracts obligations with verbatim evidence, a
Planner proposes a verdict, and a Challenger (Grok) argues against it. Code has the last word: sizing,
reserves, oracle freshness and policy limits are computed deterministically, and an LLM can only make the
outcome more cautious. Every decision is hashed to Hedera Consensus Service before anything moves. A
convert becomes a Hedera scheduled transaction wrapping a SaucerSwap swap that executes only when the
treasury's human key co-signs. Each agent's policy lives in ENS, so firing an agent is one record change.

On a 16-case eval of tricky bills (duplicates, prompt injection, conditional payments, amended amounts),
Ballast scored 13/16 with 0 unsafe misses; a simple rule scored 5/16 with 11 unsafe misses.

## How it's made
TypeScript monorepo (pnpm). `@hashgraph/sdk` for HCS, ScheduleCreate/ScheduleSign and ContractExecute
against the SaucerSwap V1 router; Chainlink HBAR/USD feed via Hedera JSON-RPC; mirror node for status and
ERC-20 Transfer logs (USDC out). Agents call Gemini and xAI Grok with per-role fallback chains and record
which model answered. ENSv2 Permissioned Resolver subnames with ENSIP-26/28 records via viem. Bloxchain
governed Account for the fleet manager. Next.js 16 app with HashPack (WalletConnect) co-signing. Notable
hack: ECDSA-alias Hedera accounts must receive swap output at their EVM alias, not the long-zero address,
or SaucerSwap reverts with "Safe token transfer failed!".

## Demo video, Hedera (≤ 5 min)
| t | Show | Say |
|---|---|---|
| 0:00 | Desk header | "Ballast holds HBAR and pays dollar bills. It never moves money alone." |
| 0:20 | Northgate card: **Ask** | "The chat says pay only after the audit. A simple rule would convert; Ballast asks." |
| 0:50 | Inject the audit confirmation → **Convert** | "Condition met. Decision hashed to HCS before any trade." Open the topic on HashScan. |
| 1:30 | Skyline card, step 3 "Your signature" | "The swap is a scheduled transaction. The agent's key cannot execute it." |
| 2:00 | Co-sign (HashPack or demo signer) → steps 4–5 | Open the swap tx on HashScan: HBAR out, USDC in, result on HCS. |
| 2:50 | Duplicate SH-88 and "Urgent Vendor": **Refuse** | "Duplicate and prompt injection: hard refusals in code, whatever the model says." |
| 3:20 | Crew card: fire the planner | "Policy is an ENS record. Fired agent: even a valid plan is refused." |
| 3:50 | Scoreboard | "13/16 vs 5/16, and zero unsafe misses. Every miss is listed." |
| 4:20 | Architecture diagram from README | "Code has the last word. LLMs can only make it more cautious." |

## Demo video, Bloxchain (2–4 min)
Governed Account on Sepolia as fleet manager: `status`, `demo:allowed` (agent request inside policy goes
through), `demo:rejected` (outside policy, rejected on-chain), show both txs on Etherscan, point to
`FEEDBACK.md`. All txs are linked in README "Live on Sepolia"; rerun live with `with-keys.sh`.

## Checklist
- [x] Fund Sepolia wallets, register parent name, run ENS `register` and Bloxchain `deploy`/demos
- [x] Push public GitHub repo (`https://github.com/roshan-zirconlabs/ballast`)
- [x] Prepare partner-prize pitch deck (`docs/slides.html` / `docs/SLIDES.md`) & copy-paste `docs/FORM_ANSWERS.md`
- [ ] Re-hire `planner.ballast.eth` (currently `REVOKED` from `2026-12-05T12:45:50Z`) before recording videos
- [ ] Record videos (two)
- [ ] ETHGlobal submission form: description, how it's made, repo, demo link, slides PDF, videos
- [ ] Bloxchain feedback form (uses `FEEDBACK.md`)
