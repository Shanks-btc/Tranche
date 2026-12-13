import { createContext, useContext, useState, useCallback, type ReactNode } from "react";
import { BrowserWallet, deserializeAddress } from "@meshsdk/core";

type Wallet = {
  wallet: BrowserWallet;
  address: string;
  pkh: string;
} | null;

type Toast = { msg: string; kind: "success" | "error" | "info" } | null;

type Ctx = {
  w: Wallet;
  busy: boolean;
  setBusy: (b: boolean) => void;
  toast: Toast;
  showToast: (msg: string, kind?: "success" | "error" | "info") => void;
  connect: (name: string) => Promise<void>;
  disconnect: () => void;
};

const WalletCtx = createContext<Ctx>(null!);

export function useWallet() { return useContext(WalletCtx); }

export function WalletProvider({ children }: { children: ReactNode }) {
  const [w, setW] = useState<Wallet>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Toast>(null);

  const showToast = useCallback((msg: string, kind: "success" | "error" | "info" = "info") => {
    setToast({ msg, kind });
    setTimeout(() => setToast(null), 6000);
  }, []);

  const connect = useCallback(async (name: string) => {
    try {
      const wallet = await BrowserWallet.enable(name);
      const addrs = await wallet.getUsedAddresses();
      const address = addrs[0] ?? (await wallet.getChangeAddress());
      const { pubKeyHash } = deserializeAddress(address);
      setW({ wallet, address, pkh: pubKeyHash });
    } catch (e: any) {
      showToast("Wallet connection failed: " + e.message, "error");
    }
  }, [showToast]);

  const disconnect = useCallback(() => setW(null), []);

  return (
    <WalletCtx.Provider value={{ w, busy, setBusy, toast, showToast, connect, disconnect }}>
      {children}
      {toast && (
        <div className={`toast toast--${toast.kind}`} onClick={() => setToast(null)}>
          {toast.msg}
        </div>
      )}
    </WalletCtx.Provider>
  );
}
