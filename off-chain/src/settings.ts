import {
  type BuiltTx,
  type Data,
  deserializeAddress,
  deserializeDatum,
  type IFetcher,
  type ISubmitter,
  mConStr0,
  mConStr1,
  networkConfig,
  type NetworkInput,
  resolveScriptHash,
  toMeshUtxo,
  TxBuilder,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";
import {
  addressToData,
  applyParts,
  launchParts,
  proposalTiming,
  proposeParts,
  SETTINGS_TOKEN_NAME,
  type SettingsDatum,
  type SettingsParams,
  settingsScriptAddress,
  settingsTypedScript,
} from "@contracts-library/meshjs";

export type ChainProvider = IFetcher & ISubmitter;

export type SettingsRef = {
  policyId: string;
  tokenName: string;
  address: string;
};

export async function findSettingsUtxo(
  fetcher: IFetcher,
  settings: SettingsRef,
): Promise<UTxO | undefined> {
  const utxos = await fetcher.fetchAddressUTxOs(
    settings.address,
    settings.policyId + settings.tokenName,
  );
  return utxos.find((u) => u.output.plutusData !== undefined);
}

export const PROPOSE_TTL_MS = 180_000;

export async function chainTime(fetcher: IFetcher): Promise<number> {
  const block = await fetcher.get("blocks/latest");
  return Number(block.time) * 1000;
}

export type SettingsDeployment = {
  seedUtxo: { txHash: string; outputIndex: number };
  authKeyHash: string;
  applyDelay: number;
};

export type MarketParamsValue = {
  paused: boolean;
  feeBps: number;
  feeAddress: string;
};

export type SettingsState = {
  paused: boolean;
  feeBps: number;
  pending: {
    paused: boolean;
    feeBps: number;
    applyAfter: number;
  } | null;
};

export function settingsParams(deployment: SettingsDeployment): SettingsParams {
  const auth = { kind: "key", hash: deployment.authKeyHash } as const;
  return {
    seedUtxo: deployment.seedUtxo,
    proposeAuth: auth,
    applyAuth: auth,
    applyDelay: deployment.applyDelay,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  };
}

export function settingsScriptFor(deployment: SettingsDeployment) {
  return settingsTypedScript(settingsParams(deployment));
}

export function settingsRefFor(
  deployment: SettingsDeployment,
  networkId: number,
): SettingsRef {
  const script = settingsScriptFor(deployment);
  return {
    policyId: resolveScriptHash(script.code, script.version),
    tokenName: SETTINGS_TOKEN_NAME,
    address: settingsScriptAddress(script, networkId),
  };
}

export function protocolSettingsData(params: MarketParamsValue): Data {
  return mConStr0([
    mConStr0([
      params.paused ? mConStr1([]) : mConStr0([]),
      params.feeBps,
      addressToData(params.feeAddress),
    ]),
  ]);
}

type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  int?: number | bigint;
  bytes?: string;
};

function constrIndex(value: PlutusJson | undefined): number | null {
  const index = value?.constructor;
  return typeof index === "number" || typeof index === "bigint"
    ? Number(index)
    : null;
}

function decodeBool(value: PlutusJson | undefined): boolean {
  const idx = constrIndex(value);
  if (idx !== 0 && idx !== 1) {
    throw new Error("Settings value is not a valid boolean");
  }
  return idx === 1;
}

function decodeOption(value: PlutusJson | undefined): PlutusJson | null {
  return constrIndex(value) === 0 ? (value?.fields?.[0] ?? null) : null;
}

function plutusJsonToData(json: PlutusJson): Data {
  const idx = constrIndex(json);
  if (idx !== null) {
    return {
      alternative: idx,
      fields: (json.fields ?? []).map(plutusJsonToData),
    } as unknown as Data;
  }
  if (json.int !== undefined) return json.int as unknown as Data;
  if (json.bytes !== undefined) return json.bytes as unknown as Data;
  return json as unknown as Data;
}

function decodeMarketParams(value: PlutusJson | undefined): {
  paused: boolean;
  feeBps: number;
} {
  if (constrIndex(value) !== 0 || !value?.fields) {
    throw new Error("Settings value is not a ProtocolSettings record");
  }
  const paramsField = value.fields[0];
  if (
    constrIndex(paramsField) !== 0 ||
    !paramsField?.fields ||
    paramsField.fields.length < 3
  ) {
    throw new Error("Settings value is not a MarketParams record");
  }
  const [pausedField, feeBpsField] = paramsField.fields;
  return {
    paused: decodeBool(pausedField),
    feeBps: Number(feeBpsField?.int ?? 0),
  };
}

export function decodeSettings(datumCbor: string): {
  state: SettingsState;
  datum: SettingsDatum;
} {
  const json = deserializeDatum<PlutusJson>(datumCbor);
  const [current, next, nextApply] = json.fields ?? [];
  const { paused, feeBps } = decodeMarketParams(current);
  const nextValue = decodeOption(next);
  const nextApplyValue = decodeOption(nextApply);
  const nextParams = nextValue ? decodeMarketParams(nextValue) : null;
  const pending =
    nextParams && nextApplyValue?.int !== undefined
      ? {
          paused: nextParams.paused,
          feeBps: nextParams.feeBps,
          applyAfter: Number(nextApplyValue.int),
        }
      : null;
  return {
    state: { paused, feeBps, pending },
    datum: {
      current: plutusJsonToData(current),
      next: nextValue ? plutusJsonToData(nextValue) : null,
      nextApply: pending ? pending.applyAfter : null,
    },
  };
}

function paymentKeyHash(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash)
    throw new Error("The wallet's change address has no payment key");
  return pubKeyHash;
}

export type SettingsInput = {
  provider: ChainProvider;
  wallet: TxWallet;
  network: NetworkInput;
};

export async function launchSettings(
  input: SettingsInput & {
    applyDelay?: number;
    params?: MarketParamsValue;
  },
): Promise<{ built: BuiltTx; deployment: SettingsDeployment }> {
  const builder = new TxBuilder({
    network: input.network,
    provider: input.provider,
  });
  const { utxos, changeAddress } = await builder.readPayer(input.wallet);
  const seed = utxos[0];
  if (seed === undefined) throw new Error("No UTxOs found in wallet");

  const authKeyHash = paymentKeyHash(changeAddress);
  const deployment: SettingsDeployment = {
    seedUtxo: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    authKeyHash,
    applyDelay: input.applyDelay ?? 0,
  };

  const defaultParams: MarketParamsValue = {
    paused: false,
    feeBps: 100,
    feeAddress: changeAddress,
  };

  const parts = launchParts({
    script: settingsScriptFor(deployment),
    seedUtxo: toMeshUtxo(seed),
    datum: {
      current: protocolSettingsData(input.params ?? defaultParams),
      next: null,
      nextApply: null,
    },
    applyAuth: { kind: "key", hash: authKeyHash },
    networkId: networkConfig(input.network).networkId === 1 ? 1 : 0,
    minUtxoLovelace: 2_000_000n,
  });
  const built = await builder.build(parts, { payer: input.wallet });
  return { built, deployment };
}

export class ProtocolSettings {
  readonly ref: SettingsRef;
  private readonly input: SettingsInput;
  private readonly deployment: SettingsDeployment;
  private readonly builder: TxBuilder;

  constructor(input: SettingsInput & { deployment: SettingsDeployment }) {
    this.input = input;
    this.deployment = input.deployment;
    this.ref = settingsRefFor(
      input.deployment,
      networkConfig(input.network).networkId,
    );
    this.builder = new TxBuilder({
      network: input.network,
      provider: input.provider,
    });
  }

  async fetch(): Promise<{
    utxo: UTxO;
    state: SettingsState;
    datum: SettingsDatum;
  }> {
    const utxo = await findSettingsUtxo(this.input.provider, this.ref);
    if (utxo === undefined) {
      throw new Error(
        `Settings UTxO not found at ${this.ref.address}. ` +
          "Launch it first (`just settings-init`).",
      );
    }
    return { utxo, ...decodeSettings(utxo.output.plutusData!) };
  }

  async read(): Promise<SettingsState> {
    return (await this.fetch()).state;
  }

  async proposeParams(
    params: MarketParamsValue,
    now?: number,
    ttlMs?: number,
  ): Promise<{ built: BuiltTx; applyAfter: number }> {
    const validFrom = now ?? (await chainTime(this.input.provider));
    const { utxo, datum } = await this.fetch();
    const timing = {
      validFrom,
      applyDelay: this.deployment.applyDelay,
      ttlMs: ttlMs ?? PROPOSE_TTL_MS,
    };
    const parts = proposeParts({
      ...timing,
      script: settingsScriptFor(this.deployment),
      settingsUtxo: utxo,
      datum,
      newValue: protocolSettingsData(params),
      proposeAuth: { kind: "key", hash: this.deployment.authKeyHash },
    });
    const built = await this.builder.build(parts, {
      payer: this.input.wallet,
    });
    return { built, applyAfter: proposalTiming(timing).nextApply };
  }

  async apply(now?: number): Promise<BuiltTx> {
    const validFrom = now ?? (await chainTime(this.input.provider));
    const { utxo, datum } = await this.fetch();
    const parts = applyParts({
      script: settingsScriptFor(this.deployment),
      settingsUtxo: utxo,
      datum,
      validFrom,
      applyAuth: { kind: "key", hash: this.deployment.authKeyHash },
    });
    return this.builder.build(parts, { payer: this.input.wallet });
  }
}
