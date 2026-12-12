import {
  deserializeAddress,
  mint,
  output,
  resolveNativeScriptHash,
  type PartEntry,
} from "@meshsdk/core";

export function mintDemoTokenParts(
  walletAddress: string,
  amount: bigint,
): PartEntry[] {
  const { pubKeyHash } = deserializeAddress(walletAddress);
  if (!pubKeyHash) throw new Error("Wallet address has no pub key hash");

  const nativeScript = { type: "sig" as const, keyHash: pubKeyHash };
  const policyId = resolveNativeScriptHash(nativeScript);
  const assetName = Buffer.from("DEMO").toString("hex");
  const unit = policyId + assetName;

  return [
    mint.native({
      script: nativeScript,
      assets: { [assetName]: amount },
    }),
    output({
      address: walletAddress,
      value: { lovelace: 2_000_000n, [unit]: amount },
    }),
  ];
}

export function demoTokenUnit(walletAddress: string): {
  policyId: string;
  assetName: string;
  unit: string;
} {
  const { pubKeyHash } = deserializeAddress(walletAddress);
  if (!pubKeyHash) throw new Error("Wallet address has no pub key hash");
  const nativeScript = { type: "sig" as const, keyHash: pubKeyHash };
  const policyId = resolveNativeScriptHash(nativeScript);
  const assetName = Buffer.from("DEMO").toString("hex");
  return { policyId, assetName, unit: policyId + assetName };
}
