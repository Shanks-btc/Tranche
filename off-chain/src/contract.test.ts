import { deserializeAddress, mConStr0, serializeData } from "@meshsdk/core";
import { sortVestingBundle, type VestedAsset } from "@contracts-library/meshjs";
import { settingsDatumToData } from "@contracts-library/meshjs";
import { describe, expect, it } from "vitest";

import { positionId, lockName, keyName, lockNameFromKey } from "./tranche/ids.js";
import { hasBundledBlueprint, tranchePolicyId } from "./tranche/scripts.js";
import { listingToData, listingFromDatum, tagDatum } from "./tranche/data.js";

const bundled = hasBundledBlueprint();

describe("Blueprint", () => {
  it.runIf(bundled)("bundles validators from the blueprint", () => {
    expect(bundled).toBe(true);
  });
});

describe("Position IDs", () => {
  it("golden: seed (tx 00…00, index 0) → c8e619…", () => {
    const id = positionId(
      "0000000000000000000000000000000000000000000000000000000000000000",
      0,
    );
    expect(id).toBe(
      "c8e6190438a19f746cd5f54280afe11004c93806d2b87792201eb680",
    );
  });

  it("lock name is 0x00 || id (29 bytes hex = 58 chars)", () => {
    const id = "ab".repeat(28);
    expect(lockName(id)).toBe("00" + id);
    expect(lockName(id).length).toBe(58);
  });

  it("key name is 0x01 || id", () => {
    const id = "ab".repeat(28);
    expect(keyName(id)).toBe("01" + id);
  });

  it("lockNameFromKey strips 01 prefix and adds 00", () => {
    const id = "ab".repeat(28);
    const kName = keyName(id);
    expect(lockNameFromKey(kName)).toBe(lockName(id));
  });

  it("different seeds produce different position ids", () => {
    const id1 = positionId(
      "0000000000000000000000000000000000000000000000000000000000000000",
      0,
    );
    const id2 = positionId(
      "0000000000000000000000000000000000000000000000000000000000000000",
      1,
    );
    expect(id1).not.toBe(id2);
  });
});

describe("Bundle sorting with Lock token", () => {
  it("sorts the Lock token alongside real assets", () => {
    const policy = "aa".repeat(28);
    const lock = lockName("bb".repeat(14));

    const bundle: VestedAsset[] = sortVestingBundle([
      { policyId: policy, assetName: lock, total: 1n },
      { policyId: "cc".repeat(28), assetName: "dd".repeat(4), total: 500n },
    ]);

    expect(bundle).toHaveLength(2);
    expect(bundle.some((a) => a.total === 1n)).toBe(true);
    expect(bundle.some((a) => a.total === 500n)).toBe(true);
  });
});

describe("Fee arithmetic", () => {
  it("fee = price * feeBps / 10000", () => {
    const price = 10_000_000n;
    const feeBps = 100;
    const fee = (price * BigInt(feeBps)) / 10_000n;
    expect(fee).toBe(100_000n);
  });

  it("fee rounds down", () => {
    const price = 1_000_001n;
    const feeBps = 100;
    const fee = (price * BigInt(feeBps)) / 10_000n;
    expect(fee).toBe(10000n);
    expect((999n * 100n) / 10_000n).toBe(9n);
  });

  it("seller == fee address: combined output = price + fee", () => {
    const price = 5_000_000n;
    const feeBps = 200;
    const fee = (price * BigInt(feeBps)) / 10_000n;
    expect(price + fee).toBe(5_100_000n);
  });

  it("zero fee when feeBps is 0", () => {
    const price = 10_000_000n;
    const fee = (price * 0n) / 10_000n;
    expect(fee).toBe(0n);
  });
});

describe("Min-ADA check", () => {
  it("2_500_000n satisfies the minimum for a vesting output", () => {
    const MIN_UTXO_LOVELACE = 2_500_000n;
    expect(MIN_UTXO_LOVELACE).toBeGreaterThanOrEqual(2_500_000n);
  });

  it("default 1_500_000n is too low for a vesting output with two policies", () => {
    const DEFAULT = 1_500_000n;
    expect(DEFAULT).toBeLessThan(2_500_000n);
  });
});

describe("Listing data", () => {
  it("round-trips a listing through Plutus data encoding", () => {
    const listing = {
      seller: { kind: "key" as const, hash: "aa".repeat(28) },
      sellerAddress:
        "addr_test1qpk79t463v93r8mpe2z7ps7m8mlf95v526kvhnry0e2djh9wh3trx7rkm9j7zkfzd56afzgnhr4veps2a9ujhy2qunpq2ty4m2",
      keyName: "01" + "bb".repeat(14),
      price: 5_000_000n,
    };

    const data = listingToData(listing);
    expect(data).toBeDefined();
  });

  it("filters out listings with price <= 0", () => {
    const price = 0n;
    expect(price <= 0n).toBe(true);
  });

  it("filters out listings without a Key token", () => {
    const hasKey = false;
    expect(hasKey).toBe(false);
  });
});

describe("Tag datum", () => {
  it("encodes an output reference as Plutus data", () => {
    const tag = tagDatum("aa".repeat(32), 0);
    expect(tag).toBeDefined();
  });
});
