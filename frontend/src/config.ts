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

export const EXPLORER_BASE = `https://preprod.cexplorer.io`;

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
  txIds: {
    deploy: "3d6225ebda97cb40f1cd8fa520bf0495be4a1c9eea4583abef4ffb822a92cf44",
    create: "0c448f4d011db8adf00f9d7158071d3f4f844ce7c94ef7d2a93226c88f2efc9d",
    claim: "1725e3ab19f5f194d7c8aef34fb9703ac39ada91c7ded58696ea9ea0004eed58",
    list: "ac1ad96c49a9589e2dd7d4e08000ee614773929912b849c167592c26f096258f",
    buy: "25c25c46239f3e1372b5606915ed922a65e070f0760ed0f960bd5d2447304860",
    cancel: "f88f0baf670a5714ed2a593320dd30de458d07415fdd2c520568cd084dec73de",
    finalClaimBurn: "fa1ce041d6cea6e4428ce5fccc93f3d58f007536a9d6dee5769baed6e10e4cd1",
  },
} as const;
