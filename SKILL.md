---
name: solana-ci-devnet-drip
description: Fund Solana devnet wallets in GitHub Actions workflows (or fix `solana airdrop` 410 / rate-limit failures in CI) using `0sumTX/drip@v1` backed by 0tx.io/drip. Devnet only — no accounts, API keys, or captchas.
---

# Fund Solana Devnet Wallets in GitHub Actions (`0sumTX/drip@v1`)

Use this skill whenever a GitHub Actions workflow (`.github/workflows/*.yml`) needs Solana **devnet** SOL, fails on `solana airdrop` (the public devnet RPC returns HTTP `410`), or needs a throwaway funded devnet keypair without storing funded keys in repository secrets.

**Devnet only.** Never use this action for mainnet wallets or keys.

## Drop-in patterns

### 1. Auto-generate and fund an ephemeral devnet keypair (recommended, 0 secrets)

Omit `address` to generate a fresh Ed25519 Solana CLI keypair JSON file (`[u8; 64]`), fund it with `0.1` devnet SOL via `POST https://0tx.io/drip/v1/sol`, and export `SOLANA_KEYPAIR` to `GITHUB_ENV`:

```yaml
      - id: fund
        uses: 0sumTX/drip@v1

      - name: Run devnet tests
        run: |
          echo "Funded wallet: ${{ steps.fund.outputs.address }}"
          solana balance "${{ steps.fund.outputs.address }}" --url devnet
          # $SOLANA_KEYPAIR (and steps.fund.outputs.keypair-path) points to the JSON keypair
```

### 2. Fund an existing devnet wallet address

```yaml
      - id: fund
        uses: 0sumTX/drip@v1
        with:
          address: ${{ steps.wallet.outputs.pubkey }}
```

### 3. Keep CI green if faucet caps are hit (`fail-on-limit: false`)

```yaml
      - id: fund
        uses: 0sumTX/drip@v1
        with:
          fail-on-limit: false

      - if: steps.fund.outputs.status == 'dripped'
        run: npm run test:devnet
```

## Notes & Limits

- Every call sends a fixed `0.1` devnet SOL (enough for transactions, token mints, and devnet integration tests).
- Automatically solves optional `428 pow_required` Proof-of-Work challenges if enabled under load.
- Live caps (`per_recipient_24h_sol`, `per_ip_24h_sol`, hourly/daily caps) live at `GET https://0tx.io/drip/v1/stats`.
- Full API reference: `https://0tx.io/drip/llms.txt` and `https://0tx.io/drip/openapi.json`.
- For non-CI / local agent calls outside GitHub Actions, call `POST https://0tx.io/drip/v1/sol` directly with `{"devnet_address": "<pubkey>"}`.
