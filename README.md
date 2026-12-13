<p align="center">
  <img src="docs/landing.png" alt="Tranche landing page" width="900">
</p>

# Tranche

Tranche makes an official [ContractsLibrary](https://github.com/input-output-hk/contracts-library) linear-vesting position tradable on Cardano.

Vested tokens stay in the unmodified `linear_vesting` contract. A **Lock** token inside the vesting UTxO ties it to a **Key** NFT, and whoever spends the Key can claim what has vested. A fixed-price escrow **market** lets holders list and buy Keys, so a future unlock can be sold today. The protocol earns a 1% fee on each sale.

Built for the alwaystrue x Input Output **Build DeFi on Cardano** hackathon (10-13 December 2026). Network: **Cardano preprod**.

## Try it

| # | Do | See |
|---|----|-----|
| 1 | `just frontend`, open the printed URL | The landing page |
| 2 | Connect a CIP-30 wallet set to preprod, open **Create** | Lock tokens in a vesting position, get a Key |
| 3 | Open **My positions** | Vested, remaining and claimable amounts, recovery countdown |
| 4 | **List** the Key, then buy it from a second wallet on **Market** | Price, fee and a recovery warning before you pay |
| 5 | **Claim** with the Key you hold | The vested tokens arrive |

## How it works

1. **Create.** Tokens are locked in the official vesting contract. Tranche mints a Lock (kept in the vesting UTxO) and a Key (sent to the holder). Position id = `blake2b_224(cbor(seed))`.
2. **Claim.** The vesting beneficiary is the Tranche script, which requires the position's Key to be *spent* in the same transaction.
3. **List and buy.** The Key goes to the market script with a price. A buyer pays price plus fee in one transaction and receives the Key. The seller can cancel anytime.
4. **Finish.** After the last claim, Lock and Key are burned together.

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

Run on preprod: create `0c448f4d011db8adf00f9d7158071d3f4f844ce7c94ef7d2a93226c88f2efc9d`, buy `25c25c46239f3e1372b5606915ed922a65e070f0760ed0f960bd5d2447304860`, final claim and burn `fa1ce041d6cea6e4428ce5fccc93f3d58f007536a9d6dee5769baed6e10e4cd1`. The other transaction ids are in the deployment file.

## Run it

Requirements: Node 22, Aiken 1.1.24, [just](https://github.com/casey/just), and [Yaci DevKit](https://devkit.yaci.xyz) 0.12 for the local devnet (Linux, macOS, or WSL2 on Windows).

```bash
just build                               # validators + off-chain
just test                                # on-chain, unit and devnet end-to-end tests
CARDANO_INIT_REQUIRE_DEVNET=1 just test # fail instead of skipping if no devnet
cp frontend/.env.example frontend/.env.local   # optional Koios or Blockfrost key
just frontend                            # app on preprod
```

The frontend reads chain data from Koios by default (key optional). Set `VITE_PROVIDER=blockfrost` and `VITE_BLOCKFROST_PROJECT_ID` to use Blockfrost instead.

## Security and limits

- The official vesting contract is not modified. The Key must be spent, not referenced, to claim.
- **Recovery date:** the locker can cancel a position after its recovery time and reclaim what remains. The app shows the date, a countdown and a warning on every listing before a buyer can pay.
- The deployer pays a one-time 2 tADA stake registration deposit, which is not refunded.
- Preprod only. Not audited. Do not use with real funds.

## Pre-existing components

cardano-init 0.6.1 (scaffold), ContractsLibrary 0.2.0 (`linear_vesting`, `settings_typed`, used unmodified), Aiken 1.1.24 with stdlib 4.0.0 and fuzz 2.1.0, MeshJS 2.0.1, Yaci DevKit 0.12, Koios, React, Vite. Everything else was written during the hackathon in this repository.

## Contributors

| Who | X | Discord |
|-----|---|---------|
| Shank ([Shanks-btc](https://github.com/Shanks-btc)) | [@Shank_btc](https://x.com/Shank_btc) | `shank_btc` |
| Lino | [@linoxbt](https://x.com/linoxbt) | `linoxbt` |

## License

Apache-2.0. See `LICENSE`.
