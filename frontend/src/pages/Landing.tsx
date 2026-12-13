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
    a: "Marketplace transactions include a protocol fee (read from on-chain settings, currently 1%, hard-capped at 5% by the contract). Creating positions, claiming vested tokens, and burning completed positions are fee-free beyond standard Cardano transaction fees.",
  },
];

export default function Landing() {
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  return (
    <div>
      {/* Hero */}
      <section className="hero">
        <h1>
          Locked tokens shouldn't mean{" "}
          <span className="hero__amber">locked-in holders.</span>
        </h1>
        <p className="hero__sub">
          Tranche turns a vesting position into a Key you can claim with, or
          sell, while the tokens stay in the official vesting contract.
        </p>
        <div className="hero__nav">
          <Link to="/create" className="pill-btn pill-btn--lg" style={{ color: "#fff", background: "var(--amber)", borderColor: "var(--amber)" }}>
            Create Position
          </Link>
          <Link to="/market" className="pill-btn pill-btn--lg" style={{ color: "rgba(255,255,255,0.8)", borderColor: "rgba(255,255,255,0.2)" }}>
            Browse Market
          </Link>
        </div>
      </section>

      {/* Problem */}
      <section className="landing-section">
        <div className="container">
          <p className="eyebrow" style={{ textAlign: "center" }}>The Problem</p>
          <h2 className="section-title">Vesting locks more than tokens.</h2>
          <p className="section-text">
            Token vesting locks value for months or years. During that time,
            holders can't respond to market changes, fund new opportunities, or
            exit gracefully. The tokens exist — they're just unreachable.
          </p>
          <div className="cards-3">
            <div className="card">
              <h3 style={{ marginBottom: "0.5rem" }}>Illiquid positions</h3>
              <p style={{ fontSize: "0.875rem", lineHeight: 1.6 }}>
                Vested tokens trickle in, but the full position can't be moved or sold.
                Holders are stuck watching value they can't access.
              </p>
            </div>
            <div className="card">
              <h3 style={{ marginBottom: "0.5rem" }}>No price discovery</h3>
              <p style={{ fontSize: "0.875rem", lineHeight: 1.6 }}>
                Without a market, there's no way to value a vesting position.
                OTC deals are opaque and risky for both sides.
              </p>
            </div>
            <div className="card">
              <h3 style={{ marginBottom: "0.5rem" }}>Wrapped workarounds</h3>
              <p style={{ fontSize: "0.875rem", lineHeight: 1.6 }}>
                Wrapping tokens in a new contract adds smart-contract risk and breaks
                the original vesting guarantee.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="landing-section landing-section--dark">
        <div className="container">
          <p className="eyebrow eyebrow--light" style={{ textAlign: "center" }}>How It Works</p>
          <h2 className="section-title">Three steps. No wrapping.</h2>
          <div className="steps-grid">
            <div className="step-card">
              <div className="step-num">1</div>
              <div className="step-title" style={{ color: "#fff" }}>Create</div>
              <p className="step-desc">
                Lock tokens into a vesting schedule. A Lock token stays at the
                contract; a Key token goes to your wallet.
              </p>
            </div>
            <div className="step-card">
              <div className="step-num">2</div>
              <div className="step-title" style={{ color: "#fff" }}>Claim</div>
              <p className="step-desc">
                Present the Key to claim any tokens that have vested so far.
                Remaining tokens stay locked until their schedule completes.
              </p>
            </div>
            <div className="step-card">
              <div className="step-num">3</div>
              <div className="step-title" style={{ color: "#fff" }}>Trade</div>
              <p className="step-desc">
                List the Key on Tranche's on-chain market. Buyers get claiming
                rights; sellers get liquidity — no wrapped tokens needed.
              </p>
            </div>
          </div>

          <div className="proof-strip">
            <span className="proof-item">Plutus V3</span>
            <span className="proof-item">ContractsLibrary</span>
            <span className="proof-item">MeshJS v2</span>
            <span className="proof-item">Preprod live</span>
          </div>
        </div>
      </section>

      {/* Product mock */}
      <section className="landing-section">
        <div className="container">
          <p className="eyebrow" style={{ textAlign: "center" }}>Sample Workspace</p>
          <h2 className="section-title" style={{ marginBottom: "2.5rem" }}>Everything in one place.</h2>

          <div className="mock-wrap">
            {/* Position card */}
            <div className="mock-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: "0.75rem" }}>
                <span style={{ fontFamily: "var(--mono)", fontSize: "0.75rem", opacity: 0.5 }}>
                  Position {DEPLOYMENT.tranche.policyId.slice(0, 8)}...
                </span>
                <span style={{ fontSize: "0.8rem", color: "var(--amber)", fontWeight: 600 }}>72.4% vested</span>
              </div>
              <div className="progress-track" style={{ marginBottom: "1rem", background: "rgba(255,255,255,0.1)" }}>
                <div className="progress-fill" style={{ width: "72.4%" }} />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0.75rem" }}>
                <div className="data-tile">
                  <span className="data-tile__label" style={{ color: "rgba(255,255,255,0.4)" }}>Vested</span>
                  <span className="data-tile__value" style={{ color: "#fff" }}>724,000</span>
                </div>
                <div className="data-tile">
                  <span className="data-tile__label" style={{ color: "rgba(255,255,255,0.4)" }}>Remaining</span>
                  <span className="data-tile__value" style={{ color: "#fff" }}>276,000</span>
                </div>
                <div className="data-tile">
                  <span className="data-tile__label" style={{ color: "rgba(255,255,255,0.4)" }}>Claimable</span>
                  <span className="data-tile__value" style={{ color: "var(--amber)" }}>724,000</span>
                </div>
              </div>
            </div>

            {/* Listing card */}
            <div className="mock-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.5rem" }}>
                <span style={{ fontFamily: "var(--mono)", fontSize: "0.75rem", opacity: 0.5 }}>
                  Key 8a2f...c1d7
                </span>
                <span className="mock-pill mock-pill--amber">For Sale</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.875rem", marginBottom: "0.25rem" }}>
                <span style={{ opacity: 0.6 }}>Price</span>
                <span style={{ fontWeight: 600 }}>50.00 ADA</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.875rem" }}>
                <span style={{ opacity: 0.6 }}>+ Fee (1%)</span>
                <span style={{ opacity: 0.7 }}>0.50 ADA</span>
              </div>
            </div>
          </div>

          <p className="fee-line">
            <strong>1% fee</strong> on marketplace sales, hard-capped at 5% by the on-chain contract. Creating and claiming are free.
          </p>
        </div>
      </section>

      {/* FAQ */}
      <section className="landing-section">
        <div className="container">
          <p className="eyebrow" style={{ textAlign: "center" }}>FAQ</p>
          <h2 className="section-title" style={{ marginBottom: "2.5rem" }}>Common questions.</h2>
          <div className="faq-list">
            {FAQS.map((f, i) => (
              <div key={i} className="faq-item">
                <button className="faq-q" onClick={() => setOpenFaq(openFaq === i ? null : i)} aria-expanded={openFaq === i}>
                  {f.q}
                  <span className={`faq-arrow ${openFaq === i ? "faq-arrow--open" : ""}`}>&#9662;</span>
                </button>
                {openFaq === i && <p className="faq-a">{f.a}</p>}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="landing-section landing-section--dark" style={{ textAlign: "center" }}>
        <div className="container">
          <h2 className="section-title" style={{ marginBottom: "1.5rem" }}>Ready to try it?</h2>
          <Link to="/create" className="pill-btn pill-btn--lg" style={{ color: "var(--green-deep)", background: "var(--amber)", borderColor: "var(--amber)" }}>
            Launch App
          </Link>
          <div className="proof-strip" style={{ marginTop: "3rem" }}>
            <a href={`${EXPLORER_BASE}/token/${DEPLOYMENT.tranche.policyId}`} target="_blank" rel="noopener" className="proof-item" style={{ color: "rgba(255,255,255,0.4)" }}>
              Policy: {DEPLOYMENT.tranche.policyId.slice(0, 12)}...
            </a>
            <a href={`${EXPLORER_BASE}/address/${DEPLOYMENT.market.address}`} target="_blank" rel="noopener" className="proof-item" style={{ color: "rgba(255,255,255,0.4)" }}>
              Market: {DEPLOYMENT.market.address.slice(0, 16)}...
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
