<p align="center">
  <img src="docs/landing.png" alt="Tranche landing page" width="900">
</p>

# Tranche

**Tranche is a DeFi protocol on Cardano that makes vesting positions tradable.**

Vesting contracts lock tokens for a team, investors or a community for months or years, and the people holding those positions can't use them in the meantime. Selling a future unlock today means a risky off-chain deal. Tranche fixes that without touching the contract: the tokens stay in the unmodified [ContractsLibrary](https://github.com/input-output-hk/contracts-library) `linear_vesting` contract, and only the right to claim them moves. A **Lock** token inside the vesting UTxO ties the position to a **Key** NFT, and whoever spends the Key can claim what has vested. A built-in fixed-price market lets holders list and buy Keys.

Built for the alwaystrue x Input Output **Build DeFi on Cardano** hackathon (10-13 December 2026). Network: **Cardano preprod**.

## Contents

[Try it](#try-it-in-2-minutes) · [The problem](#the-problem) · [What Tranche does](#what-tranche-does) · [How it works](#how-it-works) · [Architecture](#architecture) · [Core components](#core-components) · [A position, step by step](#a-position-step-by-step) · [What the app does and never does](#what-the-app-does-and-never-does) · [Preprod deployment](#preprod-deployment) · [Current status](#current-status) · [Safety and tests](#safety-and-tests) · [Quick start](#quick-start) · [Environment variables](#environment-variables) · [Repository layout](#repository-layout) · [Roadmap](#roadmap) · [Built at the hackathon](#built-at-the-hackathon) · [Contributors](#contributors)

## Try it in 2 minutes

| # | Do | See |
|---|----|-----|
| 1 | `just frontend`, then open the printed URL | The landing page |
| 2 | Connect a CIP-30 wallet set to **preprod** and open **Create** | Lock tokens in a vesting position and receive a Key |
| 3 | Open **My positions** | Vested, remaining and claimable amounts and the recovery countdown |
| 4 | **List** the Key, then buy it from a second wallet on **Market** | Price, fee and a recovery warning before you pay |
| 5 | **Claim** with the Key you hold | The vested tokens arrive in your wallet |

Without a wallet, one command runs the whole story on a local devnet (create, claim, list, buy, cancel, rejected underpayment, final claim and burn):

```bash
CARDANO_INIT_REQUIRE_DEVNET=1 just test
```

## The problem

Vested tokens are stuck, and so are the people holding them.

- **Holders can't exit.** A team member or investor can't sell or rebalance a position that unlocks over two years. Their capital is dead until the last unlock.
- **Buyers have no safe way in.** Exposure to a known unlock schedule means trusting someone off-chain.
- **Vesting contracts pay one fixed beneficiary.** Nothing can change hands without moving trust off-chain.

Tranche keeps the vesting contract exactly as it is and makes the claim right transferable.

## What Tranche does

| Principle | What it means |
|-----------|---------------|
| Tokens never move | They stay in the official `linear_vesting` contract. Only the Key changes hands. |
| The Key is the claim | A claim must *spend* the position's Key. Referencing it is not enough. |
| A built-in market | Keys are listed at a fixed ADA price, escrowed by a validator, and bought in one transaction. |
| Fee in the contract | The protocol takes 1% (100 bps) on each sale. It is read from on-chain Settings and capped at 5% by the validator. |
| Risk shown first | Every listing shows the price, the fee and the locker's recovery date before a buyer can pay. |
| Non-custodial | There is no server holding keys or funds. Every action is a transaction you sign in your own wallet. |

## How it works

```mermaid
flowchart LR
  W["Wallet (CIP-30)"] --> FE["Frontend (Vite + React)"]
  FE -->|build and sign| MESH["MeshJS transactions"]
  FE -->|read chain| K["Koios"]
  MESH --> TR["tranche validator: mint, withdraw, publish"]
  MESH --> MK["market validator: buy, cancel"]
  TR --> VS["ContractsLibrary linear_vesting (unmodified)"]
  MK --> ST["ContractsLibrary Settings: paused, fee_bps, fee_address"]
```

The browser and the wallet hold the keys. The validators enforce every rule on-chain.

A Key sale:

```mermaid
sequenceDiagram
  participant S as Seller
  participant M as Market
  participant B as Buyer
  S->>M: list Key at a price
  B->>M: pay price plus fee and spend the listing
  M-->>B: Key
  M-->>S: price
  Note over B: The Key holder claims what has vested
```

## Architecture

| Layer | Responsibility | Location |
|-------|----------------|----------|
| `tranche` validator | Mint Lock and Key, check the vesting datum, authorise claims (withdraw-0), accept stake registration | `on-chain/validators/tranche.ak` |
| `market` validator | Hold listings, enforce price, fee and seller payout on Buy, allow Cancel | `on-chain/validators/market.ak` |
| Shared Aiken code | Position ids, settings reader, helpers | `on-chain/lib/` |
| ContractsLibrary | Vesting contract and Settings protocol, used unmodified | `linear_vesting`, `settings_typed` |
| Off-chain | Transaction builders, queries, deploy, CLI | `off-chain/src/tranche/`, `off-chain/src/cli.ts` |
| Frontend | Landing, Create, My positions, Market, CIP-30 wallet, Koios | `frontend/src/` |
| Blueprint | CIP-57 blueprint generated by the build | `blueprint/` |
| Devnet | Yaci DevKit setup for local end-to-end tests | `devnet/` |

## Core components

| Component | What it does | Where |
|-----------|--------------|-------|
| Mint rules M1 to M7 | One-shot seed, exactly one Lock and one Key, Lock sits at the vesting script, beneficiary is the Tranche credential, time ordering with a minimum recovery gap, well-formed bundle, Key never placed at the vesting script | `on-chain/validators/tranche.ak` |
| Burn rule | Exactly one Lock and its matching Key are burned together | `on-chain/validators/tranche.ak` |
| Claim rule W1 | For every spent vesting input owned by Tranche, the matching Key is in a spent input | `on-chain/validators/tranche.ak` |
| Buy rules B1 to B6 | Settings read and not paused, fee within cap, seller paid at least the price, fee paid, seller address matches seller, Key leaves the market | `on-chain/validators/market.ak` |
| Cancel rule C1 | The seller can always take the Key back, even while paused | `on-chain/validators/market.ak` |
| Position id | `blake2b_224(cbor(seed))`. Lock name is `0x00 + id`, Key name is `0x01 + id` | `on-chain/lib/tranche/ids.ak` |
| Settings | Admin-controlled `paused`, `fee_bps` and `fee_address`, changed through a time-delayed update | ContractsLibrary, `off-chain/src/settings.ts` |
| Koios provider | Chain reads and transaction submission without any server of our own | `frontend/src/koios.ts`, `off-chain/src/node.ts` |

## A position, step by step

| Step | Name | What happens | Who signs |
|------|------|--------------|-----------|
| 1 | Create | Tokens are locked in the vesting contract. Tranche mints a Lock (kept in the vesting UTxO) and a Key (sent to the holder). | The issuer's wallet |
| 2 | Claim | The Key is spent together with the vesting UTxO. The vested part is paid to the holder. | The Key holder's wallet |
| 3 | List | The Key is sent to the market address with a price. | The holder's wallet |
| 4 | Buy | The buyer pays price plus fee, and receives the Key. | The buyer's wallet |
| 5 | Cancel | The seller spends the listing and takes the Key back. | The seller's wallet |
| 6 | Finish | After the final claim, Lock and Key are burned together. | The Key holder's wallet |

## What the app does and never does

| The app does | The app never does |
|--------------|--------------------|
| Builds transactions in your browser and asks your wallet to sign them | Hold a private key or sign for you |
| Reads chain data from Koios | Run a server or database of its own |
| Shows the price, the fee and the recovery date before you buy | Hide the locker's right to cancel after the recovery date |
| Reads the fee from on-chain Settings | Let a fee above the 5% cap through: the validator rejects it |

## Preprod deployment

Also in [`off-chain/deployments/preprod.json`](off-chain/deployments/preprod.json).

| Component | Value |
|-----------|-------|
| Tranche policy id (mint, withdraw, publish) | `826297350e7263958949f7e5cc07f5fffa99cae535c30c2107378bf5` |
| Tranche stake address (vesting beneficiary) | `stake_test17zpx99e4peex89vff8m7tnq87hll4xw2u56uxrppqumchagk9vc8j` |
| Market address | `addr_test1wzgh5gelq5w29l8rp9cj6g2dfs4yxd2x66qfwdqx0y9ag8qyqmn3m` |
| Settings policy id | `a973712bd21d0ecc72fde6ee143c9348fb2d769f17d34c4f359df3c0` |
| Settings address | `addr_test1wz5hxuft6gwsanrjlhnwu9pujdy0kttknutaxnz0xkwl8sqlkq9c3` |
| Vesting script (ContractsLibrary, pinned) | `22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1` |
| Fee / cap | 100 bps / 500 bps |
| Minimum gap, vesting end to recovery date | 1 hour (3,600,000 ms) |

Transactions run on preprod:

| Step | Transaction id |
|------|----------------|
| Settings init | `8e0457faea10e4c9aadeed5faa0870d05fcfea032e231bb15e9b163a86a281ed` |
| Deploy and stake registration | `3d6225ebda97cb40f1cd8fa520bf0495be4a1c9eea4583abef4ffb822a92cf44` |
| Create position | `0c448f4d011db8adf00f9d7158071d3f4f844ce7c94ef7d2a93226c88f2efc9d` |
| Claim | `1725e3ab19f5f194d7c8aef34fb9703ac39ada91c7ded58696ea9ea0004eed58` |
| List Key | `ac1ad96c49a9589e2dd7d4e08000ee614773929912b849c167592c26f096258f` |
| Buy Key | `25c25c46239f3e1372b5606915ed922a65e070f0760ed0f960bd5d2447304860` |
| Cancel listing | `f88f0baf670a5714ed2a593320dd30de458d07415fdd2c520568cd084dec73de` |
| Final claim and burn | `fa1ce041d6cea6e4428ce5fccc93f3d58f007536a9d6dee5769baed6e10e4cd1` |

## Current status

| Surface | Status | Detail |
|---------|--------|--------|
| `tranche` and `market` validators | Live on preprod | Addresses and policy ids above |
| Settings protocol | Live on preprod | 1% fee, 5 minute apply delay |
| Create, claim, list, buy, cancel, final claim and burn | Run on preprod | Transaction ids above |
| Underpaid buy | Rejected on-chain | Covered by the on-chain tests and the preprod run |
| Frontend: Landing, Create, My positions, Market | Built | Wallet-connected, reads from Koios |
| Mainnet | Not built | Preprod only |
| Offers, auctions, bundles | Roadmap | |

## Safety and tests

- **Rules live on-chain.** Every check in the Core components table is a validator rule with a passing test and a failing test.
- **The recovery date is disclosed.** The locker can cancel a position after its recovery time and reclaim what remains. The app shows the date, a countdown and a warning on every listing.
- **Double satisfaction is closed.** Market payments are tagged to the listing's own output reference.
- **One-time cost.** The deployer pays a 2 tADA stake registration deposit once. It is not refunded.
- **Preprod only. Not audited.** Do not use with real funds.

| Check | Result |
|-------|--------|
| On-chain tests | 43 Tranche tests pass (142 checks including the library) |
| Off-chain unit tests | 24 pass |
| Devnet end-to-end | Create, claim, list, buy, cancel, underpaid buy rejected, final claim and burn, plus cancel before and after the recovery time |
| Preprod run | Transaction ids above |

## Quick start

Requirements: Node 22, [Aiken](https://aiken-lang.org) 1.1.24, [just](https://github.com/casey/just), and [Yaci DevKit](https://devkit.yaci.xyz) 0.12 for the local devnet (Linux, macOS, or WSL2 on Windows).

| Command | What it does |
|---------|--------------|
| `just build` | Compile the validators and the off-chain package |
| `just test` | On-chain tests, off-chain unit tests and the devnet end-to-end test |
| `CARDANO_INIT_REQUIRE_DEVNET=1 just test` | The same, failing instead of skipping if no devnet is running |
| `just frontend` | Start the app on preprod |

Frontend: `cp frontend/.env.example frontend/.env.local` (optional), then `just frontend`. Chain data comes from Koios by default and needs no key. To use Blockfrost, set `VITE_PROVIDER=blockfrost` and `VITE_BLOCKFROST_PROJECT_ID`.

CLI (from `off-chain/`):

```bash
just settings-init 300000          # launch the settings protocol
just deploy 3600000 500            # deploy tranche + market
just mint-demo-token 1000000
just create <policy> <name> <amount> <durationSec>
just positions
just claim <positionId>
just list <positionId> <priceLovelace>
just listings
```

## Environment variables

Names only. Never commit a value. `off-chain/.env.local` and `frontend/.env.local` are git-ignored.

| Name | Used by | Description |
|------|---------|-------------|
| `CARDANO_NETWORK` | off-chain | `preprod` for this repository |
| `MNEMONIC` | off-chain | Wallet phrase for deploying and testing. A secret. Use a test wallet only. |
| `PROVIDER` | off-chain | `koios`, `blockfrost` or Demeter |
| `KOIOS_API_KEY` | off-chain | Optional Koios key |
| `BLOCKFROST_PROJECT_ID` | off-chain | Alternative provider key |
| `CARDANO_INIT_REQUIRE_DEVNET` | tests | Set to `1` to fail instead of skipping devnet tests |
| `VITE_NETWORK` | frontend | `preprod` |
| `VITE_PROVIDER` | frontend | `koios` (default) or `blockfrost` |
| `VITE_KOIOS_API_KEY` | frontend | Optional |
| `VITE_BLOCKFROST_PROJECT_ID` | frontend | Optional, alternative to Koios |

`frontend/.env.example` and `off-chain/.env.example` list them, empty.

## Repository layout

```
on-chain/     Aiken validators (tranche, market), shared lib, tests
off-chain/    MeshJS builders, CLI, deployments/preprod.json, devnet end-to-end test
frontend/     Vite + React app: Landing, Create, My positions, Market
devnet/       Yaci DevKit setup
blueprint/    CIP-57 blueprint (build output)
spec/         Protocol specification (spec/tranche.md)
pitch/        Pitch deck (PDF)
docs/         README images
```

## Roadmap

- Reference scripts to keep transactions small.
- Offers and bids, auctions, bundles of positions.
- External audit, then a mainnet launch with project onboarding.

## Built at the hackathon

Built for the alwaystrue x Input Output **Build DeFi on Cardano** hackathon. The repository starts from an unmodified `cardano-init` scaffold, and everything else was written during the hackathon. Built with Claude Code (Anthropic) alongside the contributors.

| Area | Pre-existing component |
|------|------------------------|
| Scaffold | cardano-init 0.6.1 |
| Vesting and settings | ContractsLibrary 0.2.0 (`linear_vesting`, `settings_typed`), used unmodified |
| On-chain | Aiken 1.1.24, `aiken-lang/stdlib` 4.0.0, `aiken-lang/fuzz` 2.1.0, `contracts-library-aiken` 0.2.0 |
| Off-chain | MeshJS `@meshsdk/core` 2.0.1, `@contracts-library/meshjs` 0.2.0 |
| Devnet | Yaci DevKit 0.12 |
| Chain data | Koios |
| Frontend | React, Vite, React Router |

## Contributors

| Who | X | Discord |
|-----|---|---------|
| Shank ([Shanks-btc](https://github.com/Shanks-btc)) | [@Shank_btc](https://x.com/Shank_btc) | `shank_btc` |
| Lino | [@linoxbt](https://x.com/linoxbt) | `linoxbt` |

## License

Apache-2.0. See `LICENSE`.
