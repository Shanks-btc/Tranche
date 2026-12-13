/**
 * Preprod smoke test — exercises flows 1–6 against the live deployment.
 */
import {
  deserializeAddress,
  MeshWallet,
  TxBuilder,
  type BuiltTx,
  type UTxO,
} from "@meshsdk/core";
import { vestingScriptAddress } from "@contracts-library/meshjs";

import {
  createWalletFromEnv,
  loadDeployment,
  loadEnv,
  resolveNetwork,
  saveDeployment,
  waitForTx,
} from "../src/node.js";
import {
  chainTime,
  ProtocolSettings,
} from "../src/settings.js";
import {
  type MarketScriptParams,
} from "../src/tranche/scripts.js";
import { lockName, keyName } from "../src/tranche/ids.js";
import { decodeVestingDatum } from "../src/tranche/data.js";
import { claimTrancheParts } from "../src/tranche/claim.js";
import { listParts, buyParts, cancelListingParts } from "../src/tranche/market.js";
import { listings } from "../src/tranche/query.js";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function signAndSubmit(built: BuiltTx): Promise<string> {
  await built.sign();
  await built.submit();
  return built.txHash;
}

function findUtxoWith(utxos: UTxO[], unit: string): UTxO | undefined {
  return utxos.find((u) =>
    u.output.amount.some((a) => a.unit === unit && BigInt(a.quantity) > 0n),
  );
}

// ---- Bootstrap ----
const env = loadEnv();
if (!env.ok) { console.error("Missing env:", env.missing); process.exit(1); }

const { wallet, provider } = await createWalletFromEnv(env.env);
const network = await resolveNetwork(env.env, provider);
const deployerAddr = await wallet.getChangeAddress();
const { pubKeyHash: deployerPkh } = deserializeAddress(deployerAddr);
console.log("deployer:", deployerAddr);

const dep = loadDeployment("preprod")!;
if (!dep) { console.error("No deployments/preprod.json"); process.exit(1); }

const GAP_MS = dep.tranche.gapMs;
const POLICY = dep.tranche.policyId;
const settingsDep = {
  seedUtxo: dep.settings.seedUtxo,
  authKeyHash: dep.settings.authKeyHash,
  applyDelay: dep.settings.applyDelay,
};
const vestingAddr = vestingScriptAddress(env.env.networkId);
const mParams: MarketScriptParams = dep.market.params;

const settings = new ProtocolSettings({
  provider,
  wallet,
  network,
  deployment: settingsDep,
});

const txIds: Record<string, string> = { ...(dep as any).txIds };

// Buyer wallet (account index 1)
const buyerWallet = new MeshWallet({
  networkId: env.env.networkId,
  fetcher: provider,
  submitter: provider,
  key: { type: "mnemonic", words: env.env.mnemonic },
  accountIndex: 1,
});
await buyerWallet.init();
const buyerAddr = await buyerWallet.getChangeAddress();
const { pubKeyHash: buyerPkh } = deserializeAddress(buyerAddr);
console.log("buyer:", buyerAddr);

// ---- Flow 3: Partial claim ----
console.log("\n--- Flow 3: Partial claim ---");
const POS_ID = txIds.createPositionId;
if (!POS_ID) throw new Error("No position ID in txIds — run create first");

const lName = lockName(POS_ID);
const kName = keyName(POS_ID);
const lockUnit = POLICY + lName;
const keyUnit = POLICY + kName;

await wait(10_000);
let vestingUtxos = await provider.fetchAddressUTxOs(vestingAddr, lockUnit);
let vestingUtxo = vestingUtxos.find(
  (u) => u.output.plutusData && findUtxoWith([u], lockUnit),
);
if (!vestingUtxo) {
  vestingUtxos = await provider.fetchAddressUTxOs(vestingAddr);
  vestingUtxo = findUtxoWith(vestingUtxos, lockUnit);
}
if (!vestingUtxo) throw new Error("Vesting UTxO not found for lock " + lockUnit);
console.log("vesting:", vestingUtxo.input.txHash + "#" + vestingUtxo.input.outputIndex);

const datum = decodeVestingDatum(vestingUtxo.output.plutusData!);
console.log("datum: start", datum.startTime, "end", datum.endTime, "recovery", datum.recoveryTime);

let keyUtxo = findUtxoWith(await provider.fetchAddressUTxOs(deployerAddr), keyUnit);
if (!keyUtxo) throw new Error("Key token not found in deployer wallet");

const claimTime = await chainTime(provider);
const claimBuilt = await new TxBuilder({ network, provider }).build(
  claimTrancheParts({
    vestingUtxo,
    datum,
    keyUtxo,
    validFrom: claimTime,
    burn: false,
    gapMs: GAP_MS,
    positionId: POS_ID,
  }),
  { payer: wallet },
);
const claimTx = await signAndSubmit(claimBuilt);
await waitForTx(provider, claimTx, deployerAddr);
txIds.claim = claimTx;
console.log("claim tx:", claimTx);

// ---- Flow 4: List on market ----
console.log("\n--- Flow 4: List ---");
keyUtxo = findUtxoWith(await provider.fetchAddressUTxOs(deployerAddr), keyUnit);
if (!keyUtxo) throw new Error("Key not found after claim");

const listBuilt = await new TxBuilder({ network, provider }).build(
  listParts({
    keyUtxo,
    seller: { kind: "key", hash: deployerPkh },
    sellerAddress: deployerAddr,
    keyNameHex: kName,
    price: 50_000_000n,
    marketParams: mParams,
    networkId: env.env.networkId,
  }),
  { payer: wallet },
);
const listTx = await signAndSubmit(listBuilt);
await waitForTx(provider, listTx);
txIds.list = listTx;
console.log("list tx:", listTx);

// ---- Flow 5: Buy from buyer ----
console.log("\n--- Flow 5: Buy ---");
await wait(5_000);
const marketItems = await listings(provider, mParams, env.env.networkId);
const myListing = marketItems.find((l) => l.positionId === POS_ID);
if (!myListing) throw new Error("Listing not found on market");

const settingsState = await settings.fetch();
const feeBps = settingsState.state.feeBps;

const buyBuilt = await new TxBuilder({ network, provider }).build(
  buyParts({
    listingUtxo: myListing.utxo,
    listing: {
      seller: { kind: "key", hash: deployerPkh },
      sellerAddress: deployerAddr,
      keyName: kName,
      price: 50_000_000n,
    },
    settingsUtxo: settingsState.utxo,
    buyerAddress: buyerAddr,
    marketParams: mParams,
    feeBps,
    feeAddress: deployerAddr,
  }),
  { payer: buyerWallet },
);
const buyTx = await signAndSubmit(buyBuilt);
await waitForTx(provider, buyTx, buyerAddr);
txIds.buy = buyTx;
console.log("buy tx:", buyTx);

// ---- Flow 5b: buyer re-lists then cancels ----
console.log("\n--- Flow 5b: Cancel listing ---");
let buyerKey = findUtxoWith(await provider.fetchAddressUTxOs(buyerAddr), keyUnit);
if (!buyerKey) throw new Error("Buyer doesn't have key after buy");

const list2Built = await new TxBuilder({ network, provider }).build(
  listParts({
    keyUtxo: buyerKey,
    seller: { kind: "key", hash: buyerPkh },
    sellerAddress: buyerAddr,
    keyNameHex: kName,
    price: 80_000_000n,
    marketParams: mParams,
    networkId: env.env.networkId,
  }),
  { payer: buyerWallet },
);
const list2Tx = await signAndSubmit(list2Built);
await waitForTx(provider, list2Tx);
txIds.list2 = list2Tx;
console.log("re-list tx:", list2Tx);

await wait(5_000);
const listing2Items = await listings(provider, mParams, env.env.networkId);
const listing2 = listing2Items.find((l) => l.positionId === POS_ID);
if (!listing2) throw new Error("Re-listed position not found");

const cancelBuilt = await new TxBuilder({ network, provider }).build(
  cancelListingParts({
    listingUtxo: listing2.utxo,
    seller: { kind: "key", hash: buyerPkh },
    marketParams: mParams,
  }),
  { payer: buyerWallet },
);
const cancelTx = await signAndSubmit(cancelBuilt);
await waitForTx(provider, cancelTx, buyerAddr);
txIds.cancel = cancelTx;
console.log("cancel tx:", cancelTx);

// ---- Flow 5c: underpaid buy fails ----
console.log("\n--- Flow 5c: Underpaid buy (expect failure) ---");
buyerKey = findUtxoWith(await provider.fetchAddressUTxOs(buyerAddr), keyUnit);
if (!buyerKey) throw new Error("Buyer doesn't have key after cancel");

const list3Built = await new TxBuilder({ network, provider }).build(
  listParts({
    keyUtxo: buyerKey,
    seller: { kind: "key", hash: buyerPkh },
    sellerAddress: buyerAddr,
    keyNameHex: kName,
    price: 80_000_000n,
    marketParams: mParams,
    networkId: env.env.networkId,
  }),
  { payer: buyerWallet },
);
const list3Tx = await signAndSubmit(list3Built);
await waitForTx(provider, list3Tx);
txIds.list3 = list3Tx;

await wait(5_000);
const listing3Items = await listings(provider, mParams, env.env.networkId);
const listing3 = listing3Items.find((l) => l.positionId === POS_ID);
if (!listing3) throw new Error("Third listing not found");

const settingsState2 = await settings.fetch();
try {
  const underpaidBuilt = await new TxBuilder({ network, provider }).build(
    buyParts({
      listingUtxo: listing3.utxo,
      listing: {
        seller: { kind: "key", hash: buyerPkh },
        sellerAddress: buyerAddr,
        keyName: kName,
        price: 40_000_000n,
      },
      settingsUtxo: settingsState2.utxo,
      buyerAddress: deployerAddr,
      marketParams: mParams,
      feeBps,
      feeAddress: deployerAddr,
    }),
    { payer: wallet },
  );
  await signAndSubmit(underpaidBuilt);
  console.log("ERROR: underpaid buy should have failed");
} catch (e: any) {
  console.log("underpaid buy correctly rejected:", e.message?.slice(0, 120));
}

// Cancel so buyer gets key back for final claim
const listing3Left = (await listings(provider, mParams, env.env.networkId))
  .find((l) => l.positionId === POS_ID);
if (listing3Left) {
  const cancel2Built = await new TxBuilder({ network, provider }).build(
    cancelListingParts({
      listingUtxo: listing3Left.utxo,
      seller: { kind: "key", hash: buyerPkh },
      marketParams: mParams,
    }),
    { payer: buyerWallet },
  );
  const cancel2Tx = await signAndSubmit(cancel2Built);
  await waitForTx(provider, cancel2Tx, buyerAddr);
  txIds.cancelAfterUnderpaid = cancel2Tx;
  console.log("cancel after underpaid test tx:", cancel2Tx);
}

// ---- Flow 6: Final claim + burn ----
console.log("\n--- Flow 6: Final claim + burn ---");
let vUtxo = findUtxoWith(await provider.fetchAddressUTxOs(vestingAddr, lockUnit), lockUnit);
if (!vUtxo) vUtxo = findUtxoWith(await provider.fetchAddressUTxOs(vestingAddr), lockUnit);
if (!vUtxo) throw new Error("Vesting UTxO not found for final claim");
const finalDatum = decodeVestingDatum(vUtxo.output.plutusData!);

const now = await chainTime(provider);
const remaining = finalDatum.endTime - now;
if (remaining > 0) {
  console.log(`Waiting ${Math.ceil(remaining / 1000)}s for vesting to end...`);
  await wait(remaining + 30_000);
}

// Refresh UTxOs
vUtxo = findUtxoWith(await provider.fetchAddressUTxOs(vestingAddr, lockUnit), lockUnit);
if (!vUtxo) vUtxo = findUtxoWith(await provider.fetchAddressUTxOs(vestingAddr), lockUnit);
if (!vUtxo) throw new Error("Vesting UTxO gone before final claim");

const finalKey = findUtxoWith(await provider.fetchAddressUTxOs(buyerAddr), keyUnit);
if (!finalKey) throw new Error("Buyer doesn't have key for final claim");

const finalTime = await chainTime(provider);
const finalBuilt = await new TxBuilder({ network, provider }).build(
  claimTrancheParts({
    vestingUtxo: vUtxo,
    datum: decodeVestingDatum(vUtxo.output.plutusData!),
    keyUtxo: finalKey,
    validFrom: finalTime,
    burn: true,
    gapMs: GAP_MS,
    positionId: POS_ID,
  }),
  { payer: buyerWallet },
);
const finalTx = await signAndSubmit(finalBuilt);
await waitForTx(provider, finalTx, buyerAddr);
txIds.finalClaimBurn = finalTx;
console.log("final claim + burn tx:", finalTx);

// ---- Save results ----
(dep as any).txIds = txIds;
saveDeployment(dep);
console.log("\n--- Preprod smoke test complete ---");
for (const [k, v] of Object.entries(txIds)) {
  console.log(`  ${k}: ${v}`);
}
console.log("All tx IDs saved to deployments/preprod.json");
