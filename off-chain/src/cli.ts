import { deserializeAddress, TxBuilder, type BuiltTx } from "@meshsdk/core";
import { vestingScriptAddress } from "@contracts-library/meshjs";

import {
  hasBundledBlueprint,
  tranchePolicyId,
  trancheRewardAddress,
  marketAddress,
  type MarketScriptParams,
} from "./tranche/scripts.js";
import { positionId, lockName, keyName } from "./tranche/ids.js";
import { createParts } from "./tranche/create.js";
import { claimTrancheParts } from "./tranche/claim.js";
import { listParts, buyParts, cancelListingParts } from "./tranche/market.js";
import { listings } from "./tranche/query.js";
import { decodeVestingDatum } from "./tranche/data.js";
import { registerTrancheParts } from "./tranche/deploy.js";
import { mintDemoTokenParts, demoTokenUnit } from "./demo-token.js";
import {
  createWalletFromEnv,
  type Deployment,
  loadDeployment,
  loadSettingsDeployment,
  loadEnv,
  resolveNetwork,
  saveDeployment,
  saveSettingsDeployment,
  topupOnDevnet,
  type TrancheEnv,
  waitForTx,
  waitUntil,
} from "./node.js";
import {
  chainTime,
  findSettingsUtxo,
  launchSettings,
  type MarketParamsValue,
  ProtocolSettings,
  settingsRefFor,
} from "./settings.js";

function requireEnv(): TrancheEnv {
  if (!hasBundledBlueprint()) {
    throw new Error(
      "No blueprint bundled. Build on-chain first: " +
        "just -f ../on-chain/Justfile build",
    );
  }
  const env = loadEnv();
  if (!env.ok) {
    throw new Error(
      `Missing required configuration: ${env.missing.join(", ")}. See .env.example.`,
    );
  }
  return env.env;
}

async function signAndSubmit(built: BuiltTx): Promise<string> {
  await built.sign();
  await built.submit();
  return built.txHash;
}

// --- settings-init ---

async function settingsInit(applyDelay: number): Promise<void> {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);
  const address = await wallet.getChangeAddress();
  if (await topupOnDevnet(provider, address, "10000")) {
    console.log(`Funded ${address.slice(0, 20)}… from the devnet faucet.`);
  }

  const network = await resolveNetwork(env, provider);
  const { built, deployment } = await launchSettings({
    provider,
    wallet,
    network,
    applyDelay,
  });
  const txHash = await signAndSubmit(built);
  await waitForTx(provider, txHash, address);
  saveSettingsDeployment(deployment);

  console.log("Settings launched.");
  console.log(`  tx: ${txHash}`);
  console.log(`  saved to settings.json`);
}

// --- pause / unpause / set-fee ---

async function connectSettings() {
  const env = requireEnv();
  const settingsDep = loadSettingsDeployment();
  if (!settingsDep) {
    throw new Error("No settings.json. Run: just settings-init");
  }
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  const settings = new ProtocolSettings({
    provider,
    wallet,
    network,
    deployment: settingsDep,
  });
  return { settings, provider, wallet, env, network, settingsDep };
}

async function proposeAndApply(params: MarketParamsValue): Promise<void> {
  const { settings, provider, wallet } = await connectSettings();
  const address = await wallet.getChangeAddress();

  const { built: proposalBuilt, applyAfter } =
    await settings.proposeParams(params);
  const proposeTx = await signAndSubmit(proposalBuilt);
  await waitForTx(provider, proposeTx, address);
  console.log(`Proposed. tx: ${proposeTx}`);

  console.log(
    `Waiting until ${new Date(applyAfter).toISOString()} to apply…`,
  );
  await waitUntil(provider, applyAfter);

  const applyBuilt = await settings.apply();
  const applyTx = await signAndSubmit(applyBuilt);
  await waitForTx(provider, applyTx, address);
  console.log(`Applied. tx: ${applyTx}`);
}

async function setPaused(paused: boolean): Promise<void> {
  const { settings } = await connectSettings();
  const state = await settings.read();
  const address = (
    await connectSettings()
  ).wallet
    .getChangeAddress()
    .then((a: string) => a);
  await proposeAndApply({
    paused,
    feeBps: state.feeBps,
    feeAddress: await address,
  });
  console.log(`pause = ${paused}`);
}

async function setFee(feeBps: number): Promise<void> {
  const { settings, wallet } = await connectSettings();
  const state = await settings.read();
  const address = await wallet.getChangeAddress();
  await proposeAndApply({
    paused: state.paused,
    feeBps,
    feeAddress: address,
  });
  console.log(`fee_bps = ${feeBps}`);
}

// --- deploy ---

async function deploy(gapMs: number, maxFeeBps: number): Promise<void> {
  const { settings, provider, wallet, env, network, settingsDep } =
    await connectSettings();
  const address = await wallet.getChangeAddress();
  const builder = new TxBuilder({ network, provider });

  const policy = tranchePolicyId(gapMs);
  const rewardAddr = trancheRewardAddress(gapMs, env.networkId);
  const ref = settingsRefFor(settingsDep, env.networkId);

  const marketParams: MarketScriptParams = {
    tranchePolicy: policy,
    settingsPolicy: ref.policyId,
    settingsName: ref.tokenName,
    maxFeeBps,
  };
  const mAddr = marketAddress(marketParams, env.networkId);

  const regParts = registerTrancheParts(gapMs);
  const regBuilt = await builder.build(regParts, { payer: wallet });
  const regTx = await signAndSubmit(regBuilt);
  await waitForTx(provider, regTx, address);
  console.log(`Registered tranche stake credential. tx: ${regTx}`);

  const deployment: Deployment = {
    network: env.network,
    tranche: { gapMs, policyId: policy, rewardAddress: rewardAddr },
    market: { params: marketParams, address: mAddr },
    settings: {
      ...settingsDep,
      policyId: ref.policyId,
      address: ref.address,
    },
  };
  saveDeployment(deployment);
  console.log(`Saved deployment to deployments/${env.network}.json`);
}

// --- mint-demo-token ---

async function mintDemoToken(amount: string): Promise<void> {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  const address = await wallet.getChangeAddress();
  if (await topupOnDevnet(provider, address, "10000")) {
    console.log(`Funded ${address.slice(0, 20)}… from the devnet faucet.`);
  }

  const builder = new TxBuilder({ network, provider });
  const parts = mintDemoTokenParts(address, BigInt(amount));
  const built = await builder.build(parts, { payer: wallet });
  const txHash = await signAndSubmit(built);
  await waitForTx(provider, txHash, address);

  const { unit } = demoTokenUnit(address);
  console.log(`Demo token minted. tx: ${txHash}`);
  console.log(`  unit: ${unit}`);
}

// --- create ---

async function create(
  policyId: string,
  assetName: string,
  amount: string,
  durationSec: string,
  gapMs: number,
): Promise<void> {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  const address = await wallet.getChangeAddress();
  const { pubKeyHash } = deserializeAddress(address);

  const utxos = await provider.fetchAddressUTxOs(address);
  const seedUtxo = utxos[0];
  if (!seedUtxo) throw new Error("No UTxOs in wallet");

  const now = await chainTime(provider);
  const duration = Number(durationSec) * 1000;

  const parts = createParts({
    seedUtxo,
    issuer: { kind: "key", hash: pubKeyHash },
    recipient: address,
    asset: { policyId, assetName },
    amount: BigInt(amount),
    startTime: now,
    endTime: now + duration,
    recoveryTime: now + duration + gapMs,
    networkId: env.networkId,
    gapMs,
  });

  const builder = new TxBuilder({ network, provider });
  const built = await builder.build(parts, { payer: wallet });
  const txHash = await signAndSubmit(built);
  await waitForTx(provider, txHash, address);

  const pid = positionId(seedUtxo.input.txHash, seedUtxo.input.outputIndex);
  console.log(`Position created. tx: ${txHash}`);
  console.log(`  position id: ${pid}`);
  console.log(`  key: ${keyName(pid)}`);
}

// --- claim / claim-final ---

async function claim(posId: string, gapMs: number, burn: boolean): Promise<void> {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  const address = await wallet.getChangeAddress();

  const policy = tranchePolicyId(gapMs);
  const lockUnit = policy + lockName(posId);
  const keyUnit = policy + keyName(posId);
  const vestingAddr = vestingScriptAddress(env.networkId);

  const vestingUtxos = await provider.fetchAddressUTxOs(vestingAddr, lockUnit);
  const vestingUtxo = vestingUtxos.find(
    (u) =>
      u.output.plutusData !== undefined &&
      u.output.amount.some(
        (a) => a.unit === lockUnit && BigInt(a.quantity) > 0n,
      ),
  );
  if (!vestingUtxo) throw new Error("Vesting UTxO with Lock token not found");

  const walletUtxos = await provider.fetchAddressUTxOs(address);
  const keyUtxo = walletUtxos.find((u) =>
    u.output.amount.some(
      (a) => a.unit === keyUnit && BigInt(a.quantity) > 0n,
    ),
  );
  if (!keyUtxo) throw new Error("Key token not found in wallet");

  const datum = decodeVestingDatum(vestingUtxo.output.plutusData!);
  const now = await chainTime(provider);

  const builder = new TxBuilder({ network, provider });
  const parts = claimTrancheParts({
    vestingUtxo,
    datum,
    keyUtxo,
    validFrom: now,
    burn,
    gapMs,
    positionId: posId,
  });
  const built = await builder.build(parts, { payer: wallet });
  const txHash = await signAndSubmit(built);
  await waitForTx(provider, txHash, address);
  console.log(`${burn ? "Final claim + burn" : "Claim"}. tx: ${txHash}`);
}

// --- list ---

async function listPosition(
  posId: string,
  price: string,
  gapMs: number,
  maxFeeBps: number,
): Promise<void> {
  const { settings, provider, wallet, env, network, settingsDep } =
    await connectSettings();
  const address = await wallet.getChangeAddress();
  const { pubKeyHash } = deserializeAddress(address);

  const policy = tranchePolicyId(gapMs);
  const kName = keyName(posId);
  const keyUnit = policy + kName;

  const walletUtxos = await provider.fetchAddressUTxOs(address);
  const keyUtxo = walletUtxos.find((u) =>
    u.output.amount.some(
      (a) => a.unit === keyUnit && BigInt(a.quantity) > 0n,
    ),
  );
  if (!keyUtxo) throw new Error("Key token not found in wallet");

  const ref = settingsRefFor(settingsDep, env.networkId);
  const marketParams: MarketScriptParams = {
    tranchePolicy: policy,
    settingsPolicy: ref.policyId,
    settingsName: ref.tokenName,
    maxFeeBps,
  };

  const builder = new TxBuilder({ network, provider });
  const parts = listParts({
    keyUtxo,
    seller: { kind: "key", hash: pubKeyHash },
    sellerAddress: address,
    keyNameHex: kName,
    price: BigInt(price),
    marketParams,
    networkId: env.networkId,
  });
  const built = await builder.build(parts, { payer: wallet });
  const txHash = await signAndSubmit(built);
  await waitForTx(provider, txHash);
  console.log(`Listed. tx: ${txHash}`);
}

// --- listings ---

async function showListings(gapMs: number, maxFeeBps: number): Promise<void> {
  const { provider, env, settingsDep } = await connectSettings();
  const ref = settingsRefFor(settingsDep, env.networkId);
  const policy = tranchePolicyId(gapMs);

  const marketParams: MarketScriptParams = {
    tranchePolicy: policy,
    settingsPolicy: ref.policyId,
    settingsName: ref.tokenName,
    maxFeeBps,
  };

  const items = await listings(provider, marketParams, env.networkId);
  if (items.length === 0) {
    console.log("No listings.");
    return;
  }
  for (const item of items) {
    console.log(
      `  position ${item.positionId} — ${item.price} lovelace — utxo ${item.utxo.input.txHash}#${item.utxo.input.outputIndex}`,
    );
  }
}

// --- status ---

async function printStatus(): Promise<void> {
  if (!hasBundledBlueprint()) {
    console.log("No blueprint bundled.");
    console.log("Build on-chain first: just -f ../on-chain/Justfile build");
    return;
  }

  const env = loadEnv();
  if (!env.ok) {
    console.log("Set the following (see .env.example):");
    for (const key of env.missing) console.log(`  - ${key}`);
    return;
  }

  const settingsDep = loadSettingsDeployment();
  if (!settingsDep) {
    console.log("Environment ready. No settings yet; run: just settings-init");
    return;
  }

  const { wallet, provider } = await createWalletFromEnv(env.env);
  const network = await resolveNetwork(env.env, provider);
  const settings = new ProtocolSettings({
    provider,
    wallet,
    network,
    deployment: settingsDep,
  });
  try {
    const state = await settings.read();
    console.log(`Settings: paused=${state.paused}, fee_bps=${state.feeBps}`);
    if (state.pending) {
      const at = new Date(state.pending.applyAfter).toISOString();
      console.log(
        `  pending: paused=${state.pending.paused}, fee_bps=${state.pending.feeBps} (after ${at})`,
      );
    }
  } catch (err) {
    console.log(err instanceof Error ? err.message : String(err));
  }
}

// --- main ---

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);

  switch (command) {
    case undefined:
    case "status":
      await printStatus();
      break;
    case "settings-init": {
      const delay = Number(args[0] ?? "0");
      if (!Number.isSafeInteger(delay) || delay < 0) {
        throw new Error("usage: settings-init [applyDelayMs]");
      }
      await settingsInit(delay);
      break;
    }
    case "pause":
      await setPaused(true);
      break;
    case "unpause":
      await setPaused(false);
      break;
    case "set-fee": {
      const bps = Number(args[0]);
      if (!Number.isSafeInteger(bps) || bps < 0) {
        throw new Error("usage: set-fee <bps>");
      }
      await setFee(bps);
      break;
    }
    case "deploy": {
      const gapMs = Number(args[0] ?? "30000");
      const maxFeeBps = Number(args[1] ?? "500");
      await deploy(gapMs, maxFeeBps);
      break;
    }
    case "mint-demo-token": {
      const amount = args[0] ?? "1000000";
      await mintDemoToken(amount);
      break;
    }
    case "create": {
      if (args.length < 4) {
        throw new Error(
          "usage: create <policyId> <assetName> <amount> <durationSec> [gapMs]",
        );
      }
      const gapMs = Number(args[4] ?? "30000");
      await create(args[0]!, args[1]!, args[2]!, args[3]!, gapMs);
      break;
    }
    case "positions":
      console.log("Use the frontend or integration test to view positions.");
      break;
    case "claim":
    case "claim-final": {
      if (args.length < 1) {
        throw new Error("usage: claim <positionId> [gapMs]");
      }
      const gapMs = Number(args[1] ?? "30000");
      await claim(args[0]!, gapMs, command === "claim-final");
      break;
    }
    case "list": {
      if (args.length < 2) {
        throw new Error("usage: list <positionId> <price> [gapMs] [maxFeeBps]");
      }
      const gapMs = Number(args[2] ?? "30000");
      const maxFeeBps = Number(args[3] ?? "500");
      await listPosition(args[0]!, args[1]!, gapMs, maxFeeBps);
      break;
    }
    case "listings": {
      const gapMs = Number(args[0] ?? "30000");
      const maxFeeBps = Number(args[1] ?? "500");
      await showListings(gapMs, maxFeeBps);
      break;
    }
    default:
      throw new Error(
        `Unknown command "${command}". ` +
          "Commands: status | settings-init | pause | unpause | set-fee | " +
          "deploy | mint-demo-token | create | positions | claim | claim-final | " +
          "list | listings",
      );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
