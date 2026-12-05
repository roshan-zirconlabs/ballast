# Prompt for another AI agent (copy everything below the line)

---

You are helping finish the hackathon submission for **Ballast**, a repo at
`/Users/roshansingh/Documents/agentic_markets`. All code is built, tested and deployed. Your job is only
the steps below, in order. Do not refactor, "improve", or fix anything not listed. If a step fails, STOP
and report the exact error. Do not try workarounds.

## Hard rules (breaking any of these is a failure)

1. **Never print, copy, log, or commit a private key or API key.** Keys live in an encrypted vault and are
   injected only by `bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- <command>`. Never read
   `~/.claude/skills/distributed-ai/keys.enc`, never run `env`/`printenv`, and never `cat` `.env.local`.
   To check which variables are set, print names only:
   `awk -F= '/^[A-Z]/{print $1, (length($2)>0?"set":"empty")}' .env.local`.
2. **Never sign or approve anything on Hedera.** Do not click "Sign with demo treasury key" or any sign
   button in the app. The human does that while recording.
3. **Do not run these, ever:** `register-parent`, `ens register`, `ens fire`, `ens hire`,
   `governance run deploy`, `governance run demo:allowed`, `governance run approve`,
   `hedera run setup`, `hedera run identity -- --publish`, `vercel deploy`. They are done; re-running
   them changes on-chain state or the public site.
4. **Do not create, delete, or change accounts, repos, or settings on any website.** If a website needs a
   login, stop and ask the human to log in themselves.
5. **Git:** never `git add -A` or `git add .`; never force-push; never rewrite history; never commit
   `.env*`, `.vercel/`, `briefs/`, or `packages/ens/.env.agents`. Commit only if a step below says so.
6. Test networks only: Hedera **testnet**, Ethereum **Sepolia**. Never mainnet.
7. Never say something worked unless you ran it and saw the output. Quote the output.

## Facts (do not "correct" these)

- ENS names on Sepolia end in **`.eth`** (e.g. `planner.ballast.eth`). There is no `.sepolia` ending.
  They are viewed at `https://sepolia.app.ens.domains/<name>`, NOT app.ens.domains (that is mainnet,
  where `ballast.eth` is an unrelated name). This is correct; do not change it.
- The public demo `https://ballast-treasury.vercel.app` runs in **mock mode on purpose** (no keys on a
  public server). Do not try to make it live.
- Use `pnpm --filter <pkg> run <script>`: `pnpm setup` and `pnpm deploy` are pnpm built-ins.
- Starting the live app posts new decisions to the Hedera audit topic (fine, testnet). It can schedule a
  swap, but nothing executes without the human's signature.

## Steps

### Step 1: check that everything is healthy (read-only)

Run each command and report pass/fail:
```
cd /Users/roshansingh/Documents/agentic_markets
git status --short          # expect empty, except ` M apps/web/next-env.d.ts` (Next.js rewrites it; ignore it, never commit it)
pnpm -r typecheck
pnpm -r test
bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/ens show
curl -s https://ballast-treasury.vercel.app/api/state | python3 -c "import sys,json;b=json.load(sys.stdin)['bench'];print(b['state'],b['ballast'],'/',b['total'])"
```
Expected: tests pass; `ens show` lists reader, challenger and planner as **ACTIVE**, with planner at
`maxUsdPerPlan: 2000`; the curl prints `ok 13 / 16`.
If the planner shows REVOKED, STOP and tell the human. Do not fix it yourself.

### Step 2: push to GitHub (needs the human first)

Ask the human: "Please create an empty **public** GitHub repo (no README, no license, no .gitignore) and
paste its URL." Wait for the URL. Do not create it yourself.

Then, with their URL:
```
git remote -v                       # must be empty; if not, STOP and show the human
git remote add origin <URL>
git push -u origin main
```
If the push asks for credentials, STOP and ask the human to authenticate (`gh auth login` or SSH);
never type tokens yourself. After the push, open the repo URL and confirm README.md renders and
`.env.local` is NOT in the file list.

### Step 3: start the live app for recording

First check port 3100: `lsof -i :3100 -sTCP:LISTEN`. If a server is already running, ask the human
whether to keep it (it may have been started by an earlier agent) before stopping it.
```
BALLAST_MODE=live BALLAST_DEMO_SIGNER=1 bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/web dev
```
Run it in the background. The first page load takes 1–3 minutes (three AI models read the bills). Then:
```
curl -s localhost:3100/api/state | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['mode'],d['ensConfigured'],d['errors']);[print(o['id'],o['verdict']) for o in d['obligations']]"
```
Expected: `live True`, all errors `None`, and a mix of verdicts (Skyline `obl-sh-88` usually `convert`,
duplicate and "Urgent Vendor" `refuse`, Northgate `ask`). The AI verdicts can vary between runs; report
what you see. Do NOT click anything in the app. Tell the human it is ready at http://localhost:3100.

### Step 4: open the tabs for recording (read-only)

Open these in the browser and leave them open; do not click buttons on them:
- http://localhost:3100
- https://hashscan.io/testnet/topic/0.0.11727647
- https://sepolia.app.ens.domains/planner.ballast.eth
- https://sepolia.etherscan.io/address/0x3984D5EA05883df7b1C0Dd3DD290632F5072152B
- https://ballast-treasury.vercel.app

If a cookie or consent banner appears, choose the option that declines non-essential cookies.

### Step 5: prepare the form text (no submitting)

Write `docs/FORM_ANSWERS.md` containing, copied exactly from `docs/SUBMISSION.md` and
`docs/TOMORROW.md` (do not invent numbers or links): short description, description, how it's made,
the repo URL from step 2, the live demo URL, the per-prize notes, and the last section of
`FEEDBACK.md` for the Bloxchain feedback form. Leave `VIDEO_LINK_HEDERA` and `VIDEO_LINK_BLOXCHAIN` as
placeholders. Then:
```
git add docs/FORM_ANSWERS.md
git commit -m "docs: form answers for submission"
git push
```
Do NOT submit any form. The human submits.

### Step 6: report

Reply with a short list: each step, pass/fail, and the exact output lines that prove it. List anything
the human still has to do: record the two videos, sign the swap during the Hedera video, paste the video
links, and submit the ETHGlobal and Bloxchain forms.

## Things you must NOT do even if they look helpful

- Do not "fix" the ENS names, add `.sepolia`, or re-register anything.
- Do not change code, configs, `.gitignore`, `.dai-keys`, or `.env.local`.
- Do not run the eval (`pnpm --filter @ballast/agents eval`): it spends API quota and changes the results file.
- Do not fire or rehire agents to "test" them; the planner must stay ACTIVE.
- Do not redeploy Vercel.
