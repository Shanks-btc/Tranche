import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { config as loadDotenv } from "dotenv";
import {
  applyParamsToScript,
  builtinByteString,
  deserializeAddress,
  integer,
  MeshWallet,
  mConStr0,
  mConStr1,
  mint,
  output,
  referenceInput,
  resolveNativeScriptHash,
  resolveScriptHash,
  spend,
  TxBuilder,
  validity,
  YaciProvider,
  type BuiltTx,
  type NetworkInput,
  type PlutusScript,
  type UTxO,
} from "@meshsdk/core";
import { fromBuilderToPlutusData, blake2b } from "@meshsdk/core-cst";
import {
  authorizationParts,
  cancelParts,
  claimParts,
  claimRedeemer,
  lockParts,
  registerWithdrawalScript,
  sortVestingBundle,
  vestingDatumToData,
  vestingScript,
  vestingScriptAddress,
  type VestingDatum,
  type Credential,
} from "@contracts-library/meshjs";
import { describe, expect, it } from "vitest";

import { resolveNetwork, waitForTx, waitUntil } from "./node.js";
import {
  chainTime,
  launchSettings,
  protocolSettingsData,
  ProtocolSettings,
  type MarketParamsValue,
} from "./settings.js";
import { listingToData, tagDatum, type Listing } from "./tranche/data.js";
import { type MarketScriptParams } from "./tranche/scripts.js";

const here = dirname(fileURLToPath(import.meta.url));

for (const path of ["../.env", ".env.local", ".env"]) {
  const full = resolve(here, "..", path);
  if (existsSync(full)) loadDotenv({ path: full, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();

function loadBlueprint(): any | null {
  const bp = resolve(here, "..", "..", "blueprint", "plutus.json");
  if (!existsSync(bp)) return null;
  return JSON.parse(readFileSync(bp, "utf-8"));
}

const blueprint = loadBlueprint();
const canRun = indexerUrl !== "" && blueprint !== null;
const requireDevnet = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";

if (requireDevnet && indexerUrl !== "" && !blueprint) {
  describe("Tranche devnet e2e", () => {
    it("must run under CARDANO_INIT_REQUIRE_DEVNET", () => {
      throw new Error("Devnet is live but no blueprint — build on-chain first.");
    });
  });
}

const VESTING_HASH = "22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1";
const MIN_RECOVERY_GAP_MS = 30_000;
const LV = "V3" as const;

function findValidator(bp: any, suffix: string): string {
  const v = bp.validators.find(
    (e: any) => e.title === suffix || e.title.endsWith(`.${suffix}`),
  );
  if (!v) throw new Error(`Validator "${suffix}" not found`);
  return v.compiledCode;
}

function trancheScript(gapMs: number): PlutusScript {
  return {
    code: applyParamsToScript(
      findValidator(blueprint, "tranche.mint"),
      [builtinByteString(VESTING_HASH), integer(gapMs)],
      "JSON",
    ),
    version: LV,
  };
}

function tranchePublishScript(gapMs: number): PlutusScript {
  return {
    code: applyParamsToScript(
      findValidator(blueprint, "tranche.publish"),
      [builtinByteString(VESTING_HASH), integer(gapMs)],
      "JSON",
    ),
    version: LV,
  };
}

function marketScript(p: MarketScriptParams): PlutusScript {
  return {
    code: applyParamsToScript(
      findValidator(blueprint, "market.market.spend"),
      [
        builtinByteString(p.tranchePolicy),
        builtinByteString(p.settingsPolicy),
        builtinByteString(p.settingsName),
        integer(p.maxFeeBps),
      ],
      "JSON",
    ),
    version: LV,
  };
}

function positionId(txHash: string, outputIndex: number): string {
  const ref = mConStr0([txHash, outputIndex]);
  const cbor = fromBuilderToPlutusData({ type: "Mesh", content: ref }).toCbor();
  return blake2b.hash(cbor, 28);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function signAndSubmit(built: BuiltTx): Promise<string> {
  await built.sign();
  await built.submit();
  return built.txHash;
}

async function poll<T>(
  fn: () => Promise<T>,
  ok: (v: T) => boolean,
  tries = 60,
  ms = 1000,
): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(ms);
  }
  throw new Error("timed out polling");
}

async function expectFailure(
  fn: () => Promise<unknown>,
  label: string,
): Promise<void> {
  try {
    await fn();
    throw new Error(`Expected failure: ${label}`);
  } catch (e: any) {
    if (e.message === `Expected failure: ${label}`) throw e;
    console.log(`${label} — correctly rejected: ${e.message.slice(0, 120)}`);
  }
}

function findUtxoWith(utxos: UTxO[], unit: string): UTxO | undefined {
  return utxos.find((u) =>
    u.output.amount.some((a) => a.unit === unit && BigInt(a.quantity) > 0n),
  );
}

(canRun ? describe : describe.skip)("Tranche devnet e2e", () => {
  it("full scenario: deploy, create, claim, list, buy, pause, final", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);

    // --- Two wallets: admin/holder and buyer ---
    const mkWallet = async () => {
      const brewed = MeshWallet.brew();
      const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
      const w = new MeshWallet({
        networkId: 0,
        fetcher: provider,
        submitter: provider,
        key: { type: "mnemonic", words },
      });
      await w.init();
      return { wallet: w, words, address: await w.getChangeAddress() };
    };

    const admin = await mkWallet();
    const buyer = await mkWallet();

    await provider.addressTopup(admin.address, "10000");
    await provider.addressTopup(admin.address, "10000");
    await provider.addressTopup(admin.address, "10000");
    await provider.addressTopup(buyer.address, "10000");
    await provider.addressTopup(buyer.address, "10000");
    await poll(
      () => provider.fetchAddressUTxOs(admin.address),
      (u) => u.length >= 3,
    );
    await poll(
      () => provider.fetchAddressUTxOs(buyer.address),
      (u) => u.length >= 2,
    );

    const network: NetworkInput = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: admin.words,
      },
      provider,
    );

    // ================================================================
    // Step 1: Deploy — settings-init, register tranche, mint demo token
    // ================================================================
    const feeAddress = admin.address;
    const settingsInput = { provider, wallet: admin.wallet, network };
    const launch = await launchSettings({
      ...settingsInput,
      applyDelay: 0,
      params: { paused: false, feeBps: 100, feeAddress },
    });
    await waitForTx(provider, await signAndSubmit(launch.built));
    const settings = new ProtocolSettings({
      ...settingsInput,
      deployment: launch.deployment,
    });
    const state0 = await settings.read();
    expect(state0.paused).toBe(false);
    expect(state0.feeBps).toBe(100);
    console.log("Step 1a: settings launched");

    const tMint = trancheScript(MIN_RECOVERY_GAP_MS);
    const tPublish = tranchePublishScript(MIN_RECOVERY_GAP_MS);
    const tranchePID = resolveScriptHash(tMint.code, LV);
    const settingsRef = settings.ref;

    const marketParams: MarketScriptParams = {
      tranchePolicy: tranchePID,
      settingsPolicy: settingsRef.policyId,
      settingsName: settingsRef.tokenName,
      maxFeeBps: 10000,
    };
    const mScript = marketScript(marketParams);
    const marketAddr = (await import("@meshsdk/core")).resolvePlutusScriptAddress(
      mScript, 0,
    );

    const builder = new TxBuilder({ network, provider });
    const buyerBuilder = new TxBuilder({ network, provider });

    const regBuilt = await builder.build(
      [registerWithdrawalScript(tPublish)],
      { payer: admin.wallet },
    );
    await waitForTx(provider, await signAndSubmit(regBuilt));
    console.log("Step 1b: tranche registered");

    const { pubKeyHash: adminPkh } = deserializeAddress(admin.address);
    const nativeScript = { type: "sig" as const, keyHash: adminPkh };
    const demoPolicyId = resolveNativeScriptHash(nativeScript);
    const demoAssetName = Buffer.from("DEMO").toString("hex");
    const demoUnit = demoPolicyId + demoAssetName;

    const mintDemoBuilt = await builder.build(
      [
        mint.native({
          script: nativeScript,
          assets: { [demoAssetName]: 1_000_000n },
        }),
        output({
          address: admin.address,
          value: { lovelace: 2_000_000n, [demoUnit]: 1_000_000n },
        }),
      ],
      { payer: admin.wallet },
    );
    await waitForTx(
      provider,
      await signAndSubmit(mintDemoBuilt),
      admin.address,
    );
    console.log("Step 1c: demo token minted");

    // ================================================================
    // Step 2: Create a position (start ≈ now, end ≈ now + 90s)
    // ================================================================
    const utxos = await provider.fetchAddressUTxOs(admin.address);
    const seedUtxo = utxos[0];
    const pid = positionId(seedUtxo.input.txHash, seedUtxo.input.outputIndex);
    const lockName = "00" + pid;
    const keyName = "01" + pid;
    const lockUnit = tranchePID + lockName;
    const keyUnit = tranchePID + keyName;

    const now = await chainTime(provider);
    const startTime = now;
    const endTime = now + 90_000;
    const recoveryTime = endTime + MIN_RECOVERY_GAP_MS;

    const beneficiary: Credential = { kind: "script", hash: tranchePID };
    const locker: Credential = { kind: "key", hash: adminPkh };

    const vesting = sortVestingBundle([
      { policyId: demoPolicyId, assetName: demoAssetName, total: 1000n },
      { policyId: tranchePID, assetName: lockName, total: 1n },
    ]);

    const datum: VestingDatum = {
      beneficiary,
      locker,
      vesting,
      startTime,
      endTime,
      recoveryTime,
    };

    const vestingAddr = vestingScriptAddress(0);
    const seedRef = mConStr0([seedUtxo.input.txHash, seedUtxo.input.outputIndex]);

    const createBuilt = await builder.build(
      [
        spend.pubKey({ utxo: seedUtxo, label: "seed" }),
        mint.plutus({
          script: tMint,
          redeemer: { data: mConStr0([seedRef]) },
          assets: { [lockName]: 1n, [keyName]: 1n },
        }),
        ...lockParts({ datum, networkId: 0, minUtxoLovelace: 2_500_000n }),
        output({
          address: admin.address,
          value: { [keyUnit]: 1n },
          label: "key",
        }),
      ],
      { payer: admin.wallet },
    );
    const createTx = await signAndSubmit(createBuilt);
    await waitForTx(provider, createTx, admin.address);
    console.log("Step 2: position created, pid =", pid);

    // ================================================================
    // Step 3: Partial claim by the holder
    // ================================================================
    await wait(10_000);

    let vestingUtxo = findUtxoWith(
      await provider.fetchAddressUTxOs(vestingAddr),
      lockUnit,
    );
    expect(vestingUtxo, "vesting UTxO with Lock").toBeDefined();

    let keyUtxo = findUtxoWith(
      await provider.fetchAddressUTxOs(admin.address),
      keyUnit,
    );
    expect(keyUtxo, "admin UTxO with Key").toBeDefined();

    const claimValidFrom = await chainTime(provider);
    const claimBuilt = await builder.build(
      [
        ...claimParts({
          vestingUtxo: vestingUtxo!,
          datum,
          validFrom: claimValidFrom,
          authorizer: { scriptCbor: tMint.code },
          minUtxoLovelace: 2_500_000n,
        }),
        spend.pubKey({ utxo: keyUtxo! }),
      ],
      { payer: admin.wallet },
    );
    await claimBuilt.sign();
    try {
      const txJ = claimBuilt.toJSON();
      const exUnits = txJ?.built?.redeemers?.map((r: any) => ({
        tag: r.tag, mem: r.exUnits?.mem, steps: r.exUnits?.steps,
      }));
      console.log("Claim execution units:", JSON.stringify(exUnits));
    } catch {}
    await claimBuilt.submit();
    const claimTx = claimBuilt.txHash;
    await waitForTx(provider, claimTx, admin.address);
    console.log("Step 3: partial claim tx:", claimTx);

    // Post-claim assertions
    const elapsed = BigInt(claimValidFrom - startTime);
    const totalDuration = BigInt(endTime - startTime);
    const vestedDemo = (1000n * elapsed) / totalDuration;

    const postWallet = await provider.fetchAddressUTxOs(admin.address);
    const walletDemo = postWallet.reduce((acc, u) => {
      const a = u.output.amount.find((x) => x.unit === demoUnit);
      return acc + (a ? BigInt(a.quantity) : 0n);
    }, 0n);
    expect(walletDemo).toBe(1_000_000n - 1000n + vestedDemo);
    console.log(`  holder DEMO: ${walletDemo}, vested: ${vestedDemo}`);

    const continuation = findUtxoWith(
      await provider.fetchAddressUTxOs(vestingAddr),
      lockUnit,
    );
    expect(continuation, "continuation holds Lock").toBeDefined();
    const contDemoAmt = continuation!.output.amount.find((a) => a.unit === demoUnit);
    expect(BigInt(contDemoAmt?.quantity ?? "0")).toBe(1000n - vestedDemo);
    console.log(`  continuation DEMO: ${contDemoAmt?.quantity}`);

    // ================================================================
    // Step 4: Claim without the Key → expect failure (T1)
    // Buyer has no Key, so the tranche authorizer should reject
    // ================================================================
    vestingUtxo = findUtxoWith(
      await provider.fetchAddressUTxOs(vestingAddr),
      lockUnit,
    );
    const noKeyTime = await chainTime(provider);
    await expectFailure(async () => {
      const built = await buyerBuilder.build(
        [
          ...claimParts({
            vestingUtxo: vestingUtxo!,
            datum,
            validFrom: noKeyTime,
            authorizer: { scriptCbor: tMint.code },
            minUtxoLovelace: 2_500_000n,
          }),
        ],
        { payer: buyer.wallet },
      );
      await signAndSubmit(built);
    }, "Step 4: claim without Key (T1)");

    // ================================================================
    // Step 5: List on market; claim while listed fails (T8)
    // ================================================================
    keyUtxo = findUtxoWith(
      await provider.fetchAddressUTxOs(admin.address),
      keyUnit,
    );
    expect(keyUtxo, "Key UTxO for listing").toBeDefined();

    const listing: Listing = {
      seller: { kind: "key", hash: adminPkh },
      sellerAddress: admin.address,
      keyName: keyName,
      price: 5_000_000n,
    };

    const listBuilt = await builder.build(
      [
        spend.pubKey({ utxo: keyUtxo! }),
        output({
          address: marketAddr,
          value: { [keyUnit]: 1n },
          datum: { type: "inline", data: listingToData(listing) },
          label: "listing",
        }),
      ],
      { payer: admin.wallet },
    );
    const listTx = await signAndSubmit(listBuilt);
    await waitForTx(provider, listTx);
    console.log("Step 5a: listed, tx:", listTx);

    // Claim while listed — Key is at the market, holder can't authorize
    vestingUtxo = findUtxoWith(
      await provider.fetchAddressUTxOs(vestingAddr),
      lockUnit,
    );
    const listedClaimTime = await chainTime(provider);
    await expectFailure(async () => {
      const anyUtxo = (await provider.fetchAddressUTxOs(admin.address))[0];
      const built = await builder.build(
        [
          ...claimParts({
            vestingUtxo: vestingUtxo!,
            datum,
            validFrom: listedClaimTime,
            authorizer: { scriptCbor: tMint.code },
            minUtxoLovelace: 2_500_000n,
          }),
          spend.pubKey({ utxo: anyUtxo }),
        ],
        { payer: admin.wallet },
      );
      await signAndSubmit(built);
    }, "Step 5b: claim while listed (T8)");

    // ================================================================
    // Step 6: Buy by second wallet (fee paid)
    // ================================================================
    const marketUtxos = await provider.fetchAddressUTxOs(marketAddr);
    const listingUtxo = findUtxoWith(marketUtxos, keyUnit);
    expect(listingUtxo, "listing UTxO at market").toBeDefined();

    const settingsFetch = await settings.fetch();
    const price = listing.price;
    const feeBps = settingsFetch.state.feeBps;
    const fee = (price * BigInt(feeBps)) / 10_000n;
    const tag = tagDatum(
      listingUtxo!.input.txHash,
      listingUtxo!.input.outputIndex,
    );

    const buyParts = [
      spend.plutus({
        utxo: listingUtxo!,
        script: mScript,
        redeemer: { data: mConStr0([]) },
        label: "listing",
      }),
      referenceInput({ utxo: settingsFetch.utxo, label: "settings" }),
      output({
        address: admin.address,
        value: { lovelace: price + fee },
        datum: { type: "inline" as const, data: tag },
        label: "sellerFee",
      }),
      output({
        address: buyer.address,
        value: { [keyUnit]: 1n },
        label: "key",
      }),
    ];

    const buyBuilt = await buyerBuilder.build(buyParts, { payer: buyer.wallet });
    const buyTx = await signAndSubmit(buyBuilt);
    await waitForTx(provider, buyTx, buyer.address);
    console.log(`Step 6: bought, tx: ${buyTx}, fee: ${fee}`);

    // Verify buyer now has the Key
    const buyerKeyUtxo = findUtxoWith(
      await provider.fetchAddressUTxOs(buyer.address),
      keyUnit,
    );
    expect(buyerKeyUtxo, "buyer has Key after purchase").toBeDefined();

    // Extra: second Buy of the same listing fails (UTxO consumed)
    await expectFailure(async () => {
      const built = await buyerBuilder.build(buyParts, { payer: buyer.wallet });
      await signAndSubmit(built);
    }, "Extra: second Buy of same listing fails");

    // Extra: previous owner's claim after transfer fails
    vestingUtxo = findUtxoWith(
      await provider.fetchAddressUTxOs(vestingAddr),
      lockUnit,
    );
    const prevOwnerTime = await chainTime(provider);
    await expectFailure(async () => {
      const anyUtxo = (await provider.fetchAddressUTxOs(admin.address))[0];
      const built = await builder.build(
        [
          ...claimParts({
            vestingUtxo: vestingUtxo!,
            datum,
            validFrom: prevOwnerTime,
            authorizer: { scriptCbor: tMint.code },
            minUtxoLovelace: 2_500_000n,
          }),
          spend.pubKey({ utxo: anyUtxo }),
        ],
        { payer: admin.wallet },
      );
      await signAndSubmit(built);
    }, "Extra: previous owner claim after transfer fails");

    // ================================================================
    // Step 7: Pause → Buy of a second listing fails, Cancel works (T11)
    // ================================================================
    // New owner (buyer) lists the Key again
    const buyerKey = findUtxoWith(
      await provider.fetchAddressUTxOs(buyer.address),
      keyUnit,
    );
    expect(buyerKey, "buyer Key for re-listing").toBeDefined();

    const { pubKeyHash: buyerPkh } = deserializeAddress(buyer.address);
    const listing2: Listing = {
      seller: { kind: "key", hash: buyerPkh },
      sellerAddress: buyer.address,
      keyName: keyName,
      price: 8_000_000n,
    };

    const list2Built = await buyerBuilder.build(
      [
        spend.pubKey({ utxo: buyerKey! }),
        output({
          address: marketAddr,
          value: { [keyUnit]: 1n },
          datum: { type: "inline", data: listingToData(listing2) },
          label: "listing",
        }),
      ],
      { payer: buyer.wallet },
    );
    const list2Tx = await signAndSubmit(list2Built);
    await waitForTx(provider, list2Tx);
    console.log("Step 7a: buyer re-listed, tx:", list2Tx);

    // Pause the market (use short TTL for devnet)
    const SHORT_TTL = 10_000;
    const pauseNow = await chainTime(provider);
    const pauseParams: MarketParamsValue = {
      paused: true,
      feeBps: 100,
      feeAddress: admin.address,
    };
    const { built: proposePaused, applyAfter } = await settings.proposeParams(
      pauseParams,
      pauseNow,
      SHORT_TTL,
    );
    await waitForTx(provider, await signAndSubmit(proposePaused));
    await waitUntil(provider, applyAfter + 1_000);
    const applyPaused = await settings.apply(await chainTime(provider));
    await waitForTx(provider, await signAndSubmit(applyPaused));
    const pausedState = await settings.read();
    expect(pausedState.paused).toBe(true);
    console.log("Step 7b: market paused");

    // Buy while paused → fail
    const listing2Utxo = findUtxoWith(
      await provider.fetchAddressUTxOs(marketAddr),
      keyUnit,
    );
    expect(listing2Utxo, "listing2 UTxO at market").toBeDefined();

    const settingsPaused = await settings.fetch();
    const tag2 = tagDatum(
      listing2Utxo!.input.txHash,
      listing2Utxo!.input.outputIndex,
    );
    const fee2 = (listing2.price * BigInt(feeBps)) / 10_000n;

    await expectFailure(async () => {
      const built = await builder.build(
        [
          spend.plutus({
            utxo: listing2Utxo!,
            script: mScript,
            redeemer: { data: mConStr0([]) },
          }),
          referenceInput({ utxo: settingsPaused.utxo, label: "settings" }),
          output({
            address: buyer.address,
            value: { lovelace: listing2.price + fee2 },
            datum: { type: "inline" as const, data: tag2 },
          }),
          output({
            address: admin.address,
            value: { [keyUnit]: 1n },
          }),
        ],
        { payer: admin.wallet },
      );
      await signAndSubmit(built);
    }, "Step 7c: Buy while paused (T11)");

    // Cancel works while paused
    const cancelBuilt = await buyerBuilder.build(
      [
        spend.plutus({
          utxo: listing2Utxo!,
          script: mScript,
          redeemer: { data: mConStr1([]) },
        }),
        ...authorizationParts(listing2.seller, undefined),
      ],
      { payer: buyer.wallet },
    );
    const cancelTx = await signAndSubmit(cancelBuilt);
    await waitForTx(provider, cancelTx, buyer.address);
    console.log("Step 7d: cancel while paused ok, tx:", cancelTx);

    // Unpause for final steps
    const unpauseNow = await chainTime(provider);
    const unpauseParams: MarketParamsValue = {
      paused: false,
      feeBps: 100,
      feeAddress: admin.address,
    };
    const { built: proposeUnpause, applyAfter: unpauseApply } =
      await settings.proposeParams(unpauseParams, unpauseNow, SHORT_TTL);
    await waitForTx(provider, await signAndSubmit(proposeUnpause));
    await waitUntil(provider, unpauseApply + 1_000);
    const applyUnpause = await settings.apply(await chainTime(provider));
    await waitForTx(provider, await signAndSubmit(applyUnpause));
    console.log("Step 7e: market unpaused");

    // ================================================================
    // Step 8: Final claim + burn after end
    // ================================================================
    // Buyer now has the Key back after cancel. Wait until after endTime.
    console.log("Waiting for vesting to end...");
    await waitUntil(provider, endTime + 2_000);

    vestingUtxo = findUtxoWith(
      await provider.fetchAddressUTxOs(vestingAddr),
      lockUnit,
    );
    expect(vestingUtxo, "vesting UTxO for final claim").toBeDefined();

    const finalKeyUtxo = findUtxoWith(
      await provider.fetchAddressUTxOs(buyer.address),
      keyUnit,
    );
    expect(finalKeyUtxo, "buyer Key for final claim").toBeDefined();

    const finalTime = await chainTime(provider);
    const finalClaimParts = [
      ...claimParts({
        vestingUtxo: vestingUtxo!,
        datum,
        validFrom: finalTime,
        authorizer: { scriptCbor: tMint.code },
        minUtxoLovelace: 2_500_000n,
      }),
      spend.pubKey({ utxo: finalKeyUtxo! }),
      mint.plutus({
        script: tMint,
        redeemer: { data: mConStr1([]) },
        assets: { [lockName]: -1n, [keyName]: -1n },
      }),
    ];

    const finalBuilt = await buyerBuilder.build(finalClaimParts, {
      payer: buyer.wallet,
    });
    const finalTx = await signAndSubmit(finalBuilt);
    await waitForTx(provider, finalTx, buyer.address);
    console.log("Step 8: final claim + burn, tx:", finalTx);

    // Verify: no more vesting UTxOs with this Lock
    const postFinal = await provider.fetchAddressUTxOs(vestingAddr);
    expect(findUtxoWith(postFinal, lockUnit)).toBeUndefined();
    console.log("  vesting position fully consumed");

    // Buyer should have the remaining DEMO tokens
    const buyerPostFinal = await provider.fetchAddressUTxOs(buyer.address);
    const buyerDemoTotal = buyerPostFinal.reduce((acc, u) => {
      const a = u.output.amount.find((x) => x.unit === demoUnit);
      return acc + (a ? BigInt(a.quantity) : 0n);
    }, 0n);
    expect(buyerDemoTotal).toBeGreaterThan(0n);
    console.log(`  buyer received ${buyerDemoTotal} remaining DEMO tokens`);

    // ================================================================
    // Step 9: Recovery — cancel before & after recoveryTime
    // ================================================================
    console.log("\n--- Step 9: Recovery (cancel) test ---");

    const recUtxos = await provider.fetchAddressUTxOs(admin.address);
    const recSeed = recUtxos[0];
    const recPid = positionId(recSeed.input.txHash, recSeed.input.outputIndex);
    const recLockName = "00" + recPid;
    const recKeyName = "01" + recPid;
    const recLockUnit = tranchePID + recLockName;
    const recKeyUnit = tranchePID + recKeyName;

    const recNow = await chainTime(provider);
    const recStart = recNow;
    const recEnd = recNow + 30_000;
    const recRecovery = recEnd + MIN_RECOVERY_GAP_MS;

    const recVesting = sortVestingBundle([
      { policyId: demoPolicyId, assetName: demoAssetName, total: 500n },
      { policyId: tranchePID, assetName: recLockName, total: 1n },
    ]);

    const recDatum: VestingDatum = {
      beneficiary,
      locker,
      vesting: recVesting,
      startTime: recStart,
      endTime: recEnd,
      recoveryTime: recRecovery,
    };

    const recSeedRef = mConStr0([
      recSeed.input.txHash,
      recSeed.input.outputIndex,
    ]);

    const recCreateBuilt = await builder.build(
      [
        spend.pubKey({ utxo: recSeed, label: "seed" }),
        mint.plutus({
          script: tMint,
          redeemer: { data: mConStr0([recSeedRef]) },
          assets: { [recLockName]: 1n, [recKeyName]: 1n },
        }),
        ...lockParts({
          datum: recDatum,
          networkId: 0,
          minUtxoLovelace: 2_500_000n,
        }),
        output({
          address: admin.address,
          value: { [recKeyUnit]: 1n },
          label: "key",
        }),
      ],
      { payer: admin.wallet },
    );
    const recCreateTx = await signAndSubmit(recCreateBuilt);
    await waitForTx(provider, recCreateTx, admin.address);
    console.log("Step 9a: recovery position created, pid =", recPid);

    // Wait until after endTime but before recoveryTime
    await waitUntil(provider, recEnd + 2_000);

    let recVestingUtxo = findUtxoWith(
      await provider.fetchAddressUTxOs(vestingAddr),
      recLockUnit,
    );
    expect(recVestingUtxo, "recovery vesting UTxO").toBeDefined();

    // Cancel BEFORE recoveryTime → library rejects
    const preCancelTime = await chainTime(provider);
    expect(preCancelTime).toBeLessThan(recRecovery);
    await expectFailure(async () => {
      const parts = cancelParts({
        vestingUtxo: recVestingUtxo!,
        datum: recDatum,
        validFrom: preCancelTime,
      });
      const built = await builder.build(parts, { payer: admin.wallet });
      await signAndSubmit(built);
    }, "Step 9b: cancel before recoveryTime");

    // Wait until after recoveryTime
    console.log("Waiting for recoveryTime...");
    await waitUntil(provider, recRecovery + 2_000);

    recVestingUtxo = findUtxoWith(
      await provider.fetchAddressUTxOs(vestingAddr),
      recLockUnit,
    );
    expect(recVestingUtxo, "recovery vesting UTxO still present").toBeDefined();

    // Cancel AFTER recoveryTime → succeeds
    const cancelRecTime = await chainTime(provider);
    expect(cancelRecTime).toBeGreaterThanOrEqual(recRecovery);

    const recCancelBuilt = await builder.build(
      cancelParts({
        vestingUtxo: recVestingUtxo!,
        datum: recDatum,
        validFrom: cancelRecTime,
      }),
      { payer: admin.wallet },
    );
    const recCancelTx = await signAndSubmit(recCancelBuilt);
    await waitForTx(provider, recCancelTx, admin.address);
    console.log("Step 9c: cancel after recoveryTime tx:", recCancelTx);

    // Assert locker received remaining tokens + Lock token
    const postCancel = await provider.fetchAddressUTxOs(admin.address);
    const postCancelLock = findUtxoWith(postCancel, recLockUnit);
    expect(postCancelLock, "locker received Lock token back").toBeDefined();
    console.log("  locker received Lock token back");

    const postCancelDemo = postCancel.reduce((acc, u) => {
      const a = u.output.amount.find((x) => x.unit === demoUnit);
      return acc + (a ? BigInt(a.quantity) : 0n);
    }, 0n);
    expect(postCancelDemo).toBeGreaterThan(0n);
    console.log(`  locker DEMO after cancel: ${postCancelDemo}`);

    // Vesting UTxO should be consumed
    const postCancelVesting = findUtxoWith(
      await provider.fetchAddressUTxOs(vestingAddr),
      recLockUnit,
    );
    expect(postCancelVesting).toBeUndefined();
    console.log("  recovery position fully consumed via cancel");

    console.log("\n--- Devnet e2e report ---");
    console.log("Step 1: deploy (settings + register + demo token)");
    console.log("Step 2: create:", createTx);
    console.log("Step 3: partial claim:", claimTx);
    console.log("Step 4: claim without Key rejected");
    console.log("Step 5: list:", listTx, " + claim while listed rejected");
    console.log("Step 6: buy:", buyTx);
    console.log("Step 7: pause→buy rejected, cancel:", cancelTx);
    console.log("Step 8: final claim + burn:", finalTx);
    console.log("Step 9: recovery — cancel before rejected, cancel after:", recCancelTx);
  }, 600_000);
});
