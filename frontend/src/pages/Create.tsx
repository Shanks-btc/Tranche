import { useState, useEffect, useCallback } from "react";
import {
  TxBuilder,
  mConStr0,
  mint,
  output,
  spend,
} from "@meshsdk/core";
import {
  lockParts,
  sortVestingBundle,
} from "@contracts-library/meshjs";
import { useWallet } from "../ctx";
import { NETWORK, NETWORK_ID, DEPLOYMENT, EXPLORER_BASE } from "../config";
import { fetchAddressUtxos, chainTime } from "../koios";
import {
  POLICY, GAP_MS,
  trancheScript, lockName, keyName,
  computePositionId, assetName,
} from "../lib";

type WalletAsset = { unit: string; quantity: string; label: string };
type TxState = "idle" | "building" | "signing" | "submitting" | "done" | "error";

export default function Create() {
  const { w, busy, setBusy, showToast } = useWallet();
  const [assets, setAssets] = useState<WalletAsset[]>([]);
  const [selectedUnit, setSelectedUnit] = useState("lovelace");
  const [amount, setAmount] = useState("100000000");
  const [durationDays, setDurationDays] = useState("30");
  const [txState, setTxState] = useState<TxState>("idle");
  const [txHash, setTxHash] = useState("");
  const [posId, setPosId] = useState("");

  const scanWallet = useCallback(async () => {
    if (!w) return;
    try {
      const utxos = await fetchAddressUtxos(w.address);
      const map = new Map<string, bigint>();
      for (const u of utxos) {
        for (const a of u.output.amount) {
          const prev = map.get(a.unit) ?? 0n;
          map.set(a.unit, prev + BigInt(a.quantity));
        }
      }
      const list: WalletAsset[] = [];
      for (const [unit, qty] of map) {
        if (unit.startsWith(POLICY)) continue;
        const label = unit === "lovelace"
          ? `ADA (${(Number(qty) / 1_000_000).toFixed(2)})`
          : `${assetName(unit.slice(56))} (${qty.toString()})`;
        list.push({ unit, quantity: qty.toString(), label });
      }
      setAssets(list);
    } catch {}
  }, [w]);

  useEffect(() => { scanWallet(); }, [scanWallet]);

  const isLovelace = selectedUnit === "lovelace";

  const handleCreate = async () => {
    if (!w) return showToast("Connect a wallet first", "error");
    const qty = BigInt(amount);
    if (isLovelace && qty < 2_000_000n) return showToast("Minimum 2 ADA", "error");
    if (qty <= 0n) return showToast("Amount must be positive", "error");
    const days = Number(durationDays);
    if (days < 1) return showToast("Duration must be at least 1 day", "error");

    setBusy(true);
    setTxState("building");
    try {
      const now = await chainTime();
      const startTime = now;
      const endTime = now + days * 86_400_000;
      const recoveryTime = endTime + GAP_MS;

      if (recoveryTime - endTime < GAP_MS) {
        throw new Error(`Recovery gap must be at least ${GAP_MS / 3_600_000}h after vesting ends`);
      }

      const tScript = trancheScript();

      const myUtxos = await fetchAddressUtxos(w.address);
      const seed = myUtxos[0];
      if (!seed) throw new Error("No UTxOs in wallet");

      const pid = computePositionId(seed.input.txHash, seed.input.outputIndex);
      const lock = lockName(pid);
      const key = keyName(pid);

      const assetPolicy = isLovelace ? "" : selectedUnit.slice(0, 56);
      const assetNameHex = isLovelace ? "" : selectedUnit.slice(56);

      const vesting = sortVestingBundle([
        { policyId: assetPolicy, assetName: assetNameHex, total: qty },
        { policyId: POLICY, assetName: lock, total: 1n },
      ]);

      const datum = {
        beneficiary: { kind: "script" as const, hash: POLICY },
        locker: { kind: "key" as const, hash: w.pkh },
        vesting,
        startTime,
        endTime,
        recoveryTime,
      };

      const seedRef = mConStr0([seed.input.txHash, seed.input.outputIndex]);

      const parts = [
        spend.pubKey({ utxo: seed, label: "seed" }),
        mint.plutus({
          script: tScript,
          redeemer: { data: mConStr0([seedRef]) },
          assets: { [lock]: 1n, [key]: 1n },
        }),
        ...lockParts({ datum, networkId: NETWORK_ID, minUtxoLovelace: 2_500_000n }),
        output({
          address: w.address,
          value: { [POLICY + key]: 1n },
          label: "key",
        }),
      ];

      const builder = new TxBuilder({
        network: NETWORK,
        fetcher: { fetchAddressUTxOs: fetchAddressUtxos } as any,
      });

      setTxState("signing");
      const built = await builder.build(parts, { payer: w.wallet });
      await built.sign();
      setTxState("submitting");
      await built.submit();

      const hash = built.txHash ?? "";
      setTxHash(hash);
      setPosId(pid);
      setTxState("done");
      showToast("Position created!", "success");
    } catch (e: any) {
      setTxState("error");
      showToast("Create failed: " + e.message, "error");
    }
    setBusy(false);
  };

  return (
    <div className="page container">
      <h1 className="page-title">Create Vesting Position</h1>

      {!w && (
        <div className="card" style={{ textAlign: "center", padding: "3rem" }}>
          Connect a wallet to create a position.
        </div>
      )}

      {w && (
        <div style={{ maxWidth: 480 }}>
          <div className="card">
            <div className="form-group">
              <label className="form-label">Token</label>
              <select
                className="form-input"
                value={selectedUnit}
                onChange={(e) => setSelectedUnit(e.target.value)}
                aria-label="Select token"
              >
                {assets.map((a) => (
                  <option key={a.unit} value={a.unit}>{a.label}</option>
                ))}
              </select>
              <p className="form-hint">Select a token from your wallet to vest</p>
            </div>

            <div className="form-group">
              <label className="form-label">
                {isLovelace ? "Amount (lovelace)" : "Amount"}
              </label>
              <input
                className="form-input"
                type="number"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                min={isLovelace ? "2000000" : "1"}
                step={isLovelace ? "1000000" : "1"}
                aria-label="Amount"
              />
              {isLovelace && (
                <p className="form-hint">{(Number(amount) / 1_000_000).toFixed(2)} ADA</p>
              )}
            </div>

            <div className="form-group">
              <label className="form-label">Vesting Duration (days)</label>
              <input
                className="form-input"
                type="number"
                value={durationDays}
                onChange={(e) => setDurationDays(e.target.value)}
                min="1"
                aria-label="Duration in days"
              />
              <p className="form-hint">
                Recovery available {GAP_MS / 3_600_000}h after vesting ends
              </p>
            </div>

            {txState !== "idle" && (
              <div className="tx-steps">
                <span className={`tx-step ${txState === "building" ? "tx-step--active" : txState !== "idle" && txState !== "error" ? "tx-step--done" : ""}`}>
                  Build
                </span>
                <span style={{ color: "var(--border)" }}>&rarr;</span>
                <span className={`tx-step ${txState === "signing" ? "tx-step--active" : ["submitting", "done"].includes(txState) ? "tx-step--done" : ""}`}>
                  Sign
                </span>
                <span style={{ color: "var(--border)" }}>&rarr;</span>
                <span className={`tx-step ${txState === "submitting" ? "tx-step--active" : txState === "done" ? "tx-step--done" : ""}`}>
                  Submit
                </span>
              </div>
            )}

            {txState === "done" && (
              <div style={{ marginTop: "1rem" }}>
                <p className="form-label" style={{ marginBottom: "0.35rem" }}>Position ID</p>
                <p className="mono" style={{ wordBreak: "break-all", padding: "0.5rem", background: "var(--bg)", borderRadius: 6 }}>
                  {posId}
                </p>
                {txHash && (
                  <p style={{ fontSize: "0.8rem", marginTop: "0.5rem" }}>
                    <a href={`${EXPLORER_BASE}/transaction/${txHash}`} target="_blank" rel="noopener">
                      View on Cardanoscan
                    </a>
                  </p>
                )}
              </div>
            )}

            <button
              className="pill-btn pill-btn--solid"
              style={{ marginTop: "1rem", width: "100%" }}
              disabled={busy || txState === "done"}
              onClick={handleCreate}
              aria-label="Create vesting position"
            >
              {busy ? "Processing..." : "Create Position"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
