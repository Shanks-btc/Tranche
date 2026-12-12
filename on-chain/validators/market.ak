//// Fixed-price escrow market for Tranche Keys, priced in lovelace. Reads
//// `paused` and the fee from the contracts-library Settings UTxO.

use aiken/collection/dict
use aiken/collection/list
use aiken/primitive/bytearray
use cardano/address.{Address, Credential, VerificationKey}
use cardano/address as addr
use cardano/assets.{AssetName, PolicyId, add, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, find_input,
  placeholder,
}
use contracts_library/authorization
use helpers.{test_settings_policy, test_settings_token_name, with_settings}
use protocol_settings.{MarketParams}
use tranche/ids

pub type Listing {
  seller: Credential,
  seller_address: Address,
  key_name: AssetName,
  price: Int,
}

pub type MarketAction {
  Buy
  Cancel
}

validator market(
  tranche_policy: PolicyId,
  settings_policy: PolicyId,
  settings_name: AssetName,
  max_fee_bps: Int,
) {
  spend(
    datum: Option<Listing>,
    redeemer: MarketAction,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(listing) = datum
    when redeemer is {
      Buy ->
        validate_buy(
          tranche_policy,
          settings_policy,
          settings_name,
          max_fee_bps,
          listing,
          own_ref,
          self,
        )
      // C1: works while paused.
      Cancel ->
        authorization.is_authorized(
          listing.seller,
          self.extra_signatories,
          self.withdrawals,
        )
    }
  }

  else(_) {
    fail
  }
}

pub fn validate_buy(
  tranche_policy: PolicyId,
  settings_policy: PolicyId,
  settings_name: AssetName,
  max_fee_bps: Int,
  listing: Listing,
  own_ref: OutputReference,
  self: Transaction,
) -> Bool {
  // B1: Settings is a reference input and the market is live.
  let params = protocol_settings.read(self, settings_policy, settings_name)
  expect !params.paused
  expect params.fee_bps >= 0 && params.fee_bps <= max_fee_bps
  expect listing.price > 0
  // B5: the payment address belongs to the seller's own credential.
  expect listing.seller_address.payment_credential == listing.seller
  // B2: the listing holds exactly one Tranche token, and it is a Key.
  expect Some(own) = find_input(self.inputs, own_ref)
  expect
    dict.to_pairs(assets.tokens(own.output.value, tranche_policy)) == [
      Pair(listing.key_name, 1),
    ]
  expect bytearray.length(listing.key_name) == 29
  expect bytearray.take(listing.key_name, 1) == ids.key_prefix
  // B6: the Key leaves the market; it cannot be left (or relisted) there.
  let market_cred = own.output.address.payment_credential
  expect
    list.all(
      self.outputs,
      fn(o) {
        o.address.payment_credential != market_cred || assets.quantity_of(
          o.value,
          tranche_policy,
          listing.key_name,
        ) == 0
      },
    )
  // B3/B4: payments tagged with this listing's out ref (no double satisfaction).
  let tag_data: Data = own_ref
  let tag = InlineDatum(tag_data)
  let fee = listing.price * params.fee_bps / 10000
  if fee == 0 {
    pays(self.outputs, listing.seller_address, listing.price, tag)
  } else if listing.seller_address == params.fee_address {
    pays(self.outputs, listing.seller_address, listing.price + fee, tag)
  } else {
    pays(self.outputs, listing.seller_address, listing.price, tag) && pays(
      self.outputs,
      params.fee_address,
      fee,
      tag,
    )
  }
}

fn pays(
  outputs: List<Output>,
  address: Address,
  amount: Int,
  tag: transaction.Datum,
) -> Bool {
  list.any(
    outputs,
    fn(o) {
      o.address == address && assets.lovelace_of(o.value) >= amount && o.datum == tag
    },
  )
}

// --------------------------------- TESTS --------------------------------------

const m_tranche = #"b683d72e000000000000000000000000000000000000000000000000"

const m_market = #"4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d"

const m_seller_pkh = #"5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e"

fn m_key(n: Int) -> ByteArray {
  bytearray.push(bytearray.from_int_big_endian(n, 28), 1)
}

fn m_listing(n: Int) -> Listing {
  Listing {
    seller: VerificationKey(m_seller_pkh),
    seller_address: addr.from_verification_key(m_seller_pkh),
    key_name: m_key(n),
    price: 50_000_000,
  }
}

fn m_ref(n: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"0909090909090909090909090909090909090909090909090909090909090909",
    output_index: n,
  }
}

fn m_input(n: Int) -> Input {
  Input {
    output_reference: m_ref(n),
    output: Output {
      address: addr.from_script(m_market),
      value: from_lovelace(2_000_000) |> add(m_tranche, m_key(n), 1),
      datum: InlineDatum(m_listing(n)),
      reference_script: None,
    },
  }
}

fn m_pay(n: Int, amount: Int) -> Output {
  let tag: Data = m_ref(n)
  Output {
    address: addr.from_verification_key(m_seller_pkh),
    value: from_lovelace(amount),
    datum: InlineDatum(tag),
    reference_script: None,
  }
}

fn m_params(paused: Bool, fee_bps: Int) -> MarketParams {
  MarketParams {
    paused,
    fee_bps,
    fee_address: addr.from_verification_key(
      #"fefefefefefefefefefefefefefefefefefefefefefefefefefefefe",
    ),
  }
}

fn run_buy(n: Int, tx: Transaction) -> Bool {
  market.spend(
    m_tranche,
    test_settings_policy,
    test_settings_token_name,
    500,
    Some(m_listing(n)),
    Buy,
    m_ref(n),
    tx,
  )
}

test buy_ok() {
  run_buy(
    0,
    Transaction {
      ..placeholder,
      inputs: [m_input(0)],
      outputs: [m_pay(0, 50_000_000)],
    }
      |> with_settings(m_params(False, 0)),
  )
}

test buy_fails_while_paused() fail {
  run_buy(
    0,
    Transaction {
      ..placeholder,
      inputs: [m_input(0)],
      outputs: [m_pay(0, 50_000_000)],
    }
      |> with_settings(m_params(True, 0)),
  )
}

test buy_fails_underpaid() {
  !run_buy(
    0,
    Transaction {
      ..placeholder,
      inputs: [m_input(0)],
      outputs: [m_pay(0, 49_999_999)],
    }
      |> with_settings(m_params(False, 0)),
  )
}

test buy_fails_without_fee() {
  !run_buy(
    0,
    Transaction {
      ..placeholder,
      inputs: [m_input(0)],
      outputs: [m_pay(0, 50_000_000)],
    }
      |> with_settings(m_params(False, 100)),
  )
}

test buy_double_satisfaction_fails() {
  // One payment tagged for listing 0 cannot also pay for listing 1.
  let tx = Transaction {
    ..placeholder,
    inputs: [m_input(0), m_input(1)],
    outputs: [m_pay(0, 50_000_000)],
  }
    |> with_settings(m_params(False, 0))
  run_buy(0, tx) && !run_buy(1, tx)
}

test cancel_by_seller_ok() {
  market.spend(
    m_tranche,
    test_settings_policy,
    test_settings_token_name,
    500,
    Some(m_listing(0)),
    Cancel,
    m_ref(0),
    Transaction { ..placeholder, extra_signatories: [m_seller_pkh] },
  )
}

test cancel_by_stranger_fails() {
  !market.spend(
    m_tranche,
    test_settings_policy,
    test_settings_token_name,
    500,
    Some(m_listing(0)),
    Cancel,
    m_ref(0),
    placeholder,
  )
}

test buy_fails_when_seller_address_not_sellers() fail {
  let bad = Listing {
    ..m_listing(0),
    seller_address: addr.from_verification_key(
      #"abababababababababababababababababababababababababababab",
    ),
  }
  let tag: Data = m_ref(0)
  let pay = Output {
    address: bad.seller_address,
    value: from_lovelace(50_000_000),
    datum: InlineDatum(tag),
    reference_script: None,
  }
  market.spend(
    m_tranche,
    test_settings_policy,
    test_settings_token_name,
    500,
    Some(bad),
    Buy,
    m_ref(0),
    Transaction { ..placeholder, inputs: [m_input(0)], outputs: [pay] }
      |> with_settings(m_params(False, 0)),
  )
}

test buy_fails_when_key_stays_at_market() fail {
  let stay = Output {
    address: addr.from_script(m_market),
    value: from_lovelace(2_000_000) |> add(m_tranche, m_key(0), 1),
    datum: InlineDatum(m_listing(0)),
    reference_script: None,
  }
  run_buy(
    0,
    Transaction {
      ..placeholder,
      inputs: [m_input(0)],
      outputs: [m_pay(0, 50_000_000), stay],
    }
      |> with_settings(m_params(False, 0)),
  )
}

test buy_with_fee_and_shared_address_ok() {
  let shared = addr.from_verification_key(m_seller_pkh)
  let params = MarketParams { paused: False, fee_bps: 100, fee_address: shared }
  // price 50 ADA + 1% fee in one tagged output.
  run_buy(
    0,
    Transaction {
      ..placeholder,
      inputs: [m_input(0)],
      outputs: [m_pay(0, 50_500_000)],
    }
      |> with_settings(params),
  )
}

test buy_with_shared_address_underpaid_fails() {
  let shared = addr.from_verification_key(m_seller_pkh)
  let params = MarketParams { paused: False, fee_bps: 100, fee_address: shared }
  !run_buy(
    0,
    Transaction {
      ..placeholder,
      inputs: [m_input(0)],
      outputs: [m_pay(0, 50_000_000)],
    }
      |> with_settings(params),
  )
}

// B2 -------------------------------------------------------------------------

test b2_rejects_non_key_token() fail {
  let lock_name = bytearray.push(bytearray.from_int_big_endian(0, 28), 0)
  let bad = Listing { ..m_listing(0), key_name: lock_name }
  market.spend(
    m_tranche,
    test_settings_policy,
    test_settings_token_name,
    500,
    Some(bad),
    Buy,
    m_ref(0),
    Transaction {
      ..placeholder,
      inputs: [
        Input {
          output_reference: m_ref(0),
          output: Output {
            address: addr.from_script(m_market),
            value: from_lovelace(2_000_000) |> add(m_tranche, lock_name, 1),
            datum: InlineDatum(bad),
            reference_script: None,
          },
        },
      ],
      outputs: [m_pay(0, 50_000_000)],
    }
      |> with_settings(m_params(False, 0)),
  )
}

test b2_rejects_two_tranche_tokens() fail {
  let extra_key = m_key(1)
  market.spend(
    m_tranche,
    test_settings_policy,
    test_settings_token_name,
    500,
    Some(m_listing(0)),
    Buy,
    m_ref(0),
    Transaction {
      ..placeholder,
      inputs: [
        Input {
          output_reference: m_ref(0),
          output: Output {
            address: addr.from_script(m_market),
            value: from_lovelace(2_000_000)
              |> add(m_tranche, m_key(0), 1)
              |> add(m_tranche, extra_key, 1),
            datum: InlineDatum(m_listing(0)),
            reference_script: None,
          },
        },
      ],
      outputs: [m_pay(0, 50_000_000)],
    }
      |> with_settings(m_params(False, 0)),
  )
}

test b2_rejects_wrong_policy() fail {
  let wrong_policy = #"ff000000000000000000000000000000000000000000000000000000"
  market.spend(
    m_tranche,
    test_settings_policy,
    test_settings_token_name,
    500,
    Some(m_listing(0)),
    Buy,
    m_ref(0),
    Transaction {
      ..placeholder,
      inputs: [
        Input {
          output_reference: m_ref(0),
          output: Output {
            address: addr.from_script(m_market),
            value: from_lovelace(2_000_000) |> add(wrong_policy, m_key(0), 1),
            datum: InlineDatum(m_listing(0)),
            reference_script: None,
          },
        },
      ],
      outputs: [m_pay(0, 50_000_000)],
    }
      |> with_settings(m_params(False, 0)),
  )
}

// B4 -------------------------------------------------------------------------

test b4_fee_to_wrong_address_fails() {
  let fee_addr = addr.from_verification_key(
    #"fefefefefefefefefefefefefefefefefefefefefefefefefefefefe",
  )
  let wrong_fee_addr = addr.from_verification_key(
    #"abababababababababababababababababababababababababababab",
  )
  let params = MarketParams { paused: False, fee_bps: 100, fee_address: fee_addr }
  let tag: Data = m_ref(0)
  let seller_pay = m_pay(0, 50_000_000)
  let bad_fee_pay = Output {
    address: wrong_fee_addr,
    value: from_lovelace(500_000),
    datum: InlineDatum(tag),
    reference_script: None,
  }
  !run_buy(
    0,
    Transaction {
      ..placeholder,
      inputs: [m_input(0)],
      outputs: [seller_pay, bad_fee_pay],
    }
      |> with_settings(params),
  )
}
