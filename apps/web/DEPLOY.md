# Deploying and running `@ballast/web`

The web app (`apps/web`) runs in **mock mode** by default (`BALLAST_MODE=mock`) and wires into `@ballast/agents`, `@ballast/hedera`, and `@ballast/ens` when `BALLAST_MODE=live`.

All secrets are read lazily on the server at request time (never at build time, and never via `NEXT_PUBLIC_*`).

## Running live mode locally

Run with the shared key wrapper so keys stay out of the repo and shell history:

```bash
bash ~/.claude/skills/distributed-ai/scripts/with-keys.sh -- pnpm --filter @ballast/web dev
```

To verify a production build in live mode (no keys required at build time):

```bash
BALLAST_MODE=live pnpm --filter @ballast/web build
```

## Deploying on Vercel (GitHub integration)

Because this is a `pnpm` monorepo whose Next.js app lives in `apps/web`, configure the Vercel project with:

- **Framework Preset:** `Next.js`
- **Root Directory:** `apps/web` (with *Include files outside the Root Directory* enabled so workspace packages and `packages/agents/eval/results.json` trace cleanly)
- **Install Command:** `pnpm install --frozen-lockfile`
- **Build Command:** `pnpm build`
- **Output Directory:** Next.js default (`.next`)
- **Environment:** leave `BALLAST_MODE` unset (or `mock`) for the public demo so no private keys sit on the server.

## Environment variables (by name)

### Mode and server guards

- `BALLAST_MODE` — set to `live` for real Hedera/LLM/ENS adapters, or `mock` (default) for rule-based in-memory mode.
- `BALLAST_ALLOW_REMOTE_ACTIONS` — set to `1` only if mutating server actions must accept non-localhost `Host` headers.
- `BALLAST_DEMO_SIGNER` — optional; set to `1` to expose the `"Sign with demo treasury key (server)"` button in live mode using `HEDERA_TREASURY_KEY` on the server. Leave unset in production so only HashPack can co-sign.

### LLM agents (`@ballast/agents`)

- `GEMINI_API_KEY` — Google Gemini API key (used by `google:*` models).
- `XAI_API_KEY` — xAI Grok API key (used by `xai:*` models).
- `ANTHROPIC_API_KEY` — optional; Anthropic API key if using `anthropic:*` models.
- `BALLAST_READER_MODEL` — optional fallback chain of `provider:model` specs for the Reader.
- `BALLAST_PLANNER_MODEL` — optional fallback chain of `provider:model` specs for the Planner.
- `BALLAST_CHALLENGER_MODEL` — optional fallback chain of `provider:model` specs for the Challenger.

### Hedera testnet (`@ballast/hedera`, testnet-only)

- `HEDERA_OPERATOR_ID` — agent operator account (`0.0.N`), distinct from `HEDERA_TREASURY_ID`.
- `HEDERA_OPERATOR_KEY` — agent operator private key (DER or `0x`-prefixed ECDSA hex).
- `HEDERA_TREASURY_ID` — human treasury account (`0.0.N`) that owns HBAR/USDC and co-signs scheduled swaps.
- `HEDERA_AUDIT_TOPIC_ID` — HCS topic (`0.0.N`) where decision and result messages are published.
- `HEDERA_TREASURY_KEY` — optional; used only on the server when `BALLAST_DEMO_SIGNER=1` (never sent to the browser).
- `HEDERA_NETWORK` — optional; must be `testnet` if set.
- `MIRROR_NODE_URL` — optional testnet mirror node URL override.
- `HEDERA_JSON_RPC_URL` — optional testnet JSON-RPC relay URL override.
- `SAUCERSWAP_ROUTER_ID` — optional SaucerSwap router contract id override.
- `WHBAR_TOKEN_ID` — optional WHBAR token id override.
- `USDC_TOKEN_ID` — optional USDC token id override.
- `CHAINLINK_HBAR_USD_FEED` — optional Chainlink HBAR/USD feed `0x` address override.

### ENS Sepolia (`@ballast/ens`, optional)

When `SEPOLIA_RPC_URL` or `ENS_PARENT_NAME` is omitted, `@ballast/web` falls back to local `MockPolicyRegistry` and displays `"ENS not configured — policies are local"` on the crew cards.

- `SEPOLIA_RPC_URL` — Sepolia RPC endpoint for reading/writing ENS agent policies.
- `ENS_PARENT_NAME` — parent ENS name (for example `ballast.eth`).
- `ENS_MANAGER_PRIVATE_KEY` — optional Sepolia manager key for on-chain policy updates/revocations.

### Browser WalletConnect (public client id only)

- `NEXT_PUBLIC_WC_PROJECT_ID` — Reown/WalletConnect project id for HashPack in the browser (public identifier, not a secret).

### Treasury limits (`@ballast/web`, optional)

Read at request time; unset, empty, negative, or non-finite values fall back to `DEFAULT_LIMITS` in `@ballast/core`:

- `BALLAST_MIN_HBAR_RESERVE` — minimum HBAR reserve kept in the treasury (default `1000`). Lower this on testnet when the treasury holds ~1,000 HBAR.
- `BALLAST_MAX_USD_PER_PLAN` — maximum USDC value per swap plan (default `2000`).
- `BALLAST_MAX_ORACLE_AGE_SEC` — maximum Chainlink oracle age in seconds before conversions are held as stale (default `3600`).
- `BALLAST_SLIPPAGE_BPS` — slippage tolerance in basis points when sizing swaps (default `100`).
- `BALLAST_WAIT_VOL_PCT` — 24h volatility percentage threshold above which non-urgent bills wait (default `4`).
