import { useState } from "react";
import { Link } from "react-router-dom";
import { DEPLOYMENT, EXPLORER_BASE } from "../config";

const FAQS = [
  {
    q: "What is a Tranche position?",
    a: "A Tranche position wraps a vesting schedule into two on-chain tokens: a Lock (held at the vesting contract) and a Key (held in your wallet). The Key controls who can claim vested tokens. Because the Key is a standard Cardano native token, it can be transferred or sold without touching the locked funds.",
  },
  {
    q: "How does the marketplace work?",
    a: "List your Key on the built-in market at any price. Buyers pay the listed price plus a small protocol fee. The Key transfers to the buyer, who can then claim any tokens that have vested. The locked tokens never leave the vesting contract during a sale.",
  },
  {
    q: "What is the recovery period?",
    a: "Every position has a recovery time set by the locker. After this time, the locker can reclaim the locked tokens. If you buy a Key on the market, always check the recovery date — if it has passed, the locker may cancel the position before you can claim.",
  },
  {
    q: "What fees does Tranche charge?",
    a: "Marketplace transactions include a protocol fee (read from on-chain settings). Creating positions, claiming vested tokens, and burning completed positions are fee-free beyond standard Cardano transaction fees.",
  },
];

export default function Landing() {
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  return (
    <div>
      {/* Hero */}
      <section className="hero">
        <h1 className="hero__headline">
          Locked tokens shouldn't mean locked-in holders.
        </h1>
        <p className="hero__sub">
          Tranche turns a vesting position into a Key you can claim with, or
          sell, while the tokens stay in the official vesting contract.
        </p>
        <div className="hero__nav">
          <Link to="/create" className="pill-btn pill-btn--amber" style={{ color: "#fff", background: "var(--amber)", borderColor: "var(--amber)" }}>
            Create Position
          </Link>
          <Link to="/market" className="pill-btn" style={{ color: "#fff", borderColor: "rgba(255,255,255,0.3)" }}>
            Browse Market
          </Link>
        </div>
      </section>

      {/* Problem */}
      <section className="landing-section">
        <div className="container">
          <h2 className="section-title">The Problem</h2>
          <p className="section-text">
            Token vesting locks value for months or years. During that time,
            holders can't respond to market changes, fund new opportunities, or
            exit gracefully. The tokens exist — they're just unreachable.
          </p>
        </div>
      </section>

      {/* How it works */}
      <section className="landing-section landing-section--dark">
        <div className="container">
          <h2 className="section-title">How It Works</h2>
          <div className="steps-grid">
            <div className="step-card">
              <div className="step-num">1</div>
              <div className="step-title">Create</div>
              <p className="step-desc">
                Lock tokens into a vesting schedule. A Lock token stays at the
                contract; a Key token goes to your wallet.
              </p>
            </div>
            <div className="step-card">
              <div className="step-num">2</div>
              <div className="step-title">Claim</div>
              <p className="step-desc">
                Present the Key to claim any tokens that have vested so far.
                Remaining tokens stay locked until their schedule completes.
              </p>
            </div>
            <div className="step-card">
              <div className="step-num">3</div>
              <div className="step-title">Trade</div>
              <p className="step-desc">
                List the Key on Tranche's on-chain market. Buyers get claiming
                rights; sellers get liquidity — no wrapped tokens needed.
              </p>
            </div>
          </div>

          <div className="proof-strip">
            <span className="proof-item">Plutus V3</span>
            <span className="proof-item">ContractsLibrary</span>
            <span className="proof-item">MeshJS</span>
            <span className="proof-item">Preprod live</span>
          </div>
        </div>
      </section>

      {/* Product mock */}
      <section className="landing-section">
        <div className="container">
          <div className="mock-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: "0.75rem" }}>
              <span style={{ fontFamily: "var(--mono)", fontSize: "0.8rem", color: "var(--text)" }}>
                Position {DEPLOYMENT.tranche.policyId.slice(0, 8)}...
              </span>
              <span style={{ fontSize: "0.75rem", color: "var(--green)", fontWeight: 600 }}>72.4% vested</span>
            </div>
            <div className="progress-track" style={{ marginBottom: "1rem" }}>
              <div className="progress-fill" style={{ width: "72.4%" }} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0.75rem" }}>
              <div className="data-tile">
                <span className="data-tile__label">Vested</span>
                <span className="data-tile__value">724,000</span>
              </div>
              <div className="data-tile">
                <span className="data-tile__label">Remaining</span>
                <span className="data-tile__value">276,000</span>
              </div>
              <div className="data-tile">
                <span className="data-tile__label">Claimable</span>
                <span className="data-tile__value" style={{ color: "var(--green)" }}>724,000</span>
              </div>
            </div>
          </div>
          <p className="fee-line">
            Marketplace fee: <strong>read from on-chain settings</strong>. Creating and claiming are free (Cardano tx fees only).
          </p>
        </div>
      </section>

      {/* FAQ */}
      <section className="landing-section">
        <div className="container">
          <h2 className="section-title">FAQ</h2>
          <div className="faq-list">
            {FAQS.map((f, i) => (
              <div key={i} className="faq-item">
                <button className="faq-q" onClick={() => setOpenFaq(openFaq === i ? null : i)}>
                  {f.q}
                  <span className={`faq-arrow ${openFaq === i ? "faq-arrow--open" : ""}`}>
                    &#9662;
                  </span>
                </button>
                {openFaq === i && <p className="faq-a">{f.a}</p>}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer style={{ textAlign: "center", padding: "2rem 1rem", fontSize: "0.8rem", color: "var(--text)" }}>
        <a href={`${EXPLORER_BASE}/token/${DEPLOYMENT.tranche.policyId}`} target="_blank" rel="noopener">
          View policy on Cardanoscan
        </a>
      </footer>
    </div>
  );
}
