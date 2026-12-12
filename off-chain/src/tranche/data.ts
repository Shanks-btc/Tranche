import {
  type Data,
  deserializeDatum,
  mConStr0,
} from "@meshsdk/core";
import {
  addressToData,
  credentialToData,
  type Credential,
} from "@contracts-library/meshjs";

export type Listing = {
  seller: Credential;
  sellerAddress: string;
  keyName: string;
  price: bigint;
};

export function listingToData(l: Listing): Data {
  return mConStr0([
    credentialToData(l.seller),
    addressToData(l.sellerAddress),
    l.keyName,
    l.price,
  ]);
}

type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  int?: number | bigint;
  bytes?: string;
};

function constrIndex(value: PlutusJson | undefined): number | null {
  const index = value?.constructor;
  return typeof index === "number" || typeof index === "bigint"
    ? Number(index)
    : null;
}

function decodeCredential(value: PlutusJson | undefined): Credential {
  const idx = constrIndex(value);
  const hash = value?.fields?.[0]?.bytes;
  if ((idx !== 0 && idx !== 1) || !hash) {
    throw new Error("Invalid credential encoding");
  }
  return idx === 0 ? { kind: "key", hash } : { kind: "script", hash };
}

function decodeAddress(value: PlutusJson | undefined): string {
  // We only need to store the raw address data for round-tripping through Listing
  // For the query module, we reconstruct the bech32 address from the on-chain datum
  // For listing purposes, the seller_address field in the listing stores the bech32 address
  throw new Error("Use listingFromUtxo for decoding listings from chain data");
}

export function listingFromDatum(
  datumCbor: string,
): { seller: Credential; keyName: string; price: bigint } {
  const json = deserializeDatum<PlutusJson>(datumCbor);
  if (constrIndex(json) !== 0 || !json.fields || json.fields.length < 4) {
    throw new Error("Not a Listing datum");
  }
  const [sellerField, _addressField, keyNameField, priceField] = json.fields;
  return {
    seller: decodeCredential(sellerField),
    keyName: keyNameField?.bytes ?? "",
    price: BigInt(priceField?.int ?? 0),
  };
}


export function tagDatum(
  txHash: string,
  outputIndex: number,
): Data {
  return mConStr0([txHash, outputIndex]);
}
