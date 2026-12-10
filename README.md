# 0tx drip · Solana Devnet Faucet Action & Agent Skill

Drop-in GitHub Action and coding-agent skill that funds Solana **devnet** wallets in CI via [0tx.io/drip](https://0tx.io/drip) — **no accounts, no API keys, no captchas, no Solana CLI required**.

The public Solana devnet RPC (`solana airdrop`) returns HTTP `410`, and web faucets require a browser login/captcha. Drop `0sumTX/drip@v1` into any workflow to get `0.1` devnet SOL in ~2 seconds.

- **Zero npm dependencies** (runs natively on Node 20/24 in GitHub runners).
- **Zero secrets required:** omit `address` to auto-generate a fresh Ed25519 Solana CLI keypair JSON file (`[u8; 64]`), mask it, fund it, and export `SOLANA_KEYPAIR`.
- **Automatic PoW handling:** solves optional `428 pow_required` challenges if enabled under load.
- **Bundled `SKILL.md`:** installable by coding agents so they automatically drop `0sumTX/drip@v1` into CI workflows whenever devnet SOL is needed.

## Quick start (GitHub Actions)

### Auto-generate & fund a fresh devnet keypair

```yaml
steps:
  - id: fund
    uses: 0sumTX/drip@v1

  - name: Run devnet integration tests
    run: |
      echo "Wallet: ${{ steps.fund.outputs.address }}"
      echo "Keypair: $SOLANA_KEYPAIR"
      echo "Explorer: ${{ steps.fund.outputs.explorer-url }}"
```

### Fund an existing devnet wallet

```yaml
steps:
  - id: fund
    uses: 0sumTX/drip@v1
    with:
      address: <base58-devnet-wallet-address>
```

## Install as an Agent Skill

```sh
npx skills add 0sumTX/drip
```

## Inputs

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `address` | No | `""` | Existing devnet wallet address to fund. Omit to generate and fund a fresh ephemeral keypair. |
| `keypair-path` | No | `$RUNNER_TEMP/0tx-devnet-keypair.json` | Destination path for the generated 64-byte Solana CLI keypair JSON file. |
| `export-solana-keypair` | No | `true` | Export `SOLANA_KEYPAIR` to `GITHUB_ENV` when generating a keypair. |
| `fail-on-limit` | No | `true` | Fail on `429`/`503` faucet caps. Set `false` to warn and continue (`status=rate_limited`). |
| `api-url` | No | `https://0tx.io` | Override 0tx API base URL. |

## Outputs

`address`, `keypair-path`, `sol`, `tx`, `explorer-url`, `next-available-at`, `status` (`dripped` | `rate_limited`).

## Limits & Docs

Live caps and inventory: [`GET https://0tx.io/drip/v1/stats`](https://0tx.io/drip/v1/stats) · [`llms.txt`](https://0tx.io/drip/llms.txt) · [`openapi.json`](https://0tx.io/drip/openapi.json).

Devnet SOL only — has no value and never touches mainnet. Built by [@0sumTX](https://x.com/0sumTX).
