import { useState, useEffect, useCallback } from "react";
import {
  TxBuilder,
  mConStr0,
  mConStr1,
  spend,
  output,
  referenceInput,
} from "@meshsdk/core";
import {
  authorizationParts,
  vestingScriptAddress,
  type Credential,
} from "@contracts-library/meshjs";

import { useWallet } from "../ctx";
import { NETWORK, NETWORK_ID, DEPLOYMENT, EXPLORER_BASE } from "../config";
import {
  fetchAddressUtxos,
  chainTime,
  fetchSettingsDatum,
} from "../koios";
import {
  POLICY,
  marketScript,
  parsePlutusData,
  decodeDatum,
  decodeCredential,
  formatAda,
  formatPct,
  formatCountdown,
  assetName,
  lockName,
  type PlutusJson,
} from "../lib";

type ListingView = {
  positionId: string;
  price: bigint;
  sellerHash: string;
  utxo: any;
  keyNameHex: string;
  vestingEndTime: number | null;
  recoveryTime: number | null;
  pctVested: number | null;
  lockedAssets: string[];
};

export default function Market() {
  const { w, busy, setBusy, showToast } = useWallet();
  const [listings, setListings] = useState<ListingView[]>([]);
  const [loading, setLoading] = useState(false);
  const [feeBps, setFeeBps] = useState(100);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const settings = await fetchSettingsDatum(
        DEPLOYMENT.settings.address,
        DEPLOYMENT.settings.policyId + "73657474696e6773",
      );
      if (settings) setFeeBps(settings.feeBps);

      const mUtxos = await fetchAddressUtxos(DEPLOYMENT.market.address);
      const vestingAddr = vestingScriptAddress(NETWORK_ID);
      const now = Date.now();
      const views: ListingView[] = [];

      for (const u of mUtxos) {
        if (!u.output.plutusData) continue;
        try {
          const json = parsePlutusData(u.output.plutusData);
          const f = (json as PlutusJson).fields ?? [];
          const seller = decodeCredential(f[0]);
          const kNameHex = f[2]?.bytes ?? "";
          const price = BigInt(f[3]?.int ?? 0);
          if (!kNameHex || price <= 0n) continue;

          const pid = kNameHex.slice(2);
          const lUnit = POLICY + lockName(pid);

          let vestingEndTime: number | null = null;
          let recoveryTime: number | null = null;
          let pctVested: number | null = null;
          let lockedAssets: string[] = [];

          try {
            const vUtxos = await fetchAddressUtxos(vestingAddr, lUnit);
            const vUtxo = vUtxos.find(
              (v: any) =>
                v.output.plutusData &&
                v.output.amount.some((x: any) => x.unit === lUnit && BigInt(x.quantity) > 0n),
            );
            if (vUtxo?.output.plutusData) {
              const vJson = parsePlutusData(vUtxo.output.plutusData);
              const datum = decodeDatum(vJson);
              vestingEndTime = datum.endTime;
              recoveryTime = datum.recoveryTime;
              const elapsed = Math.max(0, now - datum.startTime);
              const duration = datum.endTime - datum.startTime;
              pctVested = duration > 0 ? Math.min(1, elapsed / duration) : 1;
              lockedAssets = datum.vesting
                .filter((v) => v.policyId !== POLICY)
                .map((v) => `${Number(v.total).toLocaleString()} ${assetName(v.assetName)}`);
            }
          } catch {}

          views.push({
            positionId: pid,
            price,
            sellerHash: seller.hash,
            utxo: u,
            keyNameHex: kNameHex,
            vestingEndTime,
            recoveryTime,
            pctVested,
            lockedAssets,
          });
        } catch {
          continue;
        }
      }
      setListings(views);
    } catch (e: any) {
      showToast("Failed to load market: " + e.message, "error");
    }
    setLoading(false);
  }, [showToast]);

  useEffect(() => { refresh(); }, [refresh]);

  const findSettingsUtxo = async () => {
    const unit = DEPLOYMENT.settings.policyId + "73657474696e6773";
    const utxos = await fetchAddressUtxos(DEPLOYMENT.settings.address, unit);
    const u = utxos.find((x) =>
      x.output.amount.some((a: any) => a.unit === unit && BigInt(a.quantity) > 0n),
    );
    if (!u) throw new Error("Settings UTxO not found");
    return u;
  };

  const handleBuy = async (listing: ListingView) => {
    if (!w) return showToast("Connect a wallet first", "error");
    setBusy(true);
    try {
      const mScript = marketScript();
      const settingsUtxo = await findSettingsUtxo();
      const fee = (listing.price * BigInt(feeBps)) / 10_000n;
      const tag = mConStr0([listing.utxo.input.txHash, listing.utxo.input.outputIndex]);

      const builder = new TxBuilder({
        network: NETWORK,
        fetcher: { fetchAddressUTxOs: fetchAddressUtxos } as any,
      });
      const built = await builder.build(
        [
          spend.plutus({
            utxo: listing.utxo,
            script: mScript,
            redeemer: { data: mConStr0([]) },
            label: "listing",
          }),
          referenceInput({ utxo: settingsUtxo, label: "settings" }),
          output({
            address: listing.utxo.output.address,
            value: { lovelace: listing.price + fee },
            datum: { type: "inline", data: tag },
            label: "sellerFee",
          }),
          output({
            address: w.address,
            value: { [POLICY + listing.keyNameHex]: 1n },
            label: "key",
          }),
        ],
        { payer: w.wallet },
      );
      await built.sign();
      await built.submit();
      showToast("Bought: " + built.txHash, "success");
      setTimeout(refresh, 20_000);
    } catch (e: any) {
      showToast("Buy failed: " + e.message, "error");
    }
    setBusy(false);
  };

  const handleCancel = async (listing: ListingView) => {
    if (!w) return;
    setBusy(true);
    try {
      const mScript = marketScript();
      const seller: Credential = { kind: "key", hash: listing.sellerHash };
      const builder = new TxBuilder({
        network: NETWORK,
        fetcher: { fetchAddressUTxOs: fetchAddressUtxos } as any,
      });
      const built = await builder.build(
        [
          spend.plutus({
            utxo: listing.utxo,
            script: mScript,
            redeemer: { data: mConStr1([]) },
            label: "listing",
          }),
          ...authorizationParts(seller, undefined),
        ],
        { payer: w.wallet },
      );
      await built.sign();
      await built.submit();
      showToast("Cancelled: " + built.txHash, "success");
      setTimeout(refresh, 20_000);
    } catch (e: any) {
      showToast("Cancel failed: " + e.message, "error");
    }
    setBusy(false);
  };

  return (
    <div className="page container">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1.5rem" }}>
        <h1 className="page-title" style={{ margin: 0 }}>Market</h1>
        <button className="pill-btn" onClick={refresh} disabled={busy || loading}>
          {loading ? "Loading..." : "Refresh"}
        </button>
      </div>

      {loading && (
        <div className="grid">
          {[1, 2, 3].map((i) => (
            <div key={i} className="card">
              <div className="skeleton" style={{ height: 20, width: "60%", marginBottom: 12 }} />
              <div className="skeleton" style={{ height: 24, width: "40%", marginBottom: 12 }} />
              <div className="skeleton" style={{ height: 60, marginBottom: 12 }} />
              <div className="skeleton" style={{ height: 36, width: "50%" }} />
            </div>
          ))}
        </div>
      )}

      {!loading && (
        <div className="grid">
          {listings.length === 0 ? (
            <p className="empty-state">No listings on the market.</p>
          ) : (
            listings.map((l) => (
              <ListingCard
                key={l.utxo.input.txHash + l.utxo.input.outputIndex}
                listing={l}
                feeBps={feeBps}
                isMine={!!w && l.sellerHash === w.pkh}
                onBuy={handleBuy}
                onCancel={handleCancel}
                busy={busy}
                connected={!!w}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
}

function ListingCard({
  listing,
  feeBps,
  isMine,
  onBuy,
  onCancel,
  busy,
  connected,
}: {
  listing: ListingView;
  feeBps: number;
  isMine: boolean;
  onBuy: (l: ListingView) => void;
  onCancel: (l: ListingView) => void;
  busy: boolean;
  connected: boolean;
}) {
  const [ackWarning, setAckWarning] = useState(false);
  const now = Date.now();
  const fee = (listing.price * BigInt(feeBps)) / 10_000n;
  const total = listing.price + fee;
  const recoveryPassed = listing.recoveryTime != null && listing.recoveryTime <= now;
  const recoveryMs = listing.recoveryTime != null ? listing.recoveryTime - now : null;

  const canBuy = connected && !isMine && !recoveryPassed && ackWarning;

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: "0.5rem" }}>
        <span className="mono" style={{ color: "var(--text)" }}>
          Key {listing.positionId.slice(0, 12)}...
        </span>
        {isMine && (
          <span style={{ fontSize: "0.7rem", fontWeight: 600, padding: "0.15rem 0.5rem", borderRadius: 999, background: "var(--amber)", color: "var(--green-deep)" }}>
            YOUR LISTING
          </span>
        )}
      </div>

      {/* Price breakdown */}
      <div style={{ marginBottom: "0.75rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.85rem" }}>
          <span>Price</span>
          <span style={{ fontWeight: 600, color: "var(--text-h)" }}>{formatAda(listing.price)}</span>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.85rem", color: "var(--text)" }}>
          <span>Fee ({(feeBps / 100).toFixed(1)}%)</span>
          <span>{formatAda(fee)}</span>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.95rem", fontWeight: 600, borderTop: "1px solid var(--border)", paddingTop: "0.35rem", marginTop: "0.35rem" }}>
          <span>Total</span>
          <span style={{ color: "var(--amber)" }}>{formatAda(total)}</span>
        </div>
      </div>

      {/* Vesting info */}
      {listing.pctVested != null && (
        <div style={{ marginBottom: "0.75rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.8rem", marginBottom: "0.25rem" }}>
            <span>Vesting progress</span>
            <span style={{ fontWeight: 500 }}>{formatPct(listing.pctVested)}</span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: formatPct(listing.pctVested) }} />
          </div>
        </div>
      )}

      {listing.lockedAssets.length > 0 && (
        <div style={{ fontSize: "0.8rem", color: "var(--text)", marginBottom: "0.5rem" }}>
          Locked: {listing.lockedAssets.join(", ")}
        </div>
      )}

      {listing.vestingEndTime && (
        <div style={{ fontSize: "0.8rem", color: "var(--text)", marginBottom: "0.5rem" }}>
          Vesting ends: {new Date(listing.vestingEndTime).toLocaleDateString()}
        </div>
      )}

      {/* Recovery warning */}
      {listing.recoveryTime != null && (
        <div className={recoveryPassed ? "recovery-warning" : "recovery-warning"} style={recoveryPassed ? { background: "#FDE8E8", borderColor: "var(--red)" } : {}}>
          <div className="recovery-warning__title" style={recoveryPassed ? { color: "var(--red)" } : {}}>
            {recoveryPassed ? "RECOVERY PERIOD ACTIVE" : "RECOVERY WARNING"}
          </div>
          <div className="recovery-warning__text" style={recoveryPassed ? { color: "#7A1B1B" } : {}}>
            {recoveryPassed
              ? "The original locker can cancel and reclaim the remaining tokens at any time. This listing cannot be safely purchased."
              : `The original locker can cancel and reclaim the remaining tokens after ${new Date(listing.recoveryTime).toLocaleString()} (${formatCountdown(recoveryMs!)} from now). After this date the position may be unrecoverable.`}
          </div>
        </div>
      )}

      {/* Buy acknowledgement */}
      {!isMine && !recoveryPassed && listing.recoveryTime != null && (
        <label style={{ display: "flex", gap: "0.5rem", alignItems: "flex-start", fontSize: "0.8rem", marginBottom: "0.75rem", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={ackWarning}
            onChange={(e) => setAckWarning(e.target.checked)}
            style={{ marginTop: 2 }}
            aria-label="Acknowledge recovery warning"
          />
          <span>I understand the recovery date and the risk that the locker may reclaim tokens after that date.</span>
        </label>
      )}

      {/* Actions */}
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        {isMine ? (
          <button className="pill-btn pill-btn--red" disabled={busy} onClick={() => onCancel(listing)}>
            Cancel Listing
          </button>
        ) : recoveryPassed ? (
          <button className="pill-btn" disabled title="Recovery period has passed">
            Unavailable
          </button>
        ) : (
          <button
            className="pill-btn pill-btn--amber"
            disabled={busy || !canBuy}
            onClick={() => onBuy(listing)}
            aria-label={`Buy key for ${formatAda(total)}`}
          >
            {connected ? "Buy Key" : "Connect wallet to buy"}
          </button>
        )}
        <a
          href={`${EXPLORER_BASE}/transaction/${listing.utxo.input.txHash}`}
          target="_blank"
          rel="noopener"
          className="pill-btn"
          style={{ textDecoration: "none" }}
        >
          Explorer
        </a>
      </div>
    </div>
  );
}
