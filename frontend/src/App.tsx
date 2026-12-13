import { BrowserRouter, Routes, Route, NavLink } from "react-router-dom";
import { BrowserWallet } from "@meshsdk/core";
import { useState, useEffect } from "react";

import { WalletProvider, useWallet } from "./ctx";
import { NETWORK } from "./config";
import Landing from "./pages/Landing";
import Create from "./pages/Create";
import Positions from "./pages/Positions";
import Market from "./pages/Market";

function Header() {
  const { w, connect, disconnect } = useWallet();
  const [wallets, setWallets] = useState<{ name: string; icon: string }[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setWallets(BrowserWallet.getInstalledWallets());
  }, []);

  return (
    <header className="site-header">
      <div className="header-inner">
        <NavLink to="/" className="wordmark" style={{ textDecoration: "none" }}>
          Tranche
        </NavLink>
        <nav className="header-nav">
          <NavLink to="/create">Create</NavLink>
          <NavLink to="/positions">Positions</NavLink>
          <NavLink to="/market">Market</NavLink>
        </nav>
        <div className="header-right">
          <span className="network-badge">{NETWORK}</span>
          {w ? (
            <button className="connected-pill" onClick={disconnect} title="Disconnect">
              <span className="connected-dot" />
              {w.address.slice(0, 10)}...{w.address.slice(-6)}
            </button>
          ) : (
            <div style={{ position: "relative" }}>
              <button className="pill-btn pill-btn--solid" onClick={() => setOpen(!open)}>
                Connect Wallet
              </button>
              {open && wallets.length > 0 && (
                <div style={{
                  position: "absolute", right: 0, top: "100%", marginTop: 4,
                  background: "#fff", border: "1px solid var(--border)", borderRadius: 10,
                  padding: "0.5rem", minWidth: 180, zIndex: 101,
                  boxShadow: "0 4px 16px rgba(0,0,0,0.08)",
                }}>
                  {wallets.map((wl) => (
                    <button
                      key={wl.name}
                      className="wallet-btn"
                      style={{ width: "100%", marginBottom: 4 }}
                      onClick={() => { connect(wl.name); setOpen(false); }}
                    >
                      {wl.icon && <img src={wl.icon} alt="" width={18} height={18} />}
                      {wl.name}
                    </button>
                  ))}
                </div>
              )}
              {open && wallets.length === 0 && (
                <div style={{
                  position: "absolute", right: 0, top: "100%", marginTop: 4,
                  background: "#fff", border: "1px solid var(--border)", borderRadius: 10,
                  padding: "1rem", minWidth: 200, zIndex: 101,
                  fontSize: "0.85rem", color: "var(--text)",
                }}>
                  No Cardano wallet detected. Install Nami, Eternl, or Lace.
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <WalletProvider>
        <Header />
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/create" element={<Create />} />
          <Route path="/positions" element={<Positions />} />
          <Route path="/market" element={<Market />} />
        </Routes>
      </WalletProvider>
    </BrowserRouter>
  );
}
