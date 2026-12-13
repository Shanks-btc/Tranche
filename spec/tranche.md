# Tranche protocol

Transferable token-vesting infrastructure for Cardano. Tranche wraps a
ContractsLibrary linear-vesting position in a Lock/Key NFT pair so that the
claim right can be traded on a fixed-price escrow market.

## Overview

An **issuer** creates a linear-vesting position and locks it at the
contracts-library vesting script. Tranche mints a **Lock** token (sent into
the vesting output) and a **Key** token (sent to the holder). The Key
authorises claims via the withdraw-0 pattern: the vesting script's
beneficiary is the Tranche stake credential, and Tranche's withdraw handler
checks that the matching Key is spent (not just referenced) in the
transaction. The Key can be listed on the **Market** for a fixed lovelace
price; buying it transfers the claim right.

## Actors

| Actor   | Role                                                                           |
|---------|--------------------------------------------------------------------------------|
| Issuer  | Creates the position: funds the vesting output, mints Lock + Key.              |
| Holder  | Owns the Key: claims vested tokens, lists the Key for sale, or burns the pair. |
| Buyer   | Purchases a listed Key from the Market.                                        |
| Admin   | Owns the Settings instance: controls `paused`, `fee_bps`, `fee_address`.       |

## Assets

- **Lock token**: `0x00 || position_id` (29 bytes) under the `tranche`
  policy. Stays inside the vesting output for its lifetime. `total = 1` in
  the vesting bundle guarantees it is never vested early.
- **Key token**: `0x01 || position_id` (29 bytes) under the same policy.
  Held by the current owner; authorises claims and can be traded.
- **Position ID**: `blake2b_224(cbor(seed_output_reference))` (28 bytes).

## Validators

### `tranche` (multi-handler)

Parameters:
- `vesting_hash: ByteArray`: the pinned hash of the linear-vesting script
  (22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1).
- `min_recovery_gap_ms: Int`: minimum gap between `end_time` and
  `recovery_time` (3 600 000 ms as deployed on preprod).

#### mint handler

Redeemer: `Create { seed: OutputReference } | Burn`.

**Create rules:**

| Rule | Must hold |
|------|-----------|
| M1   | The `seed` output reference is among the transaction inputs (one-shot). |
| M2   | Exactly two tokens minted under this policy: Lock +1, Key +1. |
| M3   | A single output holding the Lock sits at the vesting script. |
| M4   | The vesting datum's `beneficiary` is `Script(policy_id)`. |
| M5   | `start_time < end_time < recovery_time`. |
| M5b  | `recovery_time - end_time >= min_recovery_gap_ms`. |
| M6   | Bundle well-formed (sorted, Lock total = 1, only one tranche-policy asset, at least one real asset, value covers every total, no reference script, no unlisted tokens). |
| M7   | No output at the vesting script holds the Key. |

**Burn rules:**

| Rule | Must hold |
|------|-----------|
| B-Lock+Key | Exactly -1 Lock and -1 Key of the same position (key_for_lock match). |

#### withdraw handler (W1)

For every spent input at the vesting script whose datum's beneficiary is
this Tranche credential: the datum lists exactly one asset under this
policy (the Lock), and the matching Key is in a **spent** input (reference
inputs do not count). Inputs whose beneficiary is a different credential are
ignored.

#### publish handler

Accepts `RegisterCredential` only (the withdraw-0 stake registration).
Rejects `UnregisterCredential` and all other certificate types.

### `market` (spending validator)

Parameters:
- `tranche_policy: PolicyId`
- `settings_policy: PolicyId`, `settings_name: AssetName`
- `max_fee_bps: Int` (cap on the on-chain fee percentage)

Datum: `Listing { seller, seller_address, key_name, price }`.
Redeemer: `Buy | Cancel`.

**Buy rules:**

| Rule | Must hold |
|------|-----------|
| B1   | Settings reference input present; `paused` is `False`; `fee_bps` in `[0, max_fee_bps]`. |
| B2   | The listing UTxO holds exactly one Tranche token, it is a Key (prefix 0x01, length 29). |
| B3   | Seller receives `>= price` lovelace in a tagged output (tag = listing out-ref, prevents double satisfaction). |
| B4   | Fee (`price * fee_bps / 10000`) paid to `fee_address` in a tagged output. When `seller_address == fee_address`, a single output covering `price + fee` suffices. |
| B5   | `seller_address.payment_credential == seller` (the payment goes to the seller's own credential). |
| B6   | The Key does not remain at (or return to) the market address. |

**Cancel:** authorised by the `seller` credential (signature or withdraw-0).
Works while paused (C1).

### Settings (contracts-library)

The Settings validator comes from the contracts-library (`settings_typed`);
it is not part of this project's blueprint. Its datum's `current` value is:

```
ProtocolSettings {
  params: MarketParams {
    paused: Bool,
    fee_bps: Int,
    fee_address: Address
  }
}
```

Changes go through propose + apply with a configured delay (300 000 ms as
deployed on preprod).

## Transactions

### Create position

| | |
|---|---|
| Inputs   | Issuer's seed UTxO, funding UTxOs. |
| Mint     | +1 Lock, +1 Key under `tranche(vesting_hash, gap)`, redeemer `Create { seed }`. |
| Outputs  | Vesting output at vesting script (Lock + vested assets + inline VestingDatum). Key to issuer's wallet. |

### Claim

| | |
|---|---|
| Inputs        | Vesting UTxO (Lock inside), Key UTxO (spent, not referenced). |
| Withdrawals   | Withdraw 0 from Tranche stake credential. |
| Outputs       | Updated vesting output (reduced by claimed amount), claimed tokens to holder, Key back to holder. |

### List (off-chain only)

The holder sends the Key to the market script address with an inline
`Listing` datum. No validator runs (plain send).

### Buy

| | |
|---|---|
| Inputs         | Listing UTxO at market address (Key inside). |
| Reference inputs | Settings UTxO. |
| Outputs        | Seller payment (tagged), fee payment (tagged, unless zero or combined), Key to buyer. |

### Cancel

| | |
|---|---|
| Inputs   | Listing UTxO at market address. |
| Outputs  | Key back to seller. |

### Burn

| | |
|---|---|
| Mint   | -1 Lock, -1 Key under `tranche`, redeemer `Burn`. |

## Invariants

1. **Uniqueness.** Each position has a unique ID derived from a one-shot
   seed UTxO.
2. **Lock stays.** The Lock token's `total = 1` in the vesting bundle means
   it is never vested before `end_time`.
3. **Key authorises claims.** The withdraw-0 handler requires the Key to be
   spent (T1). Reference-only does not count (T2).
4. **One Key per position.** Two positions sharing one Key is rejected (T3).
5. **No double satisfaction.** Buy payments are tagged with the listing's
   output reference, so one payment cannot satisfy two listings.
6. **Pause.** While `paused` is `True`, no Buy succeeds; Cancel still works.

## Implementation

- Validators: `on-chain/` (Aiken v1.1.24).
- Transactions: `off-chain/` (MeshJS v2.0.1).
- Compiled validators: `blueprint/plutus.json` (CIP-57 blueprint).
