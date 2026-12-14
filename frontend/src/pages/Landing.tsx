import { useState } from "react";
import { Link } from "react-router-dom";
import { DEPLOYMENT } from "../config";

const EXPLORER = "https://preprod.cexplorer.io";

const TX_IDS = DEPLOYMENT.txIds as unknown as Record<string, string>;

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
  {
    q: "Is the vesting contract audited?",
    a: "Tranche uses the unmodified ContractsLibrary linear_vesting validator, an open-source community standard. The marketplace validator is a new addition built for this hackathon. All validators run on Plutus V3 and are tested against Yaci DevKit with 142 on-chain checks.",
  },
];

function HeroBg() {
  return (
    <div className="hero__bg">
      <svg viewBox="0 0 1440 900" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="bg1" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#16503F" stopOpacity="0.3" />
            <stop offset="100%" stopColor="#0E2F26" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="glow" x1="0.5" y1="0" x2="0.5" y2="1">
            <stop offset="0%" stopColor="#E5A44B" stopOpacity="0.06" />
            <stop offset="100%" stopColor="#E5A44B" stopOpacity="0" />
          </linearGradient>
        </defs>
        <rect width="1440" height="900" fill="url(#bg1)" />
        <ellipse cx="720" cy="200" rx="600" ry="300" fill="url(#glow)" />
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <path
            key={i}
            d={`M ${-100 + i * 50} ${700 - i * 80} Q ${360 + i * 60} ${200 + i * 30}, ${720} ${300 - i * 20} T ${1540 + i * 50} ${700 - i * 80}`}
            fill="none"
            stroke="rgba(229,164,75,0.04)"
            strokeWidth={1.5 + i * 0.3}
          />
        ))}
        {[0, 1, 2, 3].map((i) => (
          <line
            key={`h${i}`}
            x1="0"
            y1={200 + i * 180}
            x2="1440"
            y2={200 + i * 180}
            stroke="rgba(255,255,255,0.015)"
            strokeWidth="1"
          />
        ))}
        {[0, 1, 2, 3, 4, 5, 6].map((i) => {
          const y = 400 + i * 60;
          return (
            <rect
              key={`s${i}`}
              x={200 + i * 150}
              y={y}
              width={80 + i * 20}
              height="4"
              rx="2"
              fill={`rgba(229,164,75,${0.03 + i * 0.005})`}
            />
          );
        })}
      </svg>
      <div className="hero__vignette" />
      <div className="hero__grain" />
    </div>
  );
}

function PositionMockup() {
  return (
    <div className="hero-mockup__card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}>
        <div>
          <span className="eyebrow" style={{ marginBottom: "0.25rem", display: "block", fontSize: "0.6rem" }}>SAMPLE POSITION</span>
          <span style={{ fontWeight: 600, fontSize: "1.1rem", color: "var(--text-h)" }}>1,000,000 DEMO</span>
        </div>
        <span style={{
          padding: "0.25rem 0.75rem", borderRadius: 999, fontSize: "0.6875rem",
          fontWeight: 600, background: "rgba(22,80,63,0.08)", color: "var(--green)",
          textTransform: "uppercase", letterSpacing: "0.06em",
          fontFamily: "var(--mono)",
        }}>
          Vesting
        </span>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.75rem", marginBottom: "0.4rem" }}>
        <span style={{ color: "var(--text)" }}>72.4% vested</span>
        <span style={{ color: "var(--amber)", fontWeight: 600 }}>724,000 claimable</span>
      </div>
      <div className="progress-track" style={{ marginBottom: "1.25rem" }}>
        <div className="progress-fill" style={{ width: "72.4%" }} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0.75rem" }}>
        <div className="data-tile">
          <span className="data-tile__label">Total Locked</span>
          <span className="data-tile__value" style={{ fontSize: "0.95rem" }}>1,000,000</span>
        </div>
        <div className="data-tile">
          <span className="data-tile__label">Remaining</span>
          <span className="data-tile__value" style={{ fontSize: "0.95rem" }}>276,000</span>
        </div>
        <div className="data-tile">
          <span className="data-tile__label">Duration</span>
          <span className="data-tile__value" style={{ fontSize: "0.95rem" }}>90 days</span>
        </div>
      </div>
      <p style={{ fontSize: "0.65rem", color: "var(--text)", marginTop: "0.75rem", fontStyle: "italic", textAlign: "center" }}>
        Sample data for illustration only
      </p>
    </div>
  );
}

function ProofStrip() {
  const policyId = DEPLOYMENT.tranche.policyId;
  const marketAddr = DEPLOYMENT.market.address;
  const settingsAddr = DEPLOYMENT.settings.address;

  const proofs: { label: string; hash: string; url: string }[] = [
    { label: "Policy", hash: policyId, url: `${EXPLORER}/policy/${policyId}` },
    { label: "Market", hash: marketAddr, url: `${EXPLORER}/address/${marketAddr}` },
    { label: "Settings", hash: settingsAddr, url: `${EXPLORER}/address/${settingsAddr}` },
    { label: "Deploy tx", hash: TX_IDS.deploy, url: `${EXPLORER}/tx/${TX_IDS.deploy}` },
    { label: "Create tx", hash: TX_IDS.create, url: `${EXPLORER}/tx/${TX_IDS.create}` },
    { label: "Claim tx", hash: TX_IDS.claim, url: `${EXPLORER}/tx/${TX_IDS.claim}` },
    { label: "List tx", hash: TX_IDS.list, url: `${EXPLORER}/tx/${TX_IDS.list}` },
    { label: "Buy tx", hash: TX_IDS.buy, url: `${EXPLORER}/tx/${TX_IDS.buy}` },
    { label: "Cancel tx", hash: TX_IDS.cancel, url: `${EXPLORER}/tx/${TX_IDS.cancel}` },
    { label: "Burn tx", hash: TX_IDS.finalClaimBurn, url: `${EXPLORER}/tx/${TX_IDS.finalClaimBurn}` },
  ];

  return (
    <section className="landing-section landing-section--cream proof-section">
      <div className="container">
        <div className="proof-banner">
          <span className="proof-dot" />
          <span className="proof-banner__text">Live on Cardano preprod</span>
        </div>
        <div className="proof-grid">
          {proofs.map((p) => (
            <a key={p.label} href={p.url} target="_blank" rel="noopener" className="proof-link">
              <span>
                <span className="proof-link__label">{p.label}</span>{" "}
                <span className="proof-link__hash">{p.hash.slice(0, 16)}...{p.hash.slice(-8)}</span>
              </span>
              <span className="proof-link__arrow">&rarr;</span>
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}

export default function Landing() {
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  return (
    <div>
      {/* Hero */}
      <section className="hero">
        <HeroBg />
        <div className="hero__content">
          <p className="eyebrow eyebrow--amber">A DEFI PROTOCOL ON CARDANO</p>
          <h1>
            Locked tokens shouldn't mean{" "}
            <span className="hero__amber">locked-in holders.</span>
          </h1>
          <p className="hero__sub">
            Tranche turns a vesting position into a Key you can claim with, or
            sell, while the tokens stay in the official vesting contract.
          </p>
          <div className="hero__ctas">
            <Link to="/create" className="pill-btn pill-btn--xl pill-btn--white">
              Create Position
            </Link>
            <Link to="/market" className="pill-btn pill-btn--xl pill-btn--ghost">
              Browse Market
            </Link>
          </div>
        </div>
      </section>

      {/* Floating mockup */}
      <div className="hero-mockup">
        <PositionMockup />
      </div>

      {/* Mockups section */}
      <section className="landing-section landing-section--dark">
        <div className="container">
          <div className="section-header">
            <p className="eyebrow eyebrow--light">PRODUCT</p>
            <h2 className="section-title">Everything in one place.</h2>
            <p className="section-text">
              Manage positions, claim vested tokens, and trade Keys on the built-in marketplace.
            </p>
          </div>

          <div className="mockups-grid">
            {/* Position card mock */}
            <div className="mock-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.75rem" }}>
                <span style={{ fontFamily: "var(--mono)", fontSize: "0.65rem", opacity: 0.4, textTransform: "uppercase", letterSpacing: "0.08em" }}>
                  SAMPLE POSITION
                </span>
                <span className="mock-pill mock-pill--green">72% Vested</span>
              </div>
              <div style={{ fontSize: "1.25rem", fontWeight: 600, marginBottom: "0.75rem" }}>1,000,000 DEMO</div>
              <div className="progress-track" style={{ marginBottom: "0.75rem", background: "rgba(255,255,255,0.1)" }}>
                <div className="progress-fill" style={{ width: "72.4%" }} />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
                <div className="data-tile">
                  <span className="data-tile__label" style={{ color: "rgba(255,255,255,0.4)" }}>Claimable</span>
                  <span className="data-tile__value" style={{ color: "var(--amber)" }}>724,000</span>
                </div>
                <div className="data-tile">
                  <span className="data-tile__label" style={{ color: "rgba(255,255,255,0.4)" }}>Remaining</span>
                  <span className="data-tile__value" style={{ color: "#fff" }}>276,000</span>
                </div>
              </div>
            </div>

            {/* Listing card mock */}
            <div className="mock-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.75rem" }}>
                <span style={{ fontFamily: "var(--mono)", fontSize: "0.65rem", opacity: 0.4, textTransform: "uppercase", letterSpacing: "0.08em" }}>
                  SAMPLE LISTING
                </span>
                <span className="mock-pill mock-pill--amber">For Sale</span>
              </div>
              <div style={{ fontSize: "1.25rem", fontWeight: 600, marginBottom: "0.75rem" }}>50.00 ADA</div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.8rem", marginBottom: "0.25rem" }}>
                <span style={{ opacity: 0.6 }}>Price</span>
                <span style={{ fontWeight: 600 }}>50.00 ADA</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.8rem", marginBottom: "0.25rem" }}>
                <span style={{ opacity: 0.6 }}>+ Fee (1%)</span>
                <span style={{ opacity: 0.7 }}>0.50 ADA</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.875rem", fontWeight: 600, borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: "0.4rem", marginTop: "0.4rem" }}>
                <span>Total</span>
                <span style={{ color: "var(--amber)" }}>50.50 ADA</span>
              </div>
              <div style={{
                marginTop: "0.75rem", padding: "0.4rem 0.6rem",
                borderRadius: 8, background: "rgba(229,164,75,0.1)",
                border: "1px solid rgba(229,164,75,0.2)",
                fontSize: "0.7rem", color: "var(--amber-light)",
              }}>
                Recovery in 23d 4h
              </div>
            </div>

            {/* Flow diagram */}
            <div className="mock-card mock-card--full">
              <div style={{ fontFamily: "var(--mono)", fontSize: "0.65rem", opacity: 0.4, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: "1rem", textAlign: "center" }}>
                HOW A POSITION FLOWS
              </div>
              <div className="flow-row">
                <div className="flow-step">
                  <div className="flow-step__icon">&#x1F512;</div>
                  <span>Lock tokens</span>
                </div>
                <span className="flow-arrow">&rarr;</span>
                <div className="flow-step">
                  <div className="flow-step__icon">&#x1F511;</div>
                  <span>Key NFT</span>
                </div>
                <span className="flow-arrow">&rarr;</span>
                <div className="flow-step">
                  <div className="flow-step__icon">&#x1F3EA;</div>
                  <span>Market</span>
                </div>
                <span className="flow-arrow">&rarr;</span>
                <div className="flow-step">
                  <div className="flow-step__icon">&#x1F4B0;</div>
                  <span>Buyer claims</span>
                </div>
              </div>
            </div>
          </div>
          <p style={{ fontSize: "0.7rem", color: "rgba(255,255,255,0.3)", textAlign: "center", marginTop: "1rem", fontStyle: "italic" }}>
            All numbers shown are sample data for illustration
          </p>
        </div>
      </section>

      {/* Live proof */}
      <ProofStrip />

      {/* Problem */}
      <section className="landing-section">
        <div className="container">
          <div className="section-header">
            <p className="eyebrow" style={{ textAlign: "center" }}>The Problem</p>
            <h2 className="section-title">Vesting locks more than tokens.</h2>
            <p className="section-text">
              Token vesting locks value for months or years. During that time,
              holders can't respond to market changes, fund new opportunities, or
              exit gracefully. The tokens exist &mdash; they're just unreachable.
            </p>
          </div>
          <div className="cards-3">
            <div className="card card--lift">
              <div className="card__icon card__icon--red">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
              </div>
              <h3 style={{ marginBottom: "0.5rem" }}>Illiquid positions</h3>
              <p style={{ fontSize: "0.875rem", lineHeight: 1.6 }}>
                Vested tokens trickle in, but the full position can't be moved or sold.
                Holders are stuck watching value they can't access.
              </p>
            </div>
            <div className="card card--lift">
              <div className="card__icon card__icon--amber">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><circle cx="12" cy="17" r=".5"/></svg>
              </div>
              <h3 style={{ marginBottom: "0.5rem" }}>No price discovery</h3>
              <p style={{ fontSize: "0.875rem", lineHeight: 1.6 }}>
                Without a market, there's no way to value a vesting position.
                OTC deals are opaque and risky for both sides.
              </p>
            </div>
            <div className="card card--lift">
              <div className="card__icon card__icon--green">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
              </div>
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
          <div className="section-header">
            <p className="eyebrow eyebrow--light">How It Works</p>
            <h2 className="section-title">Three steps. No wrapping.</h2>
          </div>
          <div className="steps-row">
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
              <div className="step-title">Claim or Trade</div>
              <p className="step-desc">
                Present the Key to claim any tokens that have vested so far, or
                list the Key on the marketplace for someone else to buy.
              </p>
            </div>
            <div className="step-card">
              <div className="step-num">3</div>
              <div className="step-title">Settle</div>
              <p className="step-desc">
                Buyers get claiming rights; sellers get liquidity. After vesting
                completes, burn both tokens to close the position cleanly.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Features & What you control */}
      <section className="landing-section">
        <div className="container">
          <div className="section-header">
            <p className="eyebrow" style={{ textAlign: "center" }}>What You Control</p>
            <h2 className="section-title">Your keys, your rules.</h2>
            <p className="section-text">
              Tranche never takes custody of your tokens. Everything runs on-chain
              through open-source validators.
            </p>
          </div>
          <div className="features-grid">
            <div className="feature-card">
              <div className="card__icon card__icon--green">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg>
              </div>
              <div className="feature-card__title">Keys stay in your wallet</div>
              <p className="feature-card__text">
                Your Key NFT lives in your wallet, not in a custodial contract.
                You decide when to claim, list, or burn.
              </p>
            </div>
            <div className="feature-card">
              <div className="card__icon card__icon--amber">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
              </div>
              <div className="feature-card__title">Every fee shown first</div>
              <p className="feature-card__text">
                Before you sign, you see the exact fee breakdown. The 1% marketplace
                fee is read from on-chain settings, not hardcoded.
              </p>
            </div>
            <div className="feature-card">
              <div className="card__icon card__icon--red">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
              </div>
              <div className="feature-card__title">Recovery risk disclosed</div>
              <p className="feature-card__text">
                Before buying a Key, you see the recovery date and must acknowledge
                the risk that the original locker may reclaim tokens.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Fees */}
      <section className="landing-section landing-section--cream">
        <div className="container">
          <div className="section-header">
            <p className="eyebrow" style={{ textAlign: "center" }}>Fees</p>
            <h2 className="section-title">Transparent and minimal.</h2>
            <p className="section-text">
              The marketplace fee is enforced on-chain with a hard cap. Creating
              and claiming are always free.
            </p>
          </div>
          <div className="fees-grid">
            <div className="fee-item">
              <span className="fee-item__label">Marketplace fee</span>
              <span className="fee-item__value">1%</span>
            </div>
            <div className="fee-item">
              <span className="fee-item__label">On-chain hard cap</span>
              <span className="fee-item__value">5%</span>
            </div>
            <div className="fee-item">
              <span className="fee-item__label">Create position</span>
              <span className="fee-item__value" style={{ color: "var(--green)" }}>Free</span>
            </div>
            <div className="fee-item">
              <span className="fee-item__label">Claim vested</span>
              <span className="fee-item__value" style={{ color: "var(--green)" }}>Free</span>
            </div>
          </div>
          <p style={{ textAlign: "center", fontSize: "0.8rem", color: "var(--text)", marginTop: "1.5rem" }}>
            Plus standard Cardano transaction fees and a one-time 2 tADA registration deposit.
          </p>
        </div>
      </section>

      {/* Built on Cardano */}
      <section className="landing-section landing-section--dark">
        <div className="container">
          <div className="section-header">
            <p className="eyebrow eyebrow--light">Built on Cardano</p>
            <h2 className="section-title">Open-source. Auditable. On-chain.</h2>
            <p className="section-text">
              Tranche uses the unmodified ContractsLibrary linear_vesting validator,
              a community standard for Cardano vesting. The marketplace is a new Plutus V3
              validator built for this hackathon.
            </p>
          </div>
          <div className="built-grid">
            <span className="built-tag">ContractsLibrary</span>
            <span className="built-tag">Aiken v1.1.24</span>
            <span className="built-tag">MeshJS v2</span>
            <span className="built-tag">Plutus V3</span>
            <span className="built-tag">Yaci DevKit</span>
            <span className="built-tag">142 on-chain checks</span>
          </div>
          <p style={{ textAlign: "center", marginTop: "2rem" }}>
            <a
              href="https://github.com/Shanks-btc/Tranche"
              target="_blank"
              rel="noopener"
              className="pill-btn pill-btn--ghost"
            >
              View on GitHub &rarr;
            </a>
          </p>
        </div>
      </section>

      {/* FAQ */}
      <section className="landing-section">
        <div className="container">
          <div className="section-header">
            <p className="eyebrow" style={{ textAlign: "center" }}>FAQ</p>
            <h2 className="section-title">Common questions.</h2>
          </div>
          <div className="faq-list">
            {FAQS.map((f, i) => (
              <div key={i} className="faq-item">
                <button
                  className="faq-q"
                  onClick={() => setOpenFaq(openFaq === i ? null : i)}
                  aria-expanded={openFaq === i}
                >
                  {f.q}
                  <span className={`faq-arrow ${openFaq === i ? "faq-arrow--open" : ""}`}>&#9662;</span>
                </button>
                {openFaq === i && <p className="faq-a">{f.a}</p>}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="landing-section landing-section--dark" style={{ textAlign: "center" }}>
        <div className="container">
          <h2 className="section-title" style={{ marginBottom: "1rem" }}>Ready to try it?</h2>
          <p className="section-text" style={{ marginBottom: "2rem" }}>
            Connect a Cardano wallet, create a vesting position, and list a Key on the market.
          </p>
          <div style={{ display: "flex", gap: "0.75rem", justifyContent: "center", flexWrap: "wrap" }}>
            <Link to="/create" className="pill-btn pill-btn--xl pill-btn--white">
              Launch App
            </Link>
            <Link to="/market" className="pill-btn pill-btn--xl pill-btn--ghost">
              Browse Market
            </Link>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="site-footer">
        <div className="footer-links">
          <a href={`${EXPLORER}/policy/${DEPLOYMENT.tranche.policyId}`} target="_blank" rel="noopener">
            Policy: {DEPLOYMENT.tranche.policyId.slice(0, 12)}...
          </a>
          <a href={`${EXPLORER}/address/${DEPLOYMENT.market.address}`} target="_blank" rel="noopener">
            Market: {DEPLOYMENT.market.address.slice(0, 20)}...
          </a>
          <a href="https://github.com/Shanks-btc/Tranche" target="_blank" rel="noopener">
            GitHub
          </a>
        </div>
        <p className="footer-copy">
          Tranche &mdash; built at the alwaystrue &times; Input Output hackathon, December 2026.
        </p>
      </footer>
    </div>
  );
}
