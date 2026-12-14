import { useState, useEffect, useCallback } from "react";
import {
  TxBuilder,
  mConStr0,
  mConStr1,
  spend,
  mint,
  output,
  type UTxO,
} from "@meshsdk/core";
import {
  claimParts,
  credentialToData,
  addressToData,
  vestingScriptAddress,
  type VestingDatum,
} from "@contracts-library/meshjs";

import { useWallet } from "../ctx";
import { NETWORK, NETWORK_ID, DEPLOYMENT } from "../config";
import { fetchAddressUtxos, chainTime } from "../koios";
import {
  POLICY,
  trancheScript, lockName, keyName,
  parsePlutusData, decodeDatum,
  formatAda, formatPct, formatCountdown, assetName,
  type PlutusJson,
} from "../lib";

const EXPLORER = "https://preprod.cexplorer.io";

type PositionView = {
  positionId: string;
  keyUnit: string;
  lockUnit: string;
  datum: VestingDatum;
  vestingUtxo: UTxO;
  keyUtxo: UTxO;
  pctVested: number;
};

export default function Positions() {
  const { w, busy, setBusy, showToast } = useWallet();
  const [positions, setPositions] = useState<PositionView[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    if (!w) return;
    setLoading(true);
    setError("");
    try {
      const vestingAddr = vestingScriptAddress(NETWORK_ID);
      const now = Date.now();
      const utxos = await fetchAddressUtxos(w.address);
      const posViews: PositionView[] = [];

      for (const u of utxos) {
        for (const a of u.output.amount) {
          if (
            a.unit.startsWith(POLICY) &&
            a.unit.length === POLICY.length + 58 &&
            a.unit.slice(POLICY.length, POLICY.length + 2) === "01"
          ) {
            const kName = a.unit.slice(POLICY.length);
            const pid = kName.slice(2);
            const lUnit = POLICY + lockName(pid);

            const vUtxos = await fetchAddressUtxos(vestingAddr, lUnit);
            const vUtxo = vUtxos.find(
              (v) =>
                v.output.plutusData &&
                v.output.amount.some((x) => x.unit === lUnit && BigInt(x.quantity) > 0n),
            );
            if (!vUtxo) continue;

            try {
              const json = parsePlutusData(vUtxo.output.plutusData!);
              const datum = decodeDatum(json);
              const elapsed = Math.max(0, now - datum.startTime);
              const duration = datum.endTime - datum.startTime;
              const pct = duration > 0 ? Math.min(1, elapsed / duration) : 1;
              posViews.push({
                positionId: pid,
                keyUnit: a.unit,
                lockUnit: lUnit,
                datum,
                vestingUtxo: vUtxo,
                keyUtxo: u,
                pctVested: pct,
              });
            } catch {
              continue;
            }
          }
        }
      }
      setPositions(posViews);
    } catch (e: any) {
      setError(e.message ?? "Failed to load positions");
      showToast("Failed to load positions: " + e.message, "error");
    }
    setLoading(false);
  }, [w, showToast]);

  useEffect(() => { refresh(); }, [refresh]);

  const handleClaim = async (pos: PositionView, burn: boolean) => {
    if (!w) return;
    setBusy(true);
    try {
      const now = await chainTime();
      const tScript = trancheScript();
      const builder = new TxBuilder({
        network: NETWORK,
        fetcher: { fetchAddressUTxOs: fetchAddressUtxos } as any,
      });

      const parts: any[] = [
        ...claimParts({
          vestingUtxo: pos.vestingUtxo,
          datum: pos.datum,
          validFrom: now,
          authorizer: { scriptCbor: tScript.code },
          minUtxoLovelace: 2_500_000n,
        }),
        spend.pubKey({ utxo: pos.keyUtxo }),
      ];
      if (burn) {
        parts.push(
          mint.plutus({
            script: tScript,
            redeemer: { data: mConStr1([]) },
            assets: {
              [lockName(pos.positionId)]: -1n,
              [keyName(pos.positionId)]: -1n,
            },
          }),
        );
      }

      const built = await builder.build(parts, { payer: w.wallet });
      await built.sign();
      await built.submit();
      const hash = built.txHash ?? "";
      showToast(`${burn ? "Burned" : "Claimed"} successfully!`, "success");
      if (hash) showToast(`Tx: ${hash.slice(0, 16)}...`, "info");
      setTimeout(refresh, 20_000);
    } catch (e: any) {
      const msg = e.message ?? String(e);
      const readable = msg.includes("user declined") ? "Transaction cancelled" : msg.length > 100 ? msg.slice(0, 100) + "..." : msg;
      showToast(`${burn ? "Burn" : "Claim"} failed: ${readable}`, "error");
    }
    setBusy(false);
  };

  const handleList = async (pos: PositionView, priceAda: string) => {
    if (!w) return;
    const price = BigInt(Math.round(Number(priceAda) * 1_000_000));
    if (price <= 0n) return showToast("Price must be positive", "error");
    setBusy(true);
    try {
      const kName = keyName(pos.positionId);
      const listing = mConStr0([
        credentialToData({ kind: "key", hash: w.pkh }),
        addressToData(w.address),
        kName,
        price,
      ]);

      const builder = new TxBuilder({
        network: NETWORK,
        fetcher: { fetchAddressUTxOs: fetchAddressUtxos } as any,
      });
      const built = await builder.build(
        [
          spend.pubKey({ utxo: pos.keyUtxo }),
          output({
            address: DEPLOYMENT.market.address,
            value: { [POLICY + kName]: 1n },
            datum: { type: "inline", data: listing },
          }),
        ],
        { payer: w.wallet },
      );
      await built.sign();
      await built.submit();
      showToast("Listed on market!", "success");
      setTimeout(refresh, 20_000);
    } catch (e: any) {
      const msg = e.message ?? String(e);
      showToast("List failed: " + (msg.length > 100 ? msg.slice(0, 100) + "..." : msg), "error");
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

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1.5rem" }}>
        <h1 className="page-title" style={{ margin: 0 }}>My Positions</h1>
        {w && (
          <button className="pill-btn" onClick={refresh} disabled={busy || loading}>
            {loading ? "Loading..." : "Refresh"}
          </button>
        )}
      </div>

      {!w && (
        <div className="card" style={{ textAlign: "center", padding: "3rem" }}>
          <p style={{ fontSize: "1.1rem", fontWeight: 500, marginBottom: "0.5rem" }}>Connect a wallet</p>
          <p style={{ fontSize: "0.875rem", color: "var(--text)" }}>
            Your Key NFTs will appear here after connecting.
          </p>
        </div>
      )}

      {w && loading && (
        <div className="grid">
          {[1, 2].map((i) => (
            <div key={i} className="card">
              <div className="skeleton" style={{ height: 20, width: "60%", marginBottom: 12 }} />
              <div className="skeleton" style={{ height: 6, marginBottom: 16 }} />
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                <div className="skeleton" style={{ height: 40 }} />
                <div className="skeleton" style={{ height: 40 }} />
                <div className="skeleton" style={{ height: 40 }} />
              </div>
              <div className="skeleton" style={{ height: 36, marginTop: 16, width: "50%" }} />
            </div>
          ))}
        </div>
      )}

      {w && !loading && error && (
        <div className="card" style={{ textAlign: "center", padding: "2rem", borderColor: "var(--red)" }}>
          <p style={{ color: "var(--red)", fontWeight: 500 }}>Failed to load positions</p>
          <p style={{ fontSize: "0.85rem", color: "var(--text)", marginTop: "0.5rem" }}>{error}</p>
          <button className="pill-btn" style={{ marginTop: "1rem" }} onClick={refresh}>Retry</button>
        </div>
      )}

      {w && !loading && !error && (
        <div className="grid">
          {positions.length === 0 ? (
            <div className="empty-state">
              <p style={{ fontSize: "1.1rem", fontWeight: 500, marginBottom: "0.5rem" }}>No positions found</p>
              <p>Key NFTs appear here after creating or buying a vesting position.</p>
            </div>
          ) : (
            positions.map((pos) => (
              <PositionCard
                key={pos.positionId}
                pos={pos}
                onClaim={handleClaim}
                onList={handleList}
                busy={busy}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
}

function PositionCard({
  pos,
  onClaim,
  onList,
  busy,
}: {
  pos: PositionView;
  onClaim: (p: PositionView, burn: boolean) => void;
  onList: (p: PositionView, price: string) => void;
  busy: boolean;
}) {
  const [price, setPrice] = useState("50");
  const now = Date.now();
  const ended = now >= pos.datum.endTime;
  const recoveryMs = pos.datum.recoveryTime - now;
  const recoveryPassed = recoveryMs <= 0;

  const userAssets = pos.datum.vesting.filter((v) => v.policyId !== POLICY);
  const status = ended ? (recoveryPassed ? "Complete" : "Claimable") : "Vesting";
  const statusColor = ended ? "var(--green)" : "var(--amber)";

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.75rem" }}>
        <span className="mono" style={{ color: "var(--text)" }}>
          {pos.positionId.slice(0, 12)}...
        </span>
        <span style={{
          padding: "0.2rem 0.6rem", borderRadius: 999,
          fontSize: "0.6875rem", fontWeight: 600,
          textTransform: "uppercase" as const, letterSpacing: "0.06em",
          fontFamily: "var(--mono)",
          background: `${statusColor}15`, color: statusColor,
        }}>
          {status}
        </span>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.8rem", marginBottom: "0.3rem" }}>
        <span style={{ color: "var(--text)" }}>Vesting progress</span>
        <span style={{ fontWeight: 600, color: pos.pctVested >= 1 ? "var(--green)" : "var(--text-h)" }}>
          {formatPct(pos.pctVested)}
        </span>
      </div>
      <div className="progress-track" style={{ marginBottom: "1rem" }}>
        <div className="progress-fill" style={{ width: formatPct(pos.pctVested) }} />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0.5rem", marginBottom: "0.75rem" }}>
        {userAssets.map((v, i) => {
          const total = Number(v.total);
          const vested = Math.floor(total * pos.pctVested);
          const remaining = total - vested;
          return (
            <div key={i}>
              <div className="data-tile">
                <span className="data-tile__label">Token</span>
                <span className="data-tile__value" style={{ fontSize: "0.85rem" }}>
                  {assetName(v.assetName)}
                </span>
              </div>
              <div className="data-tile" style={{ marginTop: "0.4rem" }}>
                <span className="data-tile__label">Vested</span>
                <span className="data-tile__value" style={{ fontSize: "0.85rem" }}>{vested.toLocaleString()}</span>
              </div>
              <div className="data-tile" style={{ marginTop: "0.4rem" }}>
                <span className="data-tile__label">Remaining</span>
                <span className="data-tile__value" style={{ fontSize: "0.85rem" }}>{remaining.toLocaleString()}</span>
              </div>
            </div>
          );
        })}
      </div>

      <div style={{ fontSize: "0.8rem", color: "var(--text)", marginBottom: "0.75rem", display: "flex", flexDirection: "column" as const, gap: "0.2rem" }}>
        <div>Vesting ends: {new Date(pos.datum.endTime).toLocaleDateString()}</div>
        <div>
          Recovery: {new Date(pos.datum.recoveryTime).toLocaleDateString()}
          {!recoveryPassed && <span style={{ color: "var(--text)" }}> ({formatCountdown(recoveryMs)})</span>}
          {recoveryPassed && <span style={{ color: "var(--red)", fontWeight: 500 }}> (passed)</span>}
        </div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap" as const, gap: "0.5rem", alignItems: "center" }}>
        <button className="pill-btn" disabled={busy} onClick={() => onClaim(pos, false)}>
          Claim
        </button>
        {ended && (
          <button className="pill-btn pill-btn--red" disabled={busy} onClick={() => onClaim(pos, true)}>
            Burn
          </button>
        )}
        <div style={{ display: "flex", gap: "0.25rem", alignItems: "center" }}>
          <input
            type="number"
            className="form-input"
            style={{ width: 80, padding: "0.35rem 0.5rem", fontSize: "0.8rem" }}
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="ADA"
            min="1"
          />
          <button className="pill-btn pill-btn--amber" disabled={busy} onClick={() => onList(pos, price)}>
            List
          </button>
        </div>
      </div>
    </div>
  );
}
