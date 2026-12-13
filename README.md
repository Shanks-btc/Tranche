# Tranche

Transferable token-vesting infrastructure for Cardano. Tranche wraps ContractsLibrary linear-vesting positions in Lock/Key NFT pairs so that claim rights can be traded on a fixed-price escrow market.

Built for the [alwaystrue x Input Output "Build DeFi on Cardano"](https://alwaystrue.xyz) hackathon (10-15 December 2026).

## Architecture

```
tranche/
├── on-chain/     # Aiken validators (tranche mint/withdraw/publish, market spend)
├── off-chain/    # MeshJS transaction building, CLI, preprod smoke test
├── frontend/     # Vite + React dApp with CIP-30 wallet connection
├── devnet/       # Yaci DevKit local chain
├── blueprint/    # CIP-57 Plutus blueprint (build artifact)
└── spec/         # Protocol specification
```

## How it works

1. An **issuer** creates a linear-vesting position, locking tokens at the ContractsLibrary vesting script
2. Tranche mints a **Lock** token (stays in the vesting UTxO) and a **Key** token (goes to the holder)
3. The Key authorises claims via the withdraw-0 pattern
4. The Key can be **listed** on the Market for a fixed ADA price
5. A **buyer** purchases the Key, transferring the claim right
6. After vesting ends, the final holder claims remaining tokens and **burns** the Lock + Key pair

## Deployed on preprod

| Component | ID |
|-----------|-----|
| Tranche policy | `826297350e7263958949f7e5cc07f5fffa99cae535c30c2107378bf5` |
| Settings policy | `a973712bd21d0ecc72fde6ee143c9348fb2d769f17d34c4f359df3c0` |
| Market address | `addr_test1wzgh5gelq5w29l8rp9cj6g2dfs4yxd2x66qfwdqx0y9ag8qyqmn3m` |

All smoke test flows (create, claim, list, buy, cancel, underpaid rejection, final claim+burn) verified on preprod. Transaction IDs in `off-chain/deployments/preprod.json`.

## Quick start

```bash
just build          # Build on-chain + off-chain
just test           # Run all tests (unit + devnet e2e)
just frontend       # Install deps (if needed) and start Vite dev server
```

### Environment

Copy `frontend/.env.example` to `frontend/.env.local` and fill in your Koios API key (optional — the app works without one for low-traffic use).

```bash
cp frontend/.env.example frontend/.env.local
```

## Stack

| Layer | Tool | Version |
|-------|------|---------|
| On-chain | Aiken | 1.1.24 |
| Off-chain | MeshJS | 2.0.1 |
| Settings | @contracts-library/meshjs | 0.2.0 |
| Frontend | Vite + React | 8.4 / 19.3 |
| Provider | Koios REST API | v1 |
| Devnet | Yaci DevKit | 0.12 |

## CLI

```bash
cd off-chain
just settings-init 300000     # Launch settings protocol
just deploy 3600000 500       # Deploy tranche + market
just mint-demo-token 1000000  # Mint demo tokens
just create <policy> <name> <amount> <durationSec>
just claim <positionId>
just list <positionId> <priceLovelace>
just listings
```

## License

Apache-2.0 — see [LICENSE](LICENSE).
