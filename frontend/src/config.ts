export const NETWORK = (import.meta.env.VITE_NETWORK ?? "preprod") as
  | "preprod"
  | "preview";

export const NETWORK_ID = NETWORK === "preprod" ? 0 : 0;

export const PROVIDER_KIND = (
  import.meta.env.VITE_PROVIDER ?? "koios"
) as "koios" | "blockfrost";

export const KOIOS_API_KEY = (
  import.meta.env.VITE_KOIOS_API_KEY ?? ""
) as string;

export const BLOCKFROST_PROJECT_ID = (
  import.meta.env.VITE_BLOCKFROST_PROJECT_ID ?? ""
) as string;

export const EXPLORER_BASE = `https://${NETWORK}.cardanoscan.io`;

export const DEPLOYMENT = {
  network: "preprod",
  tranche: {
    gapMs: 3_600_000,
    policyId:
      "826297350e7263958949f7e5cc07f5fffa99cae535c30c2107378bf5",
    rewardAddress:
      "stake_test17zpx99e4peex89vff8m7tnq87hll4xw2u56uxrppqumchagk9vc8j",
  },
  market: {
    params: {
      tranchePolicy:
        "826297350e7263958949f7e5cc07f5fffa99cae535c30c2107378bf5",
      settingsPolicy:
        "a973712bd21d0ecc72fde6ee143c9348fb2d769f17d34c4f359df3c0",
      settingsName: "73657474696e6773",
      maxFeeBps: 500,
    },
    address:
      "addr_test1wzgh5gelq5w29l8rp9cj6g2dfs4yxd2x66qfwdqx0y9ag8qyqmn3m",
  },
  settings: {
    seedUtxo: {
      txHash:
        "fac1ff96be4ab55f0a42bd2d44cf758feb6390c7fc5bfd64a517eac1b23e872d",
      outputIndex: 1,
    },
    authKeyHash:
      "f5f09d26b868dda32ae6ec586b9b94608a2186aff43ef1ed57b3305f",
    applyDelay: 300_000,
    policyId:
      "a973712bd21d0ecc72fde6ee143c9348fb2d769f17d34c4f359df3c0",
    address:
      "addr_test1wz5hxuft6gwsanrjlhnwu9pujdy0kttknutaxnz0xkwl8sqlkq9c3",
  },
} as const;
