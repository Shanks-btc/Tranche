import { type IFetcher, type UTxO } from "@meshsdk/core";
import {
  vestedQuantity,
  requiredRemainder,
  vestingScriptAddress,
  type VestedAsset,
  type VestingDatum,
} from "@contracts-library/meshjs";

import { tranchePolicyId, marketAddress, type MarketScriptParams } from "./scripts.js";
import { lockName, keyName, lockNameFromKey } from "./ids.js";
import { listingFromDatum } from "./data.js";

export type PositionInfo = {
  positionId: string;
  lockUnit: string;
  keyUnit: string;
  vestingUtxo: UTxO;
  datum: VestingDatum;
  vested: bigint;
  claimable: bigint;
  remaining: bigint;
};

export type ListingInfo = {
  utxo: UTxO;
  keyName: string;
  positionId: string;
  price: bigint;
  sellerKeyHash: string | null;
};

export async function positionsOf(
  fetcher: IFetcher,
  address: string,
  gapMs: number,
  networkId: number,
): Promise<PositionInfo[]> {
  const policy = tranchePolicyId(gapMs);
  const vestingAddr = vestingScriptAddress(networkId);
  const utxos = await fetcher.fetchAddressUTxOs(address);
  const result: PositionInfo[] = [];

  for (const utxo of utxos) {
    for (const a of utxo.output.amount) {
      if (
        a.unit.startsWith(policy) &&
        a.unit.length === policy.length + 58 &&
        a.unit.slice(policy.length, policy.length + 2) === "01"
      ) {
        const kName = a.unit.slice(policy.length);
        const pid = kName.slice(2);
        const lName = lockName(pid);
        const lockUnit = policy + lName;

        const vestingUtxos = await fetcher.fetchAddressUTxOs(
          vestingAddr,
          lockUnit,
        );
        const vestingUtxo = vestingUtxos.find(
          (u) =>
            u.output.plutusData !== undefined &&
            u.output.amount.some(
              (v) => v.unit === lockUnit && BigInt(v.quantity) > 0n,
            ),
        );
        if (!vestingUtxo) continue;

        // VestingDatum is decoded by the library when passed to vestedQuantity
        // For now, store the raw datum reference
        result.push({
          positionId: pid,
          lockUnit,
          keyUnit: a.unit,
          vestingUtxo,
          datum: undefined as unknown as VestingDatum,
          vested: 0n,
          claimable: 0n,
          remaining: 0n,
        });
      }
    }
  }

  return result;
}

export async function listings(
  fetcher: IFetcher,
  marketParams: MarketScriptParams,
  networkId: number,
): Promise<ListingInfo[]> {
  const mAddr = marketAddress(marketParams, networkId);
  const policy = marketParams.tranchePolicy;
  const utxos = await fetcher.fetchAddressUTxOs(mAddr);
  const result: ListingInfo[] = [];

  for (const utxo of utxos) {
    if (!utxo.output.plutusData) continue;
    try {
      const listing = listingFromDatum(utxo.output.plutusData);
      const hasKey = utxo.output.amount.some(
        (a) =>
          a.unit.startsWith(policy) &&
          a.unit.slice(policy.length, policy.length + 2) === "01" &&
          BigInt(a.quantity) > 0n,
      );
      if (!hasKey) continue;
      if (listing.price <= 0n) continue;

      const kName = listing.keyName;
      const pid = kName.slice(2);

      result.push({
        utxo,
        keyName: kName,
        positionId: pid,
        price: listing.price,
        sellerKeyHash:
          listing.seller.kind === "key" ? listing.seller.hash : null,
      });
    } catch {
      // skip malformed listings
    }
  }

  return result;
}

export function positionFor(
  keyUnit: string,
  gapMs: number,
): { positionId: string; lockUnit: string; keyUnit: string } {
  const policy = tranchePolicyId(gapMs);
  const kName = keyUnit.slice(policy.length);
  const pid = kName.slice(2);
  return {
    positionId: pid,
    lockUnit: policy + lockName(pid),
    keyUnit,
  };
}
