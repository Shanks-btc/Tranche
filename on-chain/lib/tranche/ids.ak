use aiken/cbor
use aiken/crypto.{blake2b_224}
use aiken/primitive/bytearray
use cardano/transaction.{OutputReference}

pub const lock_prefix: ByteArray = #"00"

pub const key_prefix: ByteArray = #"01"

/// 28-byte position id derived from the one-shot seed UTxO.
pub fn position_id(seed: OutputReference) -> ByteArray {
  blake2b_224(cbor.serialise(seed))
}

pub fn lock_name(id: ByteArray) -> ByteArray {
  bytearray.concat(lock_prefix, id)
}

pub fn key_name(id: ByteArray) -> ByteArray {
  bytearray.concat(key_prefix, id)
}

/// The Key name matching a Lock name, if the name is a well-formed Lock.
pub fn key_for_lock(name: ByteArray) -> Option<ByteArray> {
  if bytearray.length(name) == 29 && bytearray.take(name, 1) == lock_prefix {
    Some(key_name(bytearray.drop(name, 1)))
  } else {
    None
  }
}

test golden_position_id() {
  let seed = OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: 0,
  }
  trace bytearray.to_hex(position_id(seed))
  bytearray.length(position_id(seed)) == 28
}
