import { BrowserWallet } from "@meshsdk/core";

export type WalletState = {
  wallet: BrowserWallet;
  address: string;
  pkh: string;
};

export async function getInstalledWallets(): Promise<string[]> {
  const wallets = BrowserWallet.getInstalledWallets();
  return wallets.map((w) => w.name);
}

export async function connectWallet(name: string): Promise<WalletState> {
  const wallet = await BrowserWallet.enable(name);
  const addresses = await wallet.getUsedAddresses();
  const address = addresses[0] ?? (await wallet.getChangeAddress());
  const { deserializeAddress } = await import("@meshsdk/core");
  const { pubKeyHash } = deserializeAddress(address);
  return { wallet, address, pkh: pubKeyHash };
}
