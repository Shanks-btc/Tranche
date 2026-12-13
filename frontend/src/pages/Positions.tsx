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
import { NETWORK, NETWORK_ID, DEPLOYMENT, EXPLORER_BASE } from "../config";
import { fetchAddressUtxos, chainTime } from "../koios";
import {
  POLICY,
  trancheScript, lockName, keyName,
  parsePlutusData, decodeDatum,
  formatAda, formatPct, formatCountdown, assetName,
  type PlutusJson,
} from "../lib";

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

  const refresh = useCallback(async () => {
    if (!w) return;
    setLoading(true);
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
      showToast(`${burn ? "Burned" : "Claimed"}: ${built.txHash}`, "success");
      setTimeout(refresh, 20_000);
    } catch (e: any) {
      showToast(`${burn ? "Burn" : "Claim"} failed: ` + e.message, "error");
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
      showToast("Listed: " + built.txHash, "success");
      setTimeout(refresh, 20_000);
    } catch (e: any) {
      showToast("List failed: " + e.message, "error");
    }
    setBusy(false);
  };

  return (
    <div className="page container">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1.5rem" }}>
        <h1 className="page-title" style={{ margin: 0 }}>My Positions</h1>
        <button className="pill-btn" onClick={refresh} disabled={busy || loading}>
          {loading ? "Loading..." : "Refresh"}
        </button>
      </div>

      {!w && (
        <div className="card" style={{ textAlign: "center", padding: "3rem" }}>
          Connect a wallet to see your positions.
        </div>
      )}

      {w && loading && (
        <div className="grid">
          {[1, 2].map((i) => (
            <div key={i} className="card">
              <div className="skeleton" style={{ height: 20, width: "60%", marginBottom: 12 }} />
              <div className="skeleton" style={{ height: 6, marginBottom: 12 }} />
              <div className="skeleton" style={{ height: 16, width: "40%", marginBottom: 8 }} />
              <div className="skeleton" style={{ height: 16, width: "50%" }} />
            </div>
          ))}
        </div>
      )}

      {w && !loading && (
        <div className="grid">
          {positions.length === 0 ? (
            <p className="empty-state">
              No positions found. Keys appear after creating or buying a vesting position.
            </p>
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

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: "0.5rem" }}>
        <span className="mono" style={{ color: "var(--text)" }}>
          {pos.positionId.slice(0, 12)}...
        </span>
        <span style={{ fontSize: "0.85rem", fontWeight: 600, color: pos.pctVested >= 1 ? "var(--green)" : "var(--text-h)" }}>
          {formatPct(pos.pctVested)}
        </span>
      </div>

      <div className="progress-track" style={{ marginBottom: "0.75rem" }}>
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
                <span className="data-tile__label">Vested</span>
                <span className="data-tile__value">{vested.toLocaleString()}</span>
              </div>
              <div className="data-tile" style={{ marginTop: "0.4rem" }}>
                <span className="data-tile__label">Remaining</span>
                <span className="data-tile__value">{remaining.toLocaleString()}</span>
              </div>
              <div className="data-tile" style={{ marginTop: "0.4rem" }}>
                <span className="data-tile__label">Asset</span>
                <span className="data-tile__value" style={{ fontSize: "0.8rem" }}>
                  {assetName(v.assetName)}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <div style={{ fontSize: "0.8rem", color: "var(--text)", marginBottom: "0.5rem" }}>
        <div>End: {new Date(pos.datum.endTime).toLocaleDateString()}</div>
        <div>
          Recovery: {new Date(pos.datum.recoveryTime).toLocaleDateString()}
          {!recoveryPassed && <span> ({formatCountdown(recoveryMs)})</span>}
          {recoveryPassed && <span style={{ color: "var(--red)" }}> (passed)</span>}
        </div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.75rem" }}>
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
