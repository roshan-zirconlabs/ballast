# Ballast: what to run, what to say

## Run before recording

```bash
bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/ens show
```
Planner must say **ACTIVE**. If not:
```bash
bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/ens hire planner
```
Start the app (wait for the first load, 1–3 min):
```bash
BALLAST_MODE=live BALLAST_DEMO_SIGNER=1 bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/web dev
```
Open http://localhost:3100/slides, press **F**.

## Video 1 (about 3 min): say this

**1 · Problem**
> Teams on Hedera earn HBAR but pay bills in dollars. Doing it by hand is slow. Handing it to a bot with
> static rules is dangerous: in our tests, a simple rule moved money wrongly 11 times out of 16.

**2 · Ballast** (click the three examples)
> Ballast reads the bills and decides: convert, wait, ask, or refuse. Three AIs check each other, and
> code has the final word. A real bill converts. A fake invoice is refused. A fired agent is ignored.

**3 · Hedera**
> Every decision is logged on Hedera first. The swap needs two keys: the agent's and yours.

**4 · ENS**
> Each agent has an ENS name. Switch it off, and Ballast stops trusting it.

**5 · Bloxchain**
> Firing an agent is instant. Re-hiring it needs the owner.

**6 · Results**
> Sixteen tricky cases. Zero money moved by mistake.

**7 · Live** → play `demo/ballast-demo.mp4` (no voice-over needed; it has captions).

## Video 2: Bloxchain (about 1:30)

```bash
export SEPOLIA_RPC_URL=https://sepolia.gateway.tenderly.co
```
```bash
bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/governance run demo:allowed -- planner --max-usd 2000
```
> The agent fires the planner instantly, then asks to re-hire it. That request waits for the owner.
```bash
bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/governance run demo:rejected
```
> Three ways to cheat. The chain refuses all three.
```bash
bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/governance run approve -- <txId from the first command>
```
> Only the owner can say yes. Planner is back.

After recording, run `ens show` again: planner must be **ACTIVE**.
