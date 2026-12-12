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
  resolveNativeScriptHash,
  resolveScriptHash,
  spend,
  TxBuilder,
  YaciProvider,
  type BuiltTx,
  type NetworkInput,
  type PlutusScript,
} from "@meshsdk/core";
import { fromBuilderToPlutusData, blake2b } from "@meshsdk/core-cst";
import {
  claimParts,
  lockParts,
  registerWithdrawalScript,
  sortVestingBundle,
  vestingScriptAddress,
  type VestingDatum,
  type Credential,
} from "@contracts-library/meshjs";
import { describe, expect, it } from "vitest";

import { resolveNetwork, waitForTx } from "./node.js";
import { chainTime, launchSettings, ProtocolSettings } from "./settings.js";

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
  describe("Tranche spike gate on a Yaci devnet", () => {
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

(canRun ? describe : describe.skip)("Tranche spike gate on a Yaci devnet", () => {
  it("register, create position, and claim", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);

    const brewed = MeshWallet.brew();
    const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
    const wallet = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words },
    });
    await wallet.init();
    const address = await wallet.getChangeAddress();

    await provider.addressTopup(address, "10");
    await provider.addressTopup(address, "10000");
    await provider.addressTopup(address, "10000");
    await poll(
      () => provider.fetchAddressUTxOs(address),
      (utxos) => utxos.length >= 3,
    );

    const network: NetworkInput = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: words,
      },
      provider,
    );

    const settingsInput = { provider, wallet, network };
    const launch = await launchSettings({ ...settingsInput, applyDelay: 0 });
    await waitForTx(provider, await signAndSubmit(launch.built));
    const settings = new ProtocolSettings({ ...settingsInput, deployment: launch.deployment });
    expect(await settings.read()).toEqual({ paused: false, pending: null });
    console.log("Settings launched");

    // --- S3: register tranche stake credential ---
    const tMint = trancheScript(MIN_RECOVERY_GAP_MS);
    const tPublish = tranchePublishScript(MIN_RECOVERY_GAP_MS);
    const tranchePolicyId = resolveScriptHash(tMint.code, LV);

    const builder = new TxBuilder({ network, provider });

    const regBuilt = await builder.build(
      [registerWithdrawalScript(tPublish)],
      { payer: wallet },
    );
    const regTx = await signAndSubmit(regBuilt);
    await waitForTx(provider, regTx);
    console.log("S3 registration tx:", regTx);

    // --- Mint demo token ---
    const { pubKeyHash } = deserializeAddress(address);
    const nativeScript = { type: "sig" as const, keyHash: pubKeyHash };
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
          address,
          value: { lovelace: 2_000_000n, [demoUnit]: 1_000_000n },
        }),
      ],
      { payer: wallet },
    );
    const mintDemoTx = await signAndSubmit(mintDemoBuilt);
    await waitForTx(provider, mintDemoTx, address);
    console.log("Demo token minted:", mintDemoTx);

    // --- S1: Create position (lockParts + tranche mint in one tx) ---
    const utxos = await provider.fetchAddressUTxOs(address);
    const seedUtxo = utxos[0];

    const pid = positionId(seedUtxo.input.txHash, seedUtxo.input.outputIndex);
    const lockTokenName = "00" + pid;
    const keyTokenName = "01" + pid;

    const now = await chainTime(provider);
    const startTime = now;
    const endTime = now + 90_000;
    const recoveryTime = endTime + MIN_RECOVERY_GAP_MS;

    const beneficiary: Credential = { kind: "script", hash: tranchePolicyId };
    const locker: Credential = { kind: "key", hash: pubKeyHash };

    const vesting: VestingDatum["vesting"] = sortVestingBundle([
      { policyId: demoPolicyId, assetName: demoAssetName, total: 1000n },
      { policyId: tranchePolicyId, assetName: lockTokenName, total: 1n },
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

    const seedRef = mConStr0([
      seedUtxo.input.txHash,
      seedUtxo.input.outputIndex,
    ]);

    const createParts = [
      spend.pubKey({ utxo: seedUtxo, label: "seed" }),
      mint.plutus({
        script: tMint,
        redeemer: { data: mConStr0([seedRef]) },
        assets: { [lockTokenName]: 1n, [keyTokenName]: 1n },
      }),
      ...lockParts({
        datum,
        networkId: 0,
        minUtxoLovelace: 2_500_000n,
      }),
      output({
        address,
        value: { [tranchePolicyId + keyTokenName]: 1n },
        label: "key",
      }),
    ];

    const createBuilt = await builder.build(createParts, { payer: wallet });
    const createTx = await signAndSubmit(createBuilt);
    await waitForTx(provider, createTx, address);
    console.log("S1 create tx:", createTx);

    // --- S4: Claim (claimParts + spend Key) ---
    await wait(10_000);

    const vestingUtxos = await provider.fetchAddressUTxOs(vestingAddr);
    const vestingUtxo = vestingUtxos.find((u) =>
      u.output.amount.some(
        (a) => a.unit === tranchePolicyId + lockTokenName && BigInt(a.quantity) > 0n,
      ),
    );
    expect(vestingUtxo, "vesting UTxO with Lock token").toBeDefined();

    const walletUtxos = await provider.fetchAddressUTxOs(address);
    const keyUtxo = walletUtxos.find((u) =>
      u.output.amount.some(
        (a) => a.unit === tranchePolicyId + keyTokenName && BigInt(a.quantity) > 0n,
      ),
    );
    expect(keyUtxo, "wallet UTxO with Key token").toBeDefined();

    const claimValidFrom = await chainTime(provider);

    const claimTxParts = [
      ...claimParts({
        vestingUtxo: vestingUtxo!,
        datum,
        validFrom: claimValidFrom,
        authorizer: { scriptCbor: tMint.code },
        minUtxoLovelace: 2_500_000n,
      }),
      spend.pubKey({ utxo: keyUtxo! }),
    ];

    const claimBuilt = await builder.build(claimTxParts, { payer: wallet });
    await claimBuilt.sign();

    // Log execution units from the signed tx
    try {
      const txJson = claimBuilt.toJSON();
      console.log("Claim tx execution units:", JSON.stringify(txJson));
    } catch (e: any) {
      console.log("Could not extract tx JSON:", e.message);
    }

    await claimBuilt.submit();
    const claimTxHash = claimBuilt.txHash;
    await waitForTx(provider, claimTxHash, address);
    console.log("S4 claim tx:", claimTxHash);
    expect(claimTxHash).toMatch(/^[0-9a-f]{64}$/);

    // --- Post-claim assertions ---
    const elapsed = BigInt(claimValidFrom - startTime);
    const totalDuration = BigInt(endTime - startTime);
    const vestedDemo = (1000n * elapsed) / totalDuration;
    console.log(`Vesting: elapsed=${elapsed}ms, total=${totalDuration}ms, vestedDemo=${vestedDemo}`);

    // 1. Holder received the vested demo tokens
    const postWalletUtxos = await provider.fetchAddressUTxOs(address);
    const walletDemoTotal = postWalletUtxos.reduce((acc, u) => {
      const a = u.output.amount.find((x) => x.unit === demoUnit);
      return acc + (a ? BigInt(a.quantity) : 0n);
    }, 0n);
    const expectedWalletDemo = 1_000_000n - 1000n + vestedDemo;
    expect(walletDemoTotal).toBe(expectedWalletDemo);
    console.log(`Holder DEMO after claim: ${walletDemoTotal} (expected ${expectedWalletDemo})`);

    // 2. Continuation UTxO still holds the Lock token
    const postVestingUtxos = await provider.fetchAddressUTxOs(vestingAddr);
    const continuation = postVestingUtxos.find((u) =>
      u.output.amount.some(
        (a) => a.unit === tranchePolicyId + lockTokenName && BigInt(a.quantity) > 0n,
      ),
    );
    expect(continuation, "continuation UTxO must hold the Lock token").toBeDefined();

    // 3. Continuation holds the correct DEMO remainder
    const contDemo = continuation!.output.amount.find((a) => a.unit === demoUnit);
    const remainingDemo = contDemo ? BigInt(contDemo.quantity) : 0n;
    expect(remainingDemo).toBe(1000n - vestedDemo);
    console.log(`Continuation DEMO remainder: ${remainingDemo} (expected ${1000n - vestedDemo})`);

    console.log("\n--- Spike gate report ---");
    console.log("S1 (lock + mint in one tx):", createTx);
    console.log("S3 (registration / publish handler):", regTx);
    console.log("S4 (claim tx):", claimTxHash);
  }, 600_000);
});
