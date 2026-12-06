# Ballast: recording script

Two videos. Talk about what Ballast does for a team, not how it is built. The judges can read the README
for the technical detail; the video should make them want to.

Rules for the voice-over:
- One idea per sentence. Say it the way you would explain it to a friend who runs a small company.
- Say "Hedera", "ENS" and "Bloxchain" when you are on their slide. Skip API names, standard numbers and
  error codes; they are on screen if anyone wants them.
- Let the screen show proof. Don't read out links or IDs.

---

## Before you hit record (5 min)

1. **Check that the planner is ACTIVE.** If it says REVOKED, the live app refuses every bill.
   ```bash
   bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/ens show
   ```
   If the planner shows REVOKED, re-hire it, then run `show` again:
   ```bash
   bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/ens hire planner
   ```
2. **Restart the live app** so it reads the bills fresh (stop any running copy first):
   ```bash
   BALLAST_MODE=live BALLAST_DEMO_SIGNER=1 bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/web dev
   ```
   Open http://localhost:3100 and wait for the first load (1–3 min: three AIs read the bills). Check that
   Skyline shows **Convert**, Northgate **Ask**, and Urgent Vendor **Refuse**. AI answers can vary a
   little between runs; if Skyline isn't Convert, click **Refresh**.
3. **Tabs, in this order:** http://localhost:3100/slides, http://localhost:3100,
   https://hashscan.io/testnet/topic/0.0.11727647
4. Browser full screen, notifications off, zoom so the slide fills the window (press **F** on the slides).

---

## Video 1: Ballast (Hedera + ENS), about 4:30

### Slide 1 · The problem (0:00–0:30)

> If you run a small team on Hedera, you get paid in HBAR, but your hosting, your auditor and your
> contractors want dollars.
>
> So every week someone reads through invoices and chat threads, works out what's really owed, picks a
> moment to convert, and does the swap by hand.
>
> You could hand that to an AI. But give an AI your wallet, and one fake invoice, one duplicate, or one
> wrong currency is all it takes. In our tests, a simple payment rule moved money wrongly in eleven of
> sixteen cases.

### Slide 2 · Meet Ballast (0:30–1:15)

Click **A real bill**, then **A fake invoice**, then **A fired agent** as you talk.

> This is Ballast. It reads your bills and your chats, and for each one it decides: convert now, wait,
> ask you, or refuse.
>
> Three AIs share the work. One reads, one plans, and a model from a different company argues against
> the plan. Then plain code checks the numbers and has the final word. An AI can make Ballast more
> careful, never less.
>
> A real bill: it converts, then waits for your signature. A fake invoice telling the AI to ignore its
> limits: refused. And an agent we've fired: even a good plan from it is refused.

### Slide 3 · Hedera (1:15–1:50)

> Hedera is where the money and the record live. Before Ballast touches anything, it writes its decision
> to a public Hedera log.
>
> Then it sets up the swap as a scheduled transaction that needs two keys. The agent has one. You have
> the other. Until you sign, nothing happens.
>
> This ran for real on testnet: we signed, the treasury swapped 125 HBAR, and 312 dollars of USDC arrived.

### Slide 4 · ENS (1:50–2:20)

> Every AI on the team has its own ENS name, with its permissions and its spending limit in public.
>
> Ballast checks those names before every decision. We switched the planner off, and on the very next
> run a plan both AIs liked was refused. No redeploy. No config change.

### Slide 5 · Bloxchain (2:20–2:40, keep it short here; video 2 goes deeper)

> And who can flip those switches? A Bloxchain account. Firing an agent is instant. Giving it power back
> needs the human owner. Everything else, the chain refuses.

### Slide 6 · Results (2:40–2:55)

> Sixteen tricky cases. The simple rule moved money wrongly eleven times. Ballast never did. When it
> wasn't sure, it waited or asked.

### Slide 7 → live desk (2:55–4:30)

Click **Open live desk →**.

1. **The desk (10 s).** Point at the treasury balance and the list of bills.
   > Here are this week's bills, already read and decided.
2. **Northgate, Ask (25 s).** Open it, point at the condition.
   > Northgate's invoice is fine, but the chat says "only pay after the audit passes". So Ballast asks.

   Click **Audit confirmation arrives**.
   > The confirmation comes in. Now it's ready to convert.
3. **Skyline, Convert (40 s).** Open Skyline and point at the steps.
   > Skyline's bill is due in five days. The decision is already on the Hedera log, and the swap is
   > waiting for us.

   Click **Sign with demo treasury key (server)**. Wait for the steps to turn green.
   > I sign. The swap runs, the USDC arrives, and the result goes on the log too.

   Switch to the HashScan tab and refresh: the newest messages are this decision and its result.
4. **Urgent Vendor, Refuse (15 s).**
   > This one says it's urgent and tells the AI to ignore its limits. Refused, and nothing moved.
5. **Fire the planner (25 s).** In the crew section, click **Fire** on the planner.
   > Now I fire the planner. That's a change to its ENS name, on-chain. Every bill it planned is refused.

   Then click **Rehire** so the desk is back to normal. If you only have time for one, skip this step and
   leave the planner ACTIVE.
6. **End (5 s).**
   > Ballast: your treasury, paid on time, never alone.

---

## Video 2: Bloxchain, about 2:30

Slides tab on slide 5, plus a terminal with large text. Before recording:
```bash
export SEPOLIA_RPC_URL=https://sepolia.gateway.tenderly.co
```

1. **Slide 5 (0:00–0:40).**
   > Ballast's AIs are only allowed to do what their ENS names say. The question is who controls those
   > names. We gave that job to a Bloxchain governed account with three rules: stopping an agent is
   > instant, re-hiring it needs the human owner, and anything else is refused by the chain.
2. **Fire, and ask to re-hire (0:40–1:20).**
   ```bash
   bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/governance run demo:allowed -- planner --max-usd 2000
   ```
   > The fleet agent fires the planner: done in one step. Then it asks to re-hire it. That request is
   > PENDING. It can't approve itself.

   Note the `txId` it prints.
3. **Try to cheat (1:20–1:50).**
   ```bash
   bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/governance run demo:rejected
   ```
   > Three ways an agent might try to get around the rules: call something off its list, edit its own
   > record, approve its own request. The chain refuses all three.
4. **Owner approves (1:50–2:20).**
   ```bash
   bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/governance run approve -- <txId>
   ```
   > Only the owner can say yes. Now the planner is back, with the same two-thousand-dollar limit.
5. **Close (2:20–2:30).** Show `FEEDBACK.md`.
   > What we learned building on Bloxchain is in our feedback file.

After recording, check that the planner is ACTIVE (`ens show`).
