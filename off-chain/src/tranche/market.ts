import {
  mConStr0,
  mConStr1,
  output,
  referenceInput,
  spend,
  type PartEntry,
  type UTxO,
} from "@meshsdk/core";
import { authorizationParts, type Credential } from "@contracts-library/meshjs";

import {
  marketScript,
  marketAddress,
  type MarketScriptParams,
} from "./scripts.js";
import { tagDatum, listingToData, type Listing } from "./data.js";

export type ListInput = {
  keyUtxo: UTxO;
  seller: Credential;
  sellerAddress: string;
  keyNameHex: string;
  price: bigint;
  marketParams: MarketScriptParams;
  networkId: number;
};

export function listParts(input: ListInput): PartEntry[] {
  const mAddr = marketAddress(input.marketParams, input.networkId);
  const listing: Listing = {
    seller: input.seller,
    sellerAddress: input.sellerAddress,
    keyName: input.keyNameHex,
    price: input.price,
  };
  const policy = input.marketParams.tranchePolicy;

  return [
    spend.pubKey({ utxo: input.keyUtxo }),
    output({
      address: mAddr,
      value: { [policy + input.keyNameHex]: 1n },
      datum: { type: "inline", data: listingToData(listing) },
      label: "listing",
    }),
  ];
}

export type BuyInput = {
  listingUtxo: UTxO;
  listing: Listing;
  settingsUtxo: UTxO;
  buyerAddress: string;
  marketParams: MarketScriptParams;
  feeBps: number;
  feeAddress: string;
};

export function buyParts(input: BuyInput): PartEntry[] {
  const mScript = marketScript(input.marketParams);
  const policy = input.marketParams.tranchePolicy;

  const price = input.listing.price;
  const fee = (price * BigInt(input.feeBps)) / 10_000n;

  const tag = tagDatum(
    input.listingUtxo.input.txHash,
    input.listingUtxo.input.outputIndex,
  );

  const parts: PartEntry[] = [
    spend.plutus({
      utxo: input.listingUtxo,
      script: mScript,
      redeemer: { data: mConStr0([]) },
      label: "listing",
    }),
    referenceInput({ utxo: input.settingsUtxo, label: "settings" }),
  ];

  if (input.listing.sellerAddress === input.feeAddress) {
    parts.push(
      output({
        address: input.listing.sellerAddress,
        value: { lovelace: price + fee },
        datum: { type: "inline", data: tag },
        label: "sellerFee",
      }),
    );
  } else {
    parts.push(
      output({
        address: input.listing.sellerAddress,
        value: { lovelace: price },
        datum: { type: "inline", data: tag },
        label: "seller",
      }),
      output({
        address: input.feeAddress,
        value: { lovelace: fee },
        datum: { type: "inline", data: tag },
        label: "fee",
      }),
    );
  }

  parts.push(
    output({
      address: input.buyerAddress,
      value: { [policy + input.listing.keyName]: 1n },
      label: "key",
    }),
  );

  return parts;
}

export type CancelInput = {
  listingUtxo: UTxO;
  seller: Credential;
  marketParams: MarketScriptParams;
};

export function cancelListingParts(input: CancelInput): PartEntry[] {
  const mScript = marketScript(input.marketParams);

  return [
    spend.plutus({
      utxo: input.listingUtxo,
      script: mScript,
      redeemer: { data: mConStr1([]) },
      label: "listing",
    }),
    ...authorizationParts(input.seller, undefined),
  ];
}
