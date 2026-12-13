import {
  deserializeDatum,
  applyParamsToScript,
  builtinByteString,
  integer,
  type PlutusScript,
} from "@meshsdk/core";
import type { VestingDatum, Credential } from "@contracts-library/meshjs";
import blake2bInit from "blake2b";

import blueprintJson from "@blueprint/plutus.json" with { type: "json" };
import { DEPLOYMENT } from "./config";

const POLICY = DEPLOYMENT.tranche.policyId;
const GAP_MS = DEPLOYMENT.tranche.gapMs;
const VESTING_HASH = "22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1";

export { POLICY, GAP_MS, VESTING_HASH };

export function lockName(pid: string) { return "00" + pid; }
export function keyName(pid: string) { return "01" + pid; }

export function trancheScript(): PlutusScript {
  const compiled = (blueprintJson as any).validators.find(
    (v: any) => v.title.endsWith("tranche.mint"),
  )!.compiledCode;
  return {
    code: applyParamsToScript(
      compiled,
      [builtinByteString(VESTING_HASH), integer(GAP_MS)],
      "JSON",
    ),
    version: "V3",
  };
}

export function marketScript(): PlutusScript {
  const compiled = (blueprintJson as any).validators.find(
    (v: any) => v.title.endsWith("market.market.spend"),
  )!.compiledCode;
  const p = DEPLOYMENT.market.params;
  return {
    code: applyParamsToScript(
      compiled,
      [
        builtinByteString(p.tranchePolicy),
        builtinByteString(p.settingsPolicy),
        builtinByteString(p.settingsName),
        integer(p.maxFeeBps),
      ],
      "JSON",
    ),
    version: "V3",
  };
}

export type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  int?: number | bigint;
  bytes?: string;
  list?: PlutusJson[];
};

export function decodeCredential(v: PlutusJson | undefined): Credential {
  const idx = Number(v?.constructor ?? 0);
  const hash = v?.fields?.[0]?.bytes ?? "";
  return idx === 0 ? { kind: "key", hash } : { kind: "script", hash };
}

export function decodeDatum(json: PlutusJson): VestingDatum {
  const f = json.fields ?? [];
  return {
    beneficiary: decodeCredential(f[0]),
    locker: decodeCredential(f[1]),
    vesting: (f[2]?.list ?? f[2]?.fields ?? []).map((v) => {
      const vf = v.fields ?? [];
      return {
        policyId: vf[0]?.bytes ?? "",
        assetName: vf[1]?.bytes ?? "",
        total: BigInt(vf[2]?.int ?? 0),
      };
    }),
    startTime: Number(f[3]?.int ?? 0),
    endTime: Number(f[4]?.int ?? 0),
    recoveryTime: Number(f[5]?.int ?? 0),
  };
}

export function parsePlutusData(raw: string): PlutusJson {
  if (raw.startsWith("{") || raw.startsWith("[")) return JSON.parse(raw);
  return (deserializeDatum as any)(raw) as PlutusJson;
}

export function formatAda(lovelace: bigint): string {
  const n = Number(lovelace);
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(2) + " ADA";
  return n.toLocaleString() + " lovelace";
}

export function formatPct(n: number): string {
  return Math.min(100, Math.max(0, n * 100)).toFixed(1) + "%";
}

export function formatCountdown(ms: number): string {
  if (ms <= 0) return "now";
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor((ms % 86_400_000) / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function computePositionId(txHash: string, outputIndex: number): string {
  const txBytes = Buffer.from(txHash, "hex");
  const cbor: number[] = [];
  cbor.push(0xd8, 0x79, 0x9f);
  cbor.push(0x58, txBytes.length);
  for (const b of txBytes) cbor.push(b);
  if (outputIndex < 24) {
    cbor.push(outputIndex);
  } else if (outputIndex < 256) {
    cbor.push(0x18, outputIndex);
  } else {
    cbor.push(0x19, (outputIndex >> 8) & 0xff, outputIndex & 0xff);
  }
  cbor.push(0xff);
  const input = new Uint8Array(cbor);
  const out = new Uint8Array(28);
  blake2bInit(28).update(input).digest(out);
  return Buffer.from(out).toString("hex");
}

export function assetName(hex: string): string {
  if (!hex) return "lovelace";
  try {
    return Buffer.from(hex, "hex").toString();
  } catch {
    return hex.slice(0, 8) + "...";
  }
}
