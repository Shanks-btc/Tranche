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
import { NETWORK, NETWORK_ID, DEPLOYMENT } from "../config";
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

const EXPLORER = "https://preprod.cexplorer.io";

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
  const [error, setError] = useState("");
  const [feeBps, setFeeBps] = useState(100);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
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
      setError(e.message ?? "Failed to load market");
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
      const hash = built.txHash ?? "";
      showToast("Purchase successful!", "success");
      if (hash) showToast(`Tx: ${hash.slice(0, 16)}...`, "info");
      setTimeout(refresh, 20_000);
    } catch (e: any) {
      const msg = e.message ?? String(e);
      const readable = msg.includes("user declined") ? "Transaction cancelled" : msg.length > 100 ? msg.slice(0, 100) + "..." : msg;
      showToast("Buy failed: " + readable, "error");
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
      showToast("Listing cancelled", "success");
      setTimeout(refresh, 20_000);
    } catch (e: any) {
      const msg = e.message ?? String(e);
      showToast("Cancel failed: " + (msg.length > 100 ? msg.slice(0, 100) + "..." : msg), "error");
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

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.5rem" }}>
        <h1 className="page-title" style={{ margin: 0 }}>Market</h1>
        <button className="pill-btn" onClick={refresh} disabled={busy || loading}>
          {loading ? "Loading..." : "Refresh"}
        </button>
      </div>
      <p style={{ fontSize: "0.85rem", color: "var(--text)", marginBottom: "1.5rem" }}>
        Buy Key NFTs to claim vested tokens. Fee: {(feeBps / 100).toFixed(1)}% (hard cap 5%).
      </p>

      {loading && (
        <div className="grid">
          {[1, 2, 3].map((i) => (
            <div key={i} className="card">
              <div className="skeleton" style={{ height: 20, width: "60%", marginBottom: 12 }} />
              <div className="skeleton" style={{ height: 24, width: "40%", marginBottom: 12 }} />
              <div className="skeleton" style={{ height: 6, marginBottom: 12 }} />
              <div className="skeleton" style={{ height: 60, marginBottom: 12 }} />
              <div className="skeleton" style={{ height: 36, width: "50%" }} />
            </div>
          ))}
        </div>
      )}

      {!loading && error && (
        <div className="card" style={{ textAlign: "center", padding: "2rem", borderColor: "var(--red)" }}>
          <p style={{ color: "var(--red)", fontWeight: 500 }}>Failed to load market</p>
          <p style={{ fontSize: "0.85rem", color: "var(--text)", marginTop: "0.5rem" }}>{error}</p>
          <button className="pill-btn" style={{ marginTop: "1rem" }} onClick={refresh}>Retry</button>
        </div>
      )}

      {!loading && !error && (
        <div className="grid">
          {listings.length === 0 ? (
            <div className="empty-state">
              <p style={{ fontSize: "1.1rem", fontWeight: 500, marginBottom: "0.5rem" }}>No listings</p>
              <p>When Key NFTs are listed for sale, they appear here.</p>
            </div>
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
  const recoverySoon = recoveryMs != null && recoveryMs > 0 && recoveryMs < 7 * 86_400_000;

  const canBuy = connected && !isMine && !recoveryPassed && ackWarning;

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.75rem" }}>
        <span className="mono" style={{ color: "var(--text)" }}>
          Key {listing.positionId.slice(0, 12)}...
        </span>
        <div style={{ display: "flex", gap: "0.35rem" }}>
          {isMine && (
            <span style={{
              fontSize: "0.6875rem", fontWeight: 600, padding: "0.2rem 0.6rem",
              borderRadius: 999, background: "rgba(229,164,75,0.12)", color: "var(--amber)",
              fontFamily: "var(--mono)", textTransform: "uppercase" as const, letterSpacing: "0.06em",
            }}>
              Yours
            </span>
          )}
          {recoveryPassed ? (
            <span style={{
              fontSize: "0.6875rem", fontWeight: 600, padding: "0.2rem 0.6rem",
              borderRadius: 999, background: "rgba(192,57,43,0.1)", color: "var(--red)",
              fontFamily: "var(--mono)", textTransform: "uppercase" as const, letterSpacing: "0.06em",
            }}>
              Recovery active
            </span>
          ) : recoverySoon ? (
            <span style={{
              fontSize: "0.6875rem", fontWeight: 600, padding: "0.2rem 0.6rem",
              borderRadius: 999, background: "rgba(229,164,75,0.12)", color: "var(--amber)",
              fontFamily: "var(--mono)", textTransform: "uppercase" as const, letterSpacing: "0.06em",
            }}>
              Recovery soon
            </span>
          ) : null}
        </div>
      </div>

      {/* Price breakdown */}
      <div style={{ marginBottom: "0.75rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.85rem" }}>
          <span style={{ color: "var(--text)" }}>Price</span>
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
            <span style={{ color: "var(--text)" }}>Vesting progress</span>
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
        <div className={`recovery-warning ${recoveryPassed ? "recovery-warning--danger" : ""}`}>
          <div className="recovery-warning__title">
            {recoveryPassed ? "RECOVERY PERIOD ACTIVE" : "RECOVERY WARNING"}
          </div>
          <div className="recovery-warning__text">
            {recoveryPassed
              ? "The original locker can cancel and reclaim the remaining tokens at any time. This listing cannot be safely purchased."
              : `The original locker can reclaim tokens after ${new Date(listing.recoveryTime).toLocaleString()} (${formatCountdown(recoveryMs!)} from now).`}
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
            style={{ marginTop: 2, flexShrink: 0 }}
            aria-label="Acknowledge recovery warning"
          />
          <span>I understand the recovery date and the risk that the locker may reclaim tokens after that date.</span>
        </label>
      )}

      {/* Actions */}
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" as const }}>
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
            {connected ? "Buy Key" : "Connect wallet"}
          </button>
        )}
        <a
          href={`${EXPLORER}/tx/${listing.utxo.input.txHash}`}
          target="_blank"
          rel="noopener"
          className="pill-btn"
          style={{ textDecoration: "none" }}
        >
          Explorer &rarr;
        </a>
      </div>
    </div>
  );
}
