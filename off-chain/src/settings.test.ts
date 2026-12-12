import { serializeData } from "@meshsdk/core";
import { settingsDatumToData } from "@contracts-library/meshjs";
import { describe, expect, it } from "vitest";

import {
  decodeSettings,
  protocolSettingsData,
  type MarketParamsValue,
  type SettingsDeployment,
  settingsRefFor,
} from "./settings.js";

const DEPLOYMENT: SettingsDeployment = {
  seedUtxo: {
    txHash:
      "0000000000000000000000000000000000000000000000000000000000000000",
    outputIndex: 0,
  },
  authKeyHash: "00000000000000000000000000000000000000000000000000000000",
  applyDelay: 0,
};

const TEST_ADDRESS =
  "addr_test1qpk79t463v93r8mpe2z7ps7m8mlf95v526kvhnry0e2djh9wh3trx7rkm9j7zkfzd56afzgnhr4veps2a9ujhy2qunpq2ty4m2";

const DEFAULT_PARAMS: MarketParamsValue = {
  paused: false,
  feeBps: 100,
  feeAddress: TEST_ADDRESS,
};

describe("ProtocolSettings off-chain", () => {
  it("derives the settings NFT and address from a deployment", () => {
    const ref = settingsRefFor(DEPLOYMENT, 0);
    expect(ref.policyId).toMatch(/^[0-9a-f]{56}$/);
    expect(ref.tokenName).toBe("73657474696e6773");
    expect(ref.address.startsWith("addr_test")).toBe(true);
  });

  it("binds the instance to its seed UTxO", () => {
    const other = {
      ...DEPLOYMENT,
      seedUtxo: { ...DEPLOYMENT.seedUtxo, outputIndex: 1 },
    };
    expect(settingsRefFor(other, 0).policyId).not.toBe(
      settingsRefFor(DEPLOYMENT, 0).policyId,
    );
  });

  it("round-trips MarketParams through the datum", () => {
    const params: MarketParamsValue = {
      paused: true,
      feeBps: 200,
      feeAddress: TEST_ADDRESS,
    };
    const pendingParams: MarketParamsValue = {
      paused: false,
      feeBps: 100,
      feeAddress: TEST_ADDRESS,
    };
    const cbor = serializeData(
      settingsDatumToData({
        current: protocolSettingsData(params),
        next: protocolSettingsData(pendingParams),
        nextApply: 1_700_000_000_000,
      }),
      "Mesh",
    );
    const { state } = decodeSettings(cbor);
    expect(state.paused).toBe(true);
    expect(state.feeBps).toBe(200);
    expect(state.pending).toEqual({
      paused: false,
      feeBps: 100,
      applyAfter: 1_700_000_000_000,
    });
  });

  it("decodes a datum with no pending proposal", () => {
    const cbor = serializeData(
      settingsDatumToData({
        current: protocolSettingsData(DEFAULT_PARAMS),
        next: null,
        nextApply: null,
      }),
      "Mesh",
    );
    const { state } = decodeSettings(cbor);
    expect(state.paused).toBe(false);
    expect(state.feeBps).toBe(100);
    expect(state.pending).toBeNull();
  });

  it.each([true, false])(
    "round-trips paused = %s through the datum",
    (paused) => {
      const params = { ...DEFAULT_PARAMS, paused };
      const cbor = serializeData(
        settingsDatumToData({
          current: protocolSettingsData(params),
          next: null,
          nextApply: null,
        }),
        "Mesh",
      );
      expect(decodeSettings(cbor).state.paused).toBe(paused);
    },
  );

  it("round-trips fee_bps through the datum", () => {
    const params = { ...DEFAULT_PARAMS, feeBps: 350 };
    const cbor = serializeData(
      settingsDatumToData({
        current: protocolSettingsData(params),
        next: null,
        nextApply: null,
      }),
      "Mesh",
    );
    expect(decodeSettings(cbor).state.feeBps).toBe(350);
  });
});
