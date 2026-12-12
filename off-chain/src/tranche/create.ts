import { mConStr0, mint, output, spend, type PartEntry, type UTxO } from "@meshsdk/core";
import {
  lockParts,
  sortVestingBundle,
  type Credential,
  type VestingDatum,
} from "@contracts-library/meshjs";

import { trancheScript, tranchePolicyId } from "./scripts.js";
import { positionId, lockName, keyName } from "./ids.js";

export type CreateInput = {
  seedUtxo: UTxO;
  issuer: Credential;
  recipient: string;
  asset: { policyId: string; assetName: string };
  amount: bigint;
  startTime: number;
  endTime: number;
  recoveryTime: number;
  networkId: number;
  gapMs: number;
};

export function createParts(input: CreateInput): PartEntry[] {
  const tScript = trancheScript(input.gapMs);
  const policy = tranchePolicyId(input.gapMs);

  const seed = input.seedUtxo;
  const pid = positionId(seed.input.txHash, seed.input.outputIndex);
  const lock = lockName(pid);
  const key = keyName(pid);

  const vesting = sortVestingBundle([
    {
      policyId: input.asset.policyId,
      assetName: input.asset.assetName,
      total: input.amount,
    },
    { policyId: policy, assetName: lock, total: 1n },
  ]);

  const datum: VestingDatum = {
    beneficiary: { kind: "script", hash: policy },
    locker: input.issuer,
    vesting,
    startTime: input.startTime,
    endTime: input.endTime,
    recoveryTime: input.recoveryTime,
  };

  const seedRef = mConStr0([seed.input.txHash, seed.input.outputIndex]);

  return [
    spend.pubKey({ utxo: seed, label: "seed" }),
    mint.plutus({
      script: tScript,
      redeemer: { data: mConStr0([seedRef]) },
      assets: { [lock]: 1n, [key]: 1n },
    }),
    ...lockParts({ datum, networkId: input.networkId, minUtxoLovelace: 2_500_000n }),
    output({
      address: input.recipient,
      value: { [policy + key]: 1n },
      label: "key",
    }),
  ];
}
