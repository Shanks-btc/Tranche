import { mConStr0 } from "@meshsdk/core";
import { fromBuilderToPlutusData, blake2b } from "@meshsdk/core-cst";

export function positionId(txHash: string, outputIndex: number): string {
  const ref = mConStr0([txHash, outputIndex]);
  const cbor = fromBuilderToPlutusData({
    type: "Mesh",
    content: ref,
  }).toCbor();
  return blake2b.hash(cbor, 28);
}

export function lockName(pid: string): string {
  return "00" + pid;
}

export function keyName(pid: string): string {
  return "01" + pid;
}

export function lockNameFromKey(kName: string): string {
  return "00" + kName.slice(2);
}
