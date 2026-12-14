import { useState, useEffect, useCallback, useMemo } from "react";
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
import { NETWORK, NETWORK_ID, DEPLOYMENT } from "../config";
import { fetchAddressUtxos, chainTime } from "../koios";
import {
  POLICY, GAP_MS,
  trancheScript, lockName, keyName,
  computePositionId, assetName,
} from "../lib";

const EXPLORER = "https://preprod.cexplorer.io";
const MIN_ADA = 2;
const FEE_BUFFER_ADA = 3;

type WalletAsset = { unit: string; quantity: string; label: string; decimals: number };
type TxState = "idle" | "building" | "signing" | "submitting" | "done" | "error";

export default function Create() {
  const { w, busy, setBusy, showToast } = useWallet();
  const [assets, setAssets] = useState<WalletAsset[]>([]);
  const [selectedUnit, setSelectedUnit] = useState("lovelace");
  const [amountStr, setAmountStr] = useState("5");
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
        const isAda = unit === "lovelace";
        const decimals = isAda ? 6 : 0;
        const display = isAda
          ? `ADA (${(Number(qty) / 1_000_000).toFixed(2)} available)`
          : `${assetName(unit.slice(56))} (${qty.toString()} available)`;
        list.push({ unit, quantity: qty.toString(), label: display, decimals });
      }
      const adaFirst = list.filter(a => a.unit === "lovelace");
      const rest = list.filter(a => a.unit !== "lovelace");
      setAssets([...adaFirst, ...rest]);
    } catch {}
  }, [w]);

  useEffect(() => { scanWallet(); }, [scanWallet]);

  const isLovelace = selectedUnit === "lovelace";
  const selectedAsset = assets.find(a => a.unit === selectedUnit);
  const balanceRaw = BigInt(selectedAsset?.quantity ?? "0");
  const balanceDisplay = isLovelace ? Number(balanceRaw) / 1_000_000 : Number(balanceRaw);

  const lovelaceAmount = useMemo(() => {
    const n = parseFloat(amountStr);
    if (isNaN(n) || n <= 0) return 0n;
    if (isLovelace) return BigInt(Math.round(n * 1_000_000));
    return BigInt(Math.round(n));
  }, [amountStr, isLovelace]);

  const validation = useMemo(() => {
    const n = parseFloat(amountStr);
    if (amountStr === "" || isNaN(n)) return { valid: false, error: "" };
    if (n <= 0) return { valid: false, error: "Amount must be positive" };
    if (isLovelace) {
      if (n < MIN_ADA) return { valid: false, error: `Minimum ${MIN_ADA} ADA` };
      if (n > balanceDisplay - FEE_BUFFER_ADA)
        return { valid: false, error: `Exceeds balance minus ${FEE_BUFFER_ADA} ADA fee buffer` };
    } else {
      if (lovelaceAmount > balanceRaw) return { valid: false, error: "Exceeds balance" };
    }
    const days = Number(durationDays);
    if (isNaN(days) || days < 1) return { valid: false, error: "Duration must be at least 1 day" };
    return { valid: true, error: "" };
  }, [amountStr, durationDays, isLovelace, balanceDisplay, balanceRaw, lovelaceAmount]);

  const handleCreate = async () => {
    if (!w || !validation.valid) return;
    const qty = lovelaceAmount;
    if (qty <= 0n) return;

    setBusy(true);
    setTxState("building");
    try {
      const now = await chainTime();
      const days = Number(durationDays);
      const startTime = now;
      const endTime = now + days * 86_400_000;
      const recoveryTime = endTime + GAP_MS;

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
      const msg = e.message ?? String(e);
      const readable = msg.includes("InputsExhaustedError")
        ? "Not enough funds to cover the transaction"
        : msg.includes("user declined")
          ? "Transaction cancelled by user"
          : msg.length > 120 ? msg.slice(0, 120) + "..." : msg;
      showToast(readable, "error");
    }
    setBusy(false);
  };

  const isWrongNetwork = w && !w.address.startsWith("addr_test1");

  return (
    <div className="page container">
      {isWrongNetwork && (
        <div className="network-banner">
          Wrong network detected. Please switch your wallet to preprod (testnet).
        </div>
      )}

      <h1 className="page-title">Create Vesting Position</h1>

      {!w && (
        <div className="card" style={{ textAlign: "center", padding: "3rem" }}>
          <p style={{ fontSize: "1.1rem", fontWeight: 500, marginBottom: "0.5rem" }}>Connect a wallet to get started</p>
          <p style={{ fontSize: "0.875rem", color: "var(--text)" }}>
            You'll need a Cardano wallet with some tADA on preprod.
          </p>
        </div>
      )}

      {w && !isWrongNetwork && (
        <div style={{ maxWidth: 480 }}>
          <div className="card">
            <div className="form-group">
              <label className="form-label">Token</label>
              <select
                className="form-input"
                value={selectedUnit}
                onChange={(e) => { setSelectedUnit(e.target.value); setAmountStr(""); }}
                aria-label="Select token"
              >
                {assets.length === 0 && <option value="lovelace">Loading...</option>}
                {assets.map((a) => (
                  <option key={a.unit} value={a.unit}>{a.label}</option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label className="form-label">
                Amount {isLovelace ? "(ADA)" : ""}
              </label>
              <input
                className={`form-input ${validation.error ? "form-input--error" : ""}`}
                type="number"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                min={isLovelace ? "2" : "1"}
                step={isLovelace ? "0.1" : "1"}
                placeholder={isLovelace ? "e.g. 5.0" : "e.g. 1000"}
                aria-label="Amount"
              />
              {isLovelace && amountStr && !isNaN(parseFloat(amountStr)) && (
                <p className="form-hint">
                  = {lovelaceAmount.toLocaleString()} lovelace
                </p>
              )}
              {validation.error && <p className="form-error">{validation.error}</p>}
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

            {/* Tx stepper */}
            {txState !== "idle" && (
              <div className="tx-steps">
                <span className={`tx-step ${txState === "building" ? "tx-step--active" : ["signing", "submitting", "done"].includes(txState) ? "tx-step--done" : ""}`}>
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
              <div style={{ marginTop: "1rem", padding: "1rem", background: "rgba(22,80,63,0.04)", borderRadius: "var(--radius-xs)" }}>
                <p className="form-label" style={{ marginBottom: "0.35rem" }}>Position ID</p>
                <p className="mono" style={{ wordBreak: "break-all", padding: "0.5rem", background: "var(--bg)", borderRadius: 6 }}>
                  {posId}
                </p>
                {txHash && (
                  <p style={{ fontSize: "0.8rem", marginTop: "0.5rem" }}>
                    <a href={`${EXPLORER}/tx/${txHash}`} target="_blank" rel="noopener">
                      View on cexplorer &rarr;
                    </a>
                  </p>
                )}
              </div>
            )}

            <button
              className="pill-btn pill-btn--solid"
              style={{ marginTop: "1rem", width: "100%" }}
              disabled={busy || txState === "done" || !validation.valid || isWrongNetwork as boolean}
              onClick={handleCreate}
              aria-label="Create vesting position"
            >
              {busy ? "Processing..." : txState === "done" ? "Position Created" : "Create Position"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
