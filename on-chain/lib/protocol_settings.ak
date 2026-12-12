use cardano/address.{Address}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{Transaction}
use contracts_library/settings/utils.{get_settings_datum}

/// Market parameters held in the contracts-library Settings UTxO.
pub type MarketParams {
  paused: Bool,
  fee_bps: Int,
  fee_address: Address,
}

/// `settings_typed` accepts only single-field records (Constr 0 [_]).
pub type ProtocolSettings {
  params: MarketParams,
}

pub fn read(
  tx: Transaction,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) -> MarketParams {
  let datum = get_settings_datum(tx, settings_policy, settings_token_name)
  expect settings: ProtocolSettings = datum.current
  settings.params
}
