import { mConStr1, mint, spend, type PartEntry, type UTxO } from "@meshsdk/core";
import { claimParts, type VestingDatum } from "@contracts-library/meshjs";

import { trancheScript, tranchePolicyId } from "./scripts.js";
import { lockName, keyName } from "./ids.js";

export type ClaimInput = {
  vestingUtxo: UTxO;
  datum: VestingDatum;
  keyUtxo: UTxO;
  validFrom: number;
  burn?: boolean;
  gapMs: number;
  positionId: string;
};

export function claimTrancheParts(input: ClaimInput): PartEntry[] {
  const tScript = trancheScript(input.gapMs);

  const parts: PartEntry[] = [
    ...claimParts({
      vestingUtxo: input.vestingUtxo,
      datum: input.datum,
      validFrom: input.validFrom,
      authorizer: { scriptCbor: tScript.code },
      minUtxoLovelace: 2_500_000n,
    }),
    spend.pubKey({ utxo: input.keyUtxo }),
  ];

  if (input.burn) {
    const policy = tranchePolicyId(input.gapMs);
    const lock = lockName(input.positionId);
    const key = keyName(input.positionId);
    parts.push(
      mint.plutus({
        script: tScript,
        redeemer: { data: mConStr1([]) },
        assets: { [lock]: -1n, [key]: -1n },
      }),
    );
  }

  return parts;
}
