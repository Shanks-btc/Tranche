//// Tranche: turns a ContractsLibrary linear-vesting position into a
//// transferable Key NFT. One script, three handlers (one hash): the minting
//// policy of the Lock/Key pair, the withdraw-0 claim authorizer named as the
//// vesting beneficiary, and the publish handler for its stake registration.

use aiken/collection/dict
use aiken/collection/list
use aiken/fuzz
use cardano/address.{Address, Credential, Script, VerificationKey, from_script}
use cardano/assets.{PolicyId, add, from_asset, from_lovelace}
use cardano/certificate.{Certificate, UpdateDelegateRepresentative}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/vesting/linear
use contracts_library/vesting/types.{VestedAsset, VestingDatum}
use contracts_library/withdraw_zero
use tranche/ids

pub type TrancheMint {
  Create { seed: OutputReference }
  Burn
}

validator tranche(vesting_hash: ByteArray, min_recovery_gap_ms: Int) {
  mint(redeemer: TrancheMint, policy_id: PolicyId, self: Transaction) {
    when redeemer is {
      Create { seed } ->
        validate_create(
          vesting_hash,
          min_recovery_gap_ms,
          seed,
          policy_id,
          self,
        )
      Burn -> validate_burn(policy_id, self)
    }
  }

  withdraw(_redeemer: Data, account: Credential, self: Transaction) {
    expect Script(own) = account
    validate_claims(vesting_hash, own, self)
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    withdraw_zero.accept_registration(certificate)
  }

  else(_) {
    fail
  }
}

/// M1–M7: the Lock + Key pair is minted only together with a well-formed
/// vesting output at the pinned vesting script whose beneficiary is Tranche.
pub fn validate_create(
  vesting_hash: ByteArray,
  min_recovery_gap_ms: Int,
  seed: OutputReference,
  policy_id: PolicyId,
  self: Transaction,
) -> Bool {
  let Transaction { inputs, outputs, mint, .. } = self
  // M1: one-shot seed.
  expect list.any(inputs, fn(i) { i.output_reference == seed })
  let id = ids.position_id(seed)
  let lock = ids.lock_name(id)
  let key = ids.key_name(id)
  // M2: exactly Lock + Key, one each.
  expect
    dict.to_pairs(assets.tokens(mint, policy_id)) == [
      Pair(lock, 1), Pair(key, 1),
    ]
  // M3: the single output holding the Lock sits at the vesting script.
  expect [lock_out] = list.filter(
    outputs,
    fn(o) { assets.quantity_of(o.value, policy_id, lock) > 0 },
  )
  expect lock_out.address.payment_credential == Script(vesting_hash)
  expect InlineDatum(raw) = lock_out.datum
  expect datum: VestingDatum = raw
  // M4: Tranche is the beneficiary.
  expect datum.beneficiary == Script(policy_id)
  // M5: schedule order and a minimum claim window before recovery.
  expect datum.start_time < datum.end_time
  expect datum.end_time < datum.recovery_time
  expect datum.recovery_time - datum.end_time >= min_recovery_gap_ms
  // M6: bundle well-formed; the only asset of this policy is the Lock with
  // total 1; at least one real asset vests; the value covers every total; the
  // output is clean (ada + listed assets, no reference script).
  expect linear.bundle_well_formed(datum.vesting)
  expect [lock_asset] = list.filter(
    datum.vesting,
    fn(a) { a.policy == policy_id },
  )
  expect lock_asset.name == lock && lock_asset.total == 1
  expect list.any(datum.vesting, fn(a) { a.policy != policy_id && a.total > 0 })
  expect
    list.all(
      datum.vesting,
      fn(a) { assets.quantity_of(lock_out.value, a.policy, a.name) >= a.total },
    )
  expect lock_out.reference_script == None
  expect
    list.all(
      assets.flatten(lock_out.value),
      fn(entry) {
        let (p, n, _) = entry
        p == assets.ada_policy_id || list.any(
          datum.vesting,
          fn(a) { a.policy == p && a.name == n },
        )
      },
    )
  // M7: no output at the vesting script holds the Key.
  list.all(
    outputs,
    fn(o) {
      o.address.payment_credential != Script(vesting_hash) || assets.quantity_of(
        o.value,
        policy_id,
        key,
      ) == 0
    },
  )
}

/// Burn: exactly one Lock and its own Key, together.
pub fn validate_burn(policy_id: PolicyId, self: Transaction) -> Bool {
  expect [Pair(lock, lock_qty),
        Pair(key, key_qty)] = dict.to_pairs(assets.tokens(self.mint, policy_id))
  expect Some(expected_key) = ids.key_for_lock(lock)
  lock_qty == -1 && key_qty == -1 && key == expected_key
}

/// W1: every spent vesting input whose beneficiary is Tranche names exactly
/// one Lock, and the matching Key is in a SPENT input (reference inputs do
/// not count). Inputs that are not Tranche positions are ignored.
pub fn validate_claims(
  vesting_hash: ByteArray,
  own: ByteArray,
  self: Transaction,
) -> Bool {
  let inputs = self.inputs
  list.all(
    inputs,
    fn(input) {
      if input.output.address.payment_credential == Script(vesting_hash) {
        when input.output.datum is {
          InlineDatum(raw) ->
            if raw is datum: VestingDatum {
              if datum.beneficiary == Script(own) {
                expect [lock_asset] = list.filter(
                  datum.vesting,
                  fn(a) { a.policy == own },
                )
                expect Some(key) = ids.key_for_lock(lock_asset.name)
                list.any(
                  inputs,
                  fn(i) { assets.quantity_of(i.output.value, own, key) > 0 },
                )
              } else {
                True
              }
            } else {
              True
            }
          _ -> True
        }
      } else {
        True
      }
    },
  )
}

// --------------------------------- TESTS --------------------------------------

const t_vesting = #"22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1"

const t_policy = #"b683d72e000000000000000000000000000000000000000000000000"

const t_token = #"aa000000000000000000000000000000000000000000000000000000"

const t_gap = 86_400_000

fn t_seed() -> OutputReference {
  OutputReference {
    transaction_id: #"0101010101010101010101010101010101010101010101010101010101010101",
    output_index: 0,
  }
}

fn t_lock() -> ByteArray {
  ids.lock_name(ids.position_id(t_seed()))
}

fn t_key() -> ByteArray {
  ids.key_name(ids.position_id(t_seed()))
}

fn t_wallet() -> Address {
  address.from_verification_key(
    #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
  )
}

fn t_datum(beneficiary: Credential, recovery: Int) -> VestingDatum {
  VestingDatum {
    beneficiary,
    locker: VerificationKey(
      #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    ),
    vesting: [
      VestedAsset { policy: t_token, name: "TKN", total: 1_000 },
      VestedAsset { policy: t_policy, name: t_lock(), total: 1 },
    ],
    start_time: 0,
    end_time: 100,
    recovery_time: recovery,
  }
}

fn t_vesting_out(datum: VestingDatum, extra: ByteArray) -> Output {
  let base = from_lovelace(2_000_000)
    |> add(t_token, "TKN", 1_000)
    |> add(t_policy, t_lock(), 1)
  Output {
    address: from_script(t_vesting),
    value: if extra == "" {
      base
    } else {
      add(base, t_policy, extra, 1)
    },
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

fn t_create_tx(lock_out: Output) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [
      Input {
        output_reference: t_seed(),
        output: Output {
          address: t_wallet(),
          value: from_lovelace(10_000_000),
          datum: NoDatum,
          reference_script: None,
        },
      },
    ],
    outputs: [
      lock_out,
      Output {
        address: t_wallet(),
        value: from_lovelace(2_000_000) |> add(t_policy, t_key(), 1),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    mint: from_asset(t_policy, t_lock(), 1) |> add(t_policy, t_key(), 1),
  }
}

fn run_create(tx: Transaction) -> Bool {
  tranche.mint(t_vesting, t_gap, Create { seed: t_seed() }, t_policy, tx)
}

test create_ok() {
  run_create(
    t_create_tx(t_vesting_out(t_datum(Script(t_policy), 100 + t_gap), "")),
  )
}

test create_rejects_key_beneficiary() fail {
  run_create(
    t_create_tx(
      t_vesting_out(
        t_datum(
          VerificationKey(
            #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
          ),
          100 + t_gap,
        ),
        "",
      ),
    ),
  )
}

test create_rejects_short_recovery_gap() fail {
  run_create(t_create_tx(t_vesting_out(t_datum(Script(t_policy), 101), "")))
}

test create_rejects_key_inside_vesting_output() fail {
  run_create(
    t_create_tx(t_vesting_out(t_datum(Script(t_policy), 100 + t_gap), t_key())),
  )
}

test create_rejects_without_seed() fail {
  let tx = t_create_tx(
    t_vesting_out(t_datum(Script(t_policy), 100 + t_gap), ""),
  )
  run_create(Transaction { ..tx, inputs: [] })
}

// M2 -------------------------------------------------------------------------

test m2_rejects_two_keys() fail {
  let tx = t_create_tx(
    t_vesting_out(t_datum(Script(t_policy), 100 + t_gap), ""),
  )
  run_create(
    Transaction {
      ..tx,
      mint: from_asset(t_policy, t_lock(), 1)
        |> add(t_policy, t_key(), 2),
    },
  )
}

test m2_rejects_extra_token() fail {
  let extra_name = #"ff"
  let tx = t_create_tx(
    t_vesting_out(t_datum(Script(t_policy), 100 + t_gap), ""),
  )
  run_create(
    Transaction {
      ..tx,
      mint: from_asset(t_policy, t_lock(), 1)
        |> add(t_policy, t_key(), 1)
        |> add(t_policy, extra_name, 1),
    },
  )
}

// M5 -------------------------------------------------------------------------

test m5_rejects_start_equals_end() fail {
  let bad = VestingDatum {
    beneficiary: Script(t_policy),
    locker: VerificationKey(
      #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    ),
    vesting: [
      VestedAsset { policy: t_token, name: "TKN", total: 1_000 },
      VestedAsset { policy: t_policy, name: t_lock(), total: 1 },
    ],
    start_time: 100,
    end_time: 100,
    recovery_time: 100 + t_gap,
  }
  run_create(t_create_tx(t_vesting_out(bad, "")))
}

// M6 -------------------------------------------------------------------------

test m6_rejects_lock_total_not_one() fail {
  let bad = VestingDatum {
    ..t_datum(Script(t_policy), 100 + t_gap),
    vesting: [
      VestedAsset { policy: t_token, name: "TKN", total: 1_000 },
      VestedAsset { policy: t_policy, name: t_lock(), total: 2 },
    ],
  }
  run_create(t_create_tx(t_vesting_out(bad, "")))
}

test m6_rejects_second_tranche_policy_asset() fail {
  let bad = VestingDatum {
    ..t_datum(Script(t_policy), 100 + t_gap),
    vesting: [
      VestedAsset { policy: t_token, name: "TKN", total: 1_000 },
      VestedAsset { policy: t_policy, name: t_lock(), total: 1 },
      VestedAsset { policy: t_policy, name: "extra", total: 1 },
    ],
  }
  run_create(t_create_tx(t_vesting_out(bad, "")))
}

test m6_rejects_unsorted_bundle() fail {
  let bad = VestingDatum {
    ..t_datum(Script(t_policy), 100 + t_gap),
    vesting: [
      VestedAsset { policy: t_policy, name: t_lock(), total: 1 },
      VestedAsset { policy: t_token, name: "TKN", total: 1_000 },
    ],
  }
  run_create(t_create_tx(t_vesting_out(bad, "")))
}

test m6_rejects_value_short_of_total() fail {
  let datum = t_datum(Script(t_policy), 100 + t_gap)
  let lock_out = Output {
    address: from_script(t_vesting),
    value: from_lovelace(2_000_000)
      |> add(t_token, "TKN", 999)
      |> add(t_policy, t_lock(), 1),
    datum: InlineDatum(datum),
    reference_script: None,
  }
  run_create(t_create_tx(lock_out))
}

test m6_rejects_extra_unlisted_token() fail {
  let other_policy = #"bb000000000000000000000000000000000000000000000000000000"
  let datum = t_datum(Script(t_policy), 100 + t_gap)
  let lock_out = Output {
    address: from_script(t_vesting),
    value: from_lovelace(2_000_000)
      |> add(t_token, "TKN", 1_000)
      |> add(t_policy, t_lock(), 1)
      |> add(other_policy, "ROGUE", 1),
    datum: InlineDatum(datum),
    reference_script: None,
  }
  run_create(t_create_tx(lock_out))
}

test m6_rejects_reference_script() fail {
  let datum = t_datum(Script(t_policy), 100 + t_gap)
  let lock_out = Output {
    address: from_script(t_vesting),
    value: from_lovelace(2_000_000)
      |> add(t_token, "TKN", 1_000)
      |> add(t_policy, t_lock(), 1),
    datum: InlineDatum(datum),
    reference_script: Some(#"deadbeef"),
  }
  run_create(t_create_tx(lock_out))
}

test m6_rejects_no_real_asset() fail {
  let bad = VestingDatum {
    beneficiary: Script(t_policy),
    locker: VerificationKey(
      #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    ),
    vesting: [
      VestedAsset { policy: t_policy, name: t_lock(), total: 1 },
    ],
    start_time: 0,
    end_time: 100,
    recovery_time: 100 + t_gap,
  }
  let lock_out = Output {
    address: from_script(t_vesting),
    value: from_lovelace(2_000_000) |> add(t_policy, t_lock(), 1),
    datum: InlineDatum(bad),
    reference_script: None,
  }
  run_create(t_create_tx(lock_out))
}

// W1 -------------------------------------------------------------------------

fn t_claim_tx(key_spent: Bool, key_ref: Bool) -> Transaction {
  let vesting_in = Input {
    output_reference: OutputReference { transaction_id: #"02", output_index: 0 },
    output: t_vesting_out(t_datum(Script(t_policy), 100 + t_gap), ""),
  }
  let key_in = Input {
    output_reference: OutputReference { transaction_id: #"03", output_index: 0 },
    output: Output {
      address: t_wallet(),
      value: from_lovelace(2_000_000) |> add(t_policy, t_key(), 1),
      datum: NoDatum,
      reference_script: None,
    },
  }
  Transaction {
    ..placeholder,
    inputs: if key_spent {
      [vesting_in, key_in]
    } else {
      [vesting_in]
    },
    reference_inputs: if key_ref {
      [key_in]
    } else {
      []
    },
  }
}

fn run_withdraw(tx: Transaction) -> Bool {
  tranche.withdraw(t_vesting, t_gap, Void, Script(t_policy), tx)
}

test claim_with_key_ok() {
  run_withdraw(t_claim_tx(True, False))
}

test claim_without_key_fails() {
  !run_withdraw(t_claim_tx(False, False))
}

test claim_with_key_as_reference_fails() {
  !run_withdraw(t_claim_tx(False, True))
}

test w1_two_positions_one_key_fails() fail {
  let seed2 = OutputReference {
    transaction_id: #"0202020202020202020202020202020202020202020202020202020202020202",
    output_index: 0,
  }
  let id2 = ids.position_id(seed2)
  let lock2 = ids.lock_name(id2)
  let datum2 = VestingDatum {
    beneficiary: Script(t_policy),
    locker: VerificationKey(
      #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    ),
    vesting: [
      VestedAsset { policy: t_token, name: "TKN", total: 1_000 },
      VestedAsset { policy: t_policy, name: lock2, total: 1 },
    ],
    start_time: 0,
    end_time: 100,
    recovery_time: 100 + t_gap,
  }
  let vesting_in1 = Input {
    output_reference: OutputReference { transaction_id: #"02", output_index: 0 },
    output: t_vesting_out(t_datum(Script(t_policy), 100 + t_gap), ""),
  }
  let vesting_in2 = Input {
    output_reference: OutputReference { transaction_id: #"04", output_index: 0 },
    output: Output {
      address: from_script(t_vesting),
      value: from_lovelace(2_000_000)
        |> add(t_token, "TKN", 1_000)
        |> add(t_policy, lock2, 1),
      datum: InlineDatum(datum2),
      reference_script: None,
    },
  }
  let key_in = Input {
    output_reference: OutputReference { transaction_id: #"03", output_index: 0 },
    output: Output {
      address: t_wallet(),
      value: from_lovelace(2_000_000) |> add(t_policy, t_key(), 1),
      datum: NoDatum,
      reference_script: None,
    },
  }
  run_withdraw(
    Transaction {
      ..placeholder,
      inputs: [vesting_in1, vesting_in2, key_in],
    },
  )
}

test w1_ignores_non_tranche_vesting_input() {
  let other_policy = #"cc000000000000000000000000000000000000000000000000000000"
  let other_datum = VestingDatum {
    beneficiary: Script(other_policy),
    locker: VerificationKey(
      #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    ),
    vesting: [
      VestedAsset { policy: t_token, name: "TKN", total: 500 },
    ],
    start_time: 0,
    end_time: 100,
    recovery_time: 100 + t_gap,
  }
  let vesting_in1 = Input {
    output_reference: OutputReference { transaction_id: #"02", output_index: 0 },
    output: t_vesting_out(t_datum(Script(t_policy), 100 + t_gap), ""),
  }
  let other_vesting_in = Input {
    output_reference: OutputReference { transaction_id: #"05", output_index: 0 },
    output: Output {
      address: from_script(t_vesting),
      value: from_lovelace(2_000_000) |> add(t_token, "TKN", 500),
      datum: InlineDatum(other_datum),
      reference_script: None,
    },
  }
  let key_in = Input {
    output_reference: OutputReference { transaction_id: #"03", output_index: 0 },
    output: Output {
      address: t_wallet(),
      value: from_lovelace(2_000_000) |> add(t_policy, t_key(), 1),
      datum: NoDatum,
      reference_script: None,
    },
  }
  run_withdraw(
    Transaction {
      ..placeholder,
      inputs: [vesting_in1, other_vesting_in, key_in],
    },
  )
}

// Burn -----------------------------------------------------------------------

test burn_pair_ok() {
  tranche.mint(
    t_vesting,
    t_gap,
    Burn,
    t_policy,
    Transaction {
      ..placeholder,
      mint: from_asset(t_policy, t_lock(), -1) |> add(t_policy, t_key(), -1),
    },
  )
}

test burn_key_only_fails() fail {
  tranche.mint(
    t_vesting,
    t_gap,
    Burn,
    t_policy,
    Transaction { ..placeholder, mint: from_asset(t_policy, t_key(), -1) },
  )
}

test burn_lock_only_fails() fail {
  tranche.mint(
    t_vesting,
    t_gap,
    Burn,
    t_policy,
    Transaction { ..placeholder, mint: from_asset(t_policy, t_lock(), -1) },
  )
}

test burn_mismatched_pair_fails() fail {
  let other_seed = OutputReference {
    transaction_id: #"0202020202020202020202020202020202020202020202020202020202020202",
    output_index: 0,
  }
  let other_key = ids.key_name(ids.position_id(other_seed))
  tranche.mint(
    t_vesting,
    t_gap,
    Burn,
    t_policy,
    Transaction {
      ..placeholder,
      mint: from_asset(t_policy, t_lock(), -1)
        |> add(t_policy, other_key, -1),
    },
  )
}

// Publish --------------------------------------------------------------------

test publish_rejects_non_register() fail {
  tranche.publish(
    t_vesting,
    t_gap,
    Void,
    UpdateDelegateRepresentative { delegate_representative: Script(t_policy) },
    placeholder,
  )
}

// Library behaviour the design relies on ------------------------------------

test lock_token_stays_until_end() {
  linear.vested_quantity(1, 0, 100, 1) == 0 && linear.vested_quantity(
    1,
    0,
    100,
    99,
  ) == 0 && linear.vested_quantity(1, 0, 100, 100) == 1
}

// Property test ---------------------------------------------------------------

test prop_lock_remainder_is_one(seed via fuzz.int_between(1, 999_999)) {
  let now = seed
  let end = 1_000_000
  linear.vested_quantity(1, 0, end, now) == 0
}
