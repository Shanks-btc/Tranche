import { useState, useEffect, useCallback } from "react";
import {
  BrowserWallet,
  deserializeAddress,
  deserializeDatum,
  TxBuilder,
  applyParamsToScript,
  builtinByteString,
  integer,
  mConStr0,
  mConStr1,
  spend,
  mint,
  output,
  referenceInput,
  type UTxO,
  type PlutusScript,
} from "@meshsdk/core";
import {
  claimParts,
  authorizationParts,
  credentialToData,
  addressToData,
  vestingScriptAddress,
  type VestingDatum,
  type Credential,
} from "@contracts-library/meshjs";

import { DEPLOYMENT, NETWORK, NETWORK_ID } from "./config";
import { fetchAddressUtxos, chainTime as koiosChainTime } from "./koios";
import "./App.css";

import blueprintJson from "@blueprint/plutus.json" with { type: "json" };

const POLICY = DEPLOYMENT.tranche.policyId;
const GAP_MS = DEPLOYMENT.tranche.gapMs;
const VESTING_HASH = "22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1";

function lockName(pid: string) { return "00" + pid; }
function keyName(pid: string) { return "01" + pid; }

function trancheScript(): PlutusScript {
  const compiled = (blueprintJson as any).validators.find(
    (v: any) => v.title.endsWith("tranche.mint"),
  )!.compiledCode;
  return {
    code: applyParamsToScript(
      compiled,
      [builtinByteString(VESTING_HASH), integer(GAP_MS)],
      "JSON",
    ),
    version: "V3",
  };
}

function marketScript(): PlutusScript {
  const compiled = (blueprintJson as any).validators.find(
    (v: any) => v.title.endsWith("market.market.spend"),
  )!.compiledCode;
  const p = DEPLOYMENT.market.params;
  return {
    code: applyParamsToScript(
      compiled,
      [
        builtinByteString(p.tranchePolicy),
        builtinByteString(p.settingsPolicy),
        builtinByteString(p.settingsName),
        integer(p.maxFeeBps),
      ],
      "JSON",
    ),
    version: "V3",
  };
}

type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  int?: number | bigint;
  bytes?: string;
  list?: PlutusJson[];
};

function decodeCredential(v: PlutusJson | undefined): Credential {
  const idx = Number(v?.constructor ?? 0);
  const hash = v?.fields?.[0]?.bytes ?? "";
  return idx === 0 ? { kind: "key", hash } : { kind: "script", hash };
}

function decodeDatum(json: PlutusJson): VestingDatum {
  const f = json.fields ?? [];
  return {
    beneficiary: decodeCredential(f[0]),
    locker: decodeCredential(f[1]),
    vesting: (f[2]?.list ?? f[2]?.fields ?? []).map((v) => {
      const vf = v.fields ?? [];
      return {
        policyId: vf[0]?.bytes ?? "",
        assetName: vf[1]?.bytes ?? "",
        total: BigInt(vf[2]?.int ?? 0),
      };
    }),
    startTime: Number(f[3]?.int ?? 0),
    endTime: Number(f[4]?.int ?? 0),
    recoveryTime: Number(f[5]?.int ?? 0),
  };
}

function parsePlutusData(raw: string): PlutusJson {
  if (raw.startsWith("{") || raw.startsWith("[")) return JSON.parse(raw);
  return (deserializeDatum as any)(raw) as PlutusJson;
}

type PositionView = {
  positionId: string;
  keyUnit: string;
  lockUnit: string;
  datum: VestingDatum;
  vestingUtxo: UTxO;
  keyUtxo: UTxO;
  pctVested: number;
};

type ListingView = {
  positionId: string;
  price: bigint;
  sellerHash: string;
  utxo: UTxO;
  keyNameHex: string;
};

function formatAda(lovelace: bigint): string {
  return (Number(lovelace) / 1_000_000).toFixed(2) + " ADA";
}

function formatPct(n: number): string {
  return Math.min(100, Math.max(0, n * 100)).toFixed(1) + "%";
}

function WalletSelector({
  onConnect,
}: {
  onConnect: (w: BrowserWallet, addr: string, pkh: string) => void;
}) {
  const [wallets, setWallets] = useState<{ name: string; icon: string }[]>([]);
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    setWallets(BrowserWallet.getInstalledWallets());
  }, []);

  const connect = async (name: string) => {
    setConnecting(true);
    try {
      const w = await BrowserWallet.enable(name);
      const addrs = await w.getUsedAddresses();
      const addr = addrs[0] ?? (await w.getChangeAddress());
      const { pubKeyHash } = deserializeAddress(addr);
      onConnect(w, addr, pubKeyHash);
    } catch (e: any) {
      alert("Failed to connect: " + e.message);
    }
    setConnecting(false);
  };

  if (wallets.length === 0) {
    return <p>No Cardano wallet detected. Install Nami, Eternl, or Lace.</p>;
  }

  return (
    <div className="wallet-buttons">
      {wallets.map((w) => (
        <button
          key={w.name}
          disabled={connecting}
          onClick={() => connect(w.name)}
          className="wallet-btn"
        >
          {w.icon && <img src={w.icon} alt="" width={20} height={20} />}
          {w.name}
        </button>
      ))}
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

  return (
    <div className="card">
      <h3>Position {pos.positionId.slice(0, 12)}...</h3>
      <div className="progress-bar">
        <div className="progress-fill" style={{ width: formatPct(pos.pctVested) }} />
      </div>
      <p>{formatPct(pos.pctVested)} vested</p>
      <p className="meta">
        {pos.datum.vesting
          .filter((v) => v.policyId !== POLICY)
          .map((v) => {
            const name = v.assetName
              ? Buffer.from(v.assetName, "hex").toString()
              : "lovelace";
            return `${v.total.toString()} ${name}`;
          })
          .join(", ")}
      </p>
      <p className="meta">End: {new Date(pos.datum.endTime).toLocaleString()}</p>
      <div className="actions">
        <button disabled={busy} onClick={() => onClaim(pos, false)}>Claim</button>
        {ended && (
          <button disabled={busy} onClick={() => onClaim(pos, true)}>Burn</button>
        )}
        <div className="list-row">
          <input
            type="number"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="ADA"
            min="1"
          />
          <button disabled={busy} onClick={() => onList(pos, price)}>List</button>
        </div>
      </div>
    </div>
  );
}

function ListingCard({
  listing,
  isMine,
  onBuy,
  onCancel,
  busy,
}: {
  listing: ListingView;
  isMine: boolean;
  onBuy: (l: ListingView) => void;
  onCancel: (l: ListingView) => void;
  busy: boolean;
}) {
  return (
    <div className="card">
      <h3>Key {listing.positionId.slice(0, 12)}...</h3>
      <p className="price">{formatAda(listing.price)}</p>
      <div className="actions">
        {isMine ? (
          <button disabled={busy} onClick={() => onCancel(listing)}>Cancel</button>
        ) : (
          <button disabled={busy} onClick={() => onBuy(listing)}>Buy</button>
        )}
      </div>
    </div>
  );
}

export default function App() {
  const [wallet, setWallet] = useState<BrowserWallet | null>(null);
  const [address, setAddress] = useState("");
  const [pkh, setPkh] = useState("");
  const [tab, setTab] = useState<"positions" | "market">("positions");
  const [positions, setPositions] = useState<PositionView[]>([]);
  const [listingsData, setListingsData] = useState<ListingView[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  const handleConnect = (w: BrowserWallet, addr: string, pk: string) => {
    setWallet(w);
    setAddress(addr);
    setPkh(pk);
  };

  const refresh = useCallback(async () => {
    if (!address) return;
    try {
      const vestingAddr = vestingScriptAddress(NETWORK_ID);
      const now = Date.now();

      const utxos = await fetchAddressUtxos(address);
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
                v.output.amount.some(
                  (x) => x.unit === lUnit && BigInt(x.quantity) > 0n,
                ),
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

      const mUtxos = await fetchAddressUtxos(DEPLOYMENT.market.address);
      const listViews: ListingView[] = [];
      for (const u of mUtxos) {
        if (!u.output.plutusData) continue;
        try {
          const json = parsePlutusData(u.output.plutusData);
          const f = (json as PlutusJson).fields ?? [];
          const seller = decodeCredential(f[0]);
          const kNameHex = f[2]?.bytes ?? "";
          const price = BigInt(f[3]?.int ?? 0);
          if (!kNameHex || price <= 0n) continue;
          listViews.push({
            positionId: kNameHex.slice(2),
            price,
            sellerHash: seller.hash,
            utxo: u,
            keyNameHex: kNameHex,
          });
        } catch {
          continue;
        }
      }
      setListingsData(listViews);
    } catch (e: any) {
      setStatus("Refresh failed: " + e.message);
    }
  }, [address]);

  useEffect(() => {
    if (address) refresh();
  }, [address, refresh]);

  const handleClaim = async (pos: PositionView, burn: boolean) => {
    if (!wallet) return;
    setBusy(true);
    setStatus("Building claim...");
    try {
      const now = await koiosChainTime();
      const tScript = trancheScript();
      const builder = new TxBuilder({ network: NETWORK, fetcher: { fetchAddressUTxOs: fetchAddressUtxos } as any });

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

      const built = await builder.build(parts, { payer: wallet });
      await built.sign();
      await built.submit();
      setStatus(`Claim submitted: ${built.txHash}`);
      setTimeout(refresh, 20_000);
    } catch (e: any) {
      setStatus("Claim failed: " + e.message);
    }
    setBusy(false);
  };

  const handleList = async (pos: PositionView, priceAda: string) => {
    if (!wallet) return;
    setBusy(true);
    setStatus("Listing...");
    try {
      const kName = keyName(pos.positionId);
      const price = BigInt(Math.round(Number(priceAda) * 1_000_000));

      const listing = mConStr0([
        credentialToData({ kind: "key", hash: pkh }),
        addressToData(address),
        kName,
        price,
      ]);

      const builder = new TxBuilder({ network: NETWORK, fetcher: { fetchAddressUTxOs: fetchAddressUtxos } as any });
      const built = await builder.build(
        [
          spend.pubKey({ utxo: pos.keyUtxo }),
          output({
            address: DEPLOYMENT.market.address,
            value: { [POLICY + kName]: 1n },
            datum: { type: "inline", data: listing },
          }),
        ],
        { payer: wallet },
      );
      await built.sign();
      await built.submit();
      setStatus(`Listed: ${built.txHash}`);
      setTimeout(refresh, 20_000);
    } catch (e: any) {
      setStatus("List failed: " + e.message);
    }
    setBusy(false);
  };

  const handleBuy = async (listing: ListingView) => {
    if (!wallet) return;
    setBusy(true);
    setStatus("Building buy tx...");
    try {
      const mScript = marketScript();
      const settingsUtxo = await findSettingsUtxo();
      const feeBps = 100;
      const fee = (listing.price * BigInt(feeBps)) / 10_000n;
      const tag = mConStr0([listing.utxo.input.txHash, listing.utxo.input.outputIndex]);

      const builder = new TxBuilder({ network: NETWORK, fetcher: { fetchAddressUTxOs: fetchAddressUtxos } as any });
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
            address,
            value: { [POLICY + listing.keyNameHex]: 1n },
            label: "key",
          }),
        ],
        { payer: wallet },
      );
      await built.sign();
      await built.submit();
      setStatus(`Bought: ${built.txHash}`);
      setTimeout(refresh, 20_000);
    } catch (e: any) {
      setStatus("Buy failed: " + e.message);
    }
    setBusy(false);
  };

  const handleCancel = async (listing: ListingView) => {
    if (!wallet) return;
    setBusy(true);
    setStatus("Cancelling...");
    try {
      const mScript = marketScript();
      const seller: Credential = { kind: "key", hash: listing.sellerHash };

      const builder = new TxBuilder({ network: NETWORK, fetcher: { fetchAddressUTxOs: fetchAddressUtxos } as any });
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
        { payer: wallet },
      );
      await built.sign();
      await built.submit();
      setStatus(`Cancelled: ${built.txHash}`);
      setTimeout(refresh, 20_000);
    } catch (e: any) {
      setStatus("Cancel failed: " + e.message);
    }
    setBusy(false);
  };

  return (
    <div className="app">
      <header>
        <h1>Tranche</h1>
        <p className="subtitle">Transferable vesting on Cardano</p>
        <div className="wallet-area">
          {wallet ? (
            <div className="connected">
              <span className="dot" />
              {address.slice(0, 12)}...{address.slice(-8)}
            </div>
          ) : (
            <WalletSelector onConnect={handleConnect} />
          )}
        </div>
      </header>

      {wallet && (
        <>
          <nav className="tabs">
            <button
              className={tab === "positions" ? "active" : ""}
              onClick={() => setTab("positions")}
            >
              My Positions
            </button>
            <button
              className={tab === "market" ? "active" : ""}
              onClick={() => setTab("market")}
            >
              Market
            </button>
            <button onClick={refresh} disabled={busy}>Refresh</button>
          </nav>

          {status && <p className="status">{status}</p>}

          {tab === "positions" && (
            <section className="grid">
              {positions.length === 0 ? (
                <p className="empty">No positions found. Keys appear after creating or buying a vesting position.</p>
              ) : (
                positions.map((p) => (
                  <PositionCard
                    key={p.positionId}
                    pos={p}
                    onClaim={handleClaim}
                    onList={handleList}
                    busy={busy}
                  />
                ))
              )}
            </section>
          )}

          {tab === "market" && (
            <section className="grid">
              {listingsData.length === 0 ? (
                <p className="empty">No listings on the market.</p>
              ) : (
                listingsData.map((l) => (
                  <ListingCard
                    key={l.utxo.input.txHash + l.utxo.input.outputIndex}
                    listing={l}
                    isMine={l.sellerHash === pkh}
                    onBuy={handleBuy}
                    onCancel={handleCancel}
                    busy={busy}
                  />
                ))
              )}
            </section>
          )}
        </>
      )}

      {!wallet && (
        <section className="connect-prompt">
          <p>Connect a Cardano wallet to get started.</p>
        </section>
      )}
    </div>
  );
}
