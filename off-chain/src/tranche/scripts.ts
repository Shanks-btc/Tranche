import {
  applyParamsToScript,
  builtinByteString,
  integer,
  resolvePlutusScriptAddress,
  resolveScriptHash,
  serializeRewardAddress,
  type PlutusScript,
} from "@meshsdk/core";

import { bundledBlueprint } from "../blueprint.generated.js";

export type Blueprint = {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

const LV = "V3" as const;
export const LANGUAGE_VERSION = LV;

export const VESTING_HASH =
  "22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1";

export function findValidator(blueprint: Blueprint, suffix: string): string {
  const validator = blueprint.validators.find(
    (v) => v.title === suffix || v.title.endsWith(`.${suffix}`),
  );
  if (!validator) {
    const known = blueprint.validators.map((v) => v.title).join(", ");
    throw new Error(
      `Validator "${suffix}" not found in blueprint. Available: ${known}`,
    );
  }
  return validator.compiledCode;
}

function requireBlueprint(): Blueprint {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Build the on-chain component " +
        "and run the off-chain `just build`.",
    );
  }
  return bundledBlueprint;
}

export { bundledBlueprint };

export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}

export function trancheScript(gapMs: number): PlutusScript {
  return {
    code: applyParamsToScript(
      findValidator(requireBlueprint(), "tranche.mint"),
      [builtinByteString(VESTING_HASH), integer(gapMs)],
      "JSON",
    ),
    version: LV,
  };
}

export function tranchePublishScript(gapMs: number): PlutusScript {
  return {
    code: applyParamsToScript(
      findValidator(requireBlueprint(), "tranche.publish"),
      [builtinByteString(VESTING_HASH), integer(gapMs)],
      "JSON",
    ),
    version: LV,
  };
}

export type MarketScriptParams = {
  tranchePolicy: string;
  settingsPolicy: string;
  settingsName: string;
  maxFeeBps: number;
};

export function marketScript(p: MarketScriptParams): PlutusScript {
  return {
    code: applyParamsToScript(
      findValidator(requireBlueprint(), "market.market.spend"),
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

export function tranchePolicyId(gapMs: number): string {
  return resolveScriptHash(trancheScript(gapMs).code, LV);
}

export function trancheRewardAddress(
  gapMs: number,
  networkId: number,
): string {
  return serializeRewardAddress(
    tranchePolicyId(gapMs),
    true,
    networkId as 0 | 1,
  );
}

export function marketAddress(
  p: MarketScriptParams,
  networkId: number,
): string {
  return resolvePlutusScriptAddress(marketScript(p), networkId);
}
