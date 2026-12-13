import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  BlockfrostProvider,
  customNetwork,
  MeshWallet,
  type NetworkInput,
  YaciProvider,
} from "@meshsdk/core";
import { KoiosProvider } from "@meshsdk/provider";

import {
  chainTime,
  type ChainProvider,
  ProtocolSettings,
  type SettingsDeployment,
} from "./settings.js";

const NETWORK_IDS = { preview: 0, preprod: 0, mainnet: 1 } as const;
export type Network = keyof typeof NETWORK_IDS;

const demeterUrl = (network: Network, apiKey: string) =>
  `https://${apiKey}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`;

export type { ChainProvider };

export type ProviderConfig =
  | { kind: "yaci"; url: string; adminUrl?: string }
  | { kind: "blockfrost"; url: string }
  | { kind: "koios"; network: string; token: string };

export type TrancheEnv = {
  network: Network;
  networkId: 0 | 1;
  provider: ProviderConfig;
  mnemonic: string[];
};

export type EnvResult =
  | { ok: true; env: TrancheEnv }
  | { ok: false; missing: string[] };

export function loadEnv(envFiles = [".env.local", ".env", "../.env"]): EnvResult {
  for (const path of envFiles) {
    if (existsSync(path)) loadDotenv({ path, override: false });
  }

  const network = (process.env.CARDANO_NETWORK ?? "preview") as Network;
  const mnemonicRaw = process.env.MNEMONIC ?? "";
  const indexerUrl = (process.env.INDEXER_URL ?? "").trim();

  const missing: string[] = [];
  if (!(network in NETWORK_IDS))
    missing.push("CARDANO_NETWORK (one of preview|preprod|mainnet)");

  const providerHint = (process.env.PROVIDER ?? "").trim().toLowerCase();
  let provider: ProviderConfig;
  if (indexerUrl) {
    const adminUrl = (process.env.YACI_ADMIN_URL ?? "").trim();
    provider = {
      kind: "yaci",
      url: indexerUrl,
      adminUrl: adminUrl || undefined,
    };
  } else if (providerHint === "koios") {
    const koiosKey = (process.env.KOIOS_API_KEY ?? "").trim();
    provider = {
      kind: "koios",
      network: network in NETWORK_IDS ? network : "preprod",
      token: koiosKey,
    };
  } else {
    const bfProjectId = (process.env.BLOCKFROST_PROJECT_ID ?? "").trim();
    const apiKey = (process.env.DEMETER_API_KEY ?? "").trim();
    if (bfProjectId) {
      provider = { kind: "blockfrost", url: bfProjectId };
    } else if (apiKey) {
      provider = {
        kind: "blockfrost",
        url: demeterUrl(
          network in NETWORK_IDS ? network : "preview",
          apiKey,
        ),
      };
    } else {
      missing.push(
        "PROVIDER=koios, BLOCKFROST_PROJECT_ID, or DEMETER_API_KEY (or INDEXER_URL for devnet)",
      );
      provider = { kind: "blockfrost", url: "" };
    }
  }

  if (!mnemonicRaw.trim()) missing.push("MNEMONIC");
  if (missing.length > 0) return { ok: false, missing };

  return {
    ok: true,
    env: {
      network,
      networkId: NETWORK_IDS[network],
      provider,
      mnemonic: mnemonicRaw.trim().split(/\s+/),
    },
  };
}

export function createProvider(config: ProviderConfig): ChainProvider {
  if (config.kind === "yaci") {
    return config.adminUrl
      ? new YaciProvider(config.url, config.adminUrl)
      : new YaciProvider(config.url);
  }
  if (config.kind === "koios") {
    const net = config.network as "preprod" | "preview" | "api";
    const token = config.token || "";
    const base = token
      ? new KoiosProvider(net, token)
      : new (KoiosProvider as any)(net);
    const baseUrl = `https://${net}.koios.rest/api/v1`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    (base as any).get = async (endpoint: string) => {
      if (endpoint === "blocks/latest") {
        const resp = await fetch(`${baseUrl}/tip`, { headers });
        if (!resp.ok) throw new Error(`Koios tip failed: ${resp.status}`);
        const [tip] = (await resp.json()) as any[];
        return { time: tip.block_time, height: tip.block_height, slot: tip.abs_slot };
      }
      if (endpoint === "genesis") {
        const resp = await fetch(`${baseUrl}/genesis`, { headers });
        if (!resp.ok) throw new Error(`Koios genesis failed: ${resp.status}`);
        const [gen] = (await resp.json()) as any[];
        return {
          slot_length: gen?.slotlength ?? 1,
          epoch_length: gen?.epochlength ?? 432000,
          network_magic: gen?.networkmagic,
        };
      }
      throw new Error(`Koios: unsupported get("${endpoint}")`);
    };

    base.submitTx = async (tx: string): Promise<string> => {
      const cbor = Buffer.from(tx, "hex");
      const submitHeaders: Record<string, string> = {
        "Content-Type": "application/cbor",
      };
      if (token) submitHeaders.Authorization = `Bearer ${token}`;
      const resp = await fetch(`${baseUrl}/submittx`, {
        method: "POST",
        headers: submitHeaders,
        body: cbor,
      });
      if (!resp.ok) {
        const text = await resp.text();
        throw new Error(`Koios submitTx failed (${resp.status}): ${text}`);
      }
      const txHash = await resp.text();
      return txHash.replace(/^"|"$/g, "");
    };

    const origFetch = base.fetchAddressUTxOs.bind(base);
    base.fetchAddressUTxOs = async (address: string, asset?: string) => {
      const result = await origFetch(address, asset);
      if (result.length > 0) return result;
      const body: Record<string, unknown> = { _addresses: [address] };
      if (asset) body._asset = asset;
      const resp = await fetch(`${baseUrl}/address_utxos`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
      if (!resp.ok) return [];
      const rows = (await resp.json()) as any[];
      return rows.map((r) => ({
        input: { txHash: r.tx_hash, outputIndex: r.tx_index },
        output: {
          address: r.address,
          amount: [
            { unit: "lovelace", quantity: r.value },
            ...(r.asset_list ?? []).map((a: any) => ({
              unit: a.policy_id + a.asset_name,
              quantity: String(a.quantity),
            })),
          ],
          dataHash: r.datum_hash ?? undefined,
          plutusData: r.inline_datum?.bytes ??
            (r.inline_datum?.value
              ? JSON.stringify(r.inline_datum.value)
              : undefined),
          scriptRef: r.reference_script ? r.reference_script.hash : undefined,
        },
      }));
    };
    return base;
  }
  return new BlockfrostProvider(config.url);
}

export async function resolveNetwork(
  env: TrancheEnv,
  provider: ChainProvider,
): Promise<NetworkInput> {
  if (env.provider.kind !== "yaci") return env.network;

  let slotLengthMs = 1000;
  let epochLength = 432000;
  let magic: number | undefined;
  try {
    const genesis = await provider.get("genesis");
    if (Number(genesis?.slot_length) > 0)
      slotLengthMs = Number(genesis.slot_length) * 1000;
    if (Number(genesis?.epoch_length) > 0)
      epochLength = Number(genesis.epoch_length);
    if (Number.isSafeInteger(genesis?.network_magic))
      magic = genesis.network_magic;
  } catch {
    // No genesis endpoint: keep devnet default of 1 s slots.
  }
  const block = await provider.get("blocks/latest");
  const slot = Number(block?.slot);
  const time = Number(block?.time);
  if (!Number.isFinite(slot) || !Number.isFinite(time)) {
    throw new Error(
      "The devnet returned no latest block to derive its slot timing",
    );
  }
  return customNetwork({
    name: "devnet",
    magic,
    systemStart: time * 1000 - slot * slotLengthMs,
    slotLengthMs,
    epochLength,
  });
}

export type Deployment = {
  network: string;
  tranche: {
    gapMs: number;
    policyId: string;
    rewardAddress: string;
  };
  market: {
    params: {
      tranchePolicy: string;
      settingsPolicy: string;
      settingsName: string;
      maxFeeBps: number;
    };
    address: string;
  };
  settings: SettingsDeployment & {
    policyId: string;
    address: string;
  };
};

export const DEPLOYMENT_FILE = "deployments";

export function loadDeployment(
  network: string,
  dir = DEPLOYMENT_FILE,
): Deployment | null {
  const path = `${dir}/${network}.json`;
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf-8")) as Deployment;
}

export function saveDeployment(
  deployment: Deployment,
  dir = DEPLOYMENT_FILE,
): void {
  const path = `${dir}/${deployment.network}.json`;
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(path, `${JSON.stringify(deployment, null, 2)}\n`);
}

export function loadSettingsDeployment(
  path = "settings.json",
): SettingsDeployment | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf-8")) as SettingsDeployment;
}

export function saveSettingsDeployment(
  deployment: SettingsDeployment,
  path = "settings.json",
): void {
  writeFileSync(path, `${JSON.stringify(deployment, null, 2)}\n`);
}

export async function createWalletFromEnv(env: TrancheEnv): Promise<{
  wallet: MeshWallet;
  provider: ChainProvider;
}> {
  const provider = createProvider(env.provider);
  const wallet = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: env.mnemonic },
  });
  await wallet.init();
  return { wallet, provider };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function waitForTx(
  provider: ChainProvider,
  txHash: string,
  address?: string,
  timeoutMs = 180_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (
        (await provider.fetchUTxOs(txHash)).length > 0 &&
        (address === undefined ||
          (await provider.fetchAddressUTxOs(address)).some(
            (u) => u.input.txHash === txHash,
          ))
      )
        return;
    } catch {
      // not indexed yet
    }
    await wait(2000);
  }
  throw new Error(`tx ${txHash} was not confirmed in time`);
}

export async function waitUntil(
  provider: ChainProvider,
  time: number,
  timeoutMs = 600_000,
): Promise<void> {
  const ms = time - Date.now();
  if (ms > 0) await wait(ms);
  const deadline = Date.now() + timeoutMs;
  while ((await chainTime(provider)) < time) {
    if (Date.now() > deadline)
      throw new Error("the chain did not advance in time");
    await wait(2000);
  }
}

export async function topupOnDevnet(
  provider: ChainProvider,
  address: string,
  ada: string,
): Promise<boolean> {
  if (provider instanceof YaciProvider) {
    await provider.addressTopup(address, ada);
    return true;
  }
  return false;
}
