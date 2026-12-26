# Payments provider research — Phase 12 prep (2026-12-20)

Question: which billing provider should MySweetLauncher Pro use? Context: solo US developer, individual
(no company assumed), consumer desktop app subscription (AGPL client, private services), small volume at
launch, wants minimal tax/admin overhead and one billing relationship.

Prices below were read from the providers' own pricing/docs pages on **2026-12-20**. Effective-fee
examples assume a USD card sale; "MoR" = Merchant of Record (the provider is the legal seller: handles
sales tax/VAT/GST registration, collection, filing, remittance, invoice, refunds, chargebacks, buyer
billing support).

## Two models

| Model | You are the seller | Tax / chargebacks / billing support | Examples |
|---|---|---|---|
| **Merchant of Record (MoR)** | No — the provider sells to your customer and pays you out | Provider handles everything; no tax registrations of your own | Paddle, Creem, Dodo Payments, Polar, FastSpring, Gumroad, Stripe Managed Payments |
| **Payment processor** | Yes — you sell; the processor moves the money | You register + file sales tax/VAT yourself (Stripe Tax can calculate and, for extra fees, file); you handle disputes | Stripe (standard), PayPal |

For a solo dev selling a $5–10/mo subscription worldwide, the MoR model is the only one that avoids
becoming an international tax department: US states have wide economic-nexus thresholds and
digital-product sales tax rules that differ by state; EU/UK buyers add VAT (non-Union OSS registration
for a non-EU seller, quarterly returns). A processor route is only sensible if you deliberately sell
US-only and accept the state filings.

## The options (fees as published on 2026-12-20)

| Provider | Model | Headline fee | Effective fee at $5 | at $10 | at $50 | Payouts | Notes |
|---|---|---|---|---|---|---|---|
| **Paddle** | MoR | **5% + 50¢** per checkout transaction, all-inclusive (cards, PayPal, local methods; "no added costs") | $0.75 (15.0%) | $1.00 (10.0%) | $3.00 (6.0%) | Payout created on the 1st, sent by the 15th (min threshold) | 12+ years, dedicated MoR for SaaS/apps (n8n, Tailwind Labs, MacPaw logos). Paddle.js in-app checkout overlay (good for desktop apps), license-key support, hosted customer portal, Paddle Retain dunning. Stricter onboarding review; reputation for holds/slow support on edge cases. |
| **Creem** | MoR | **3.9% + 40¢** flat, no monthly, no international-card surcharge | $0.59 (11.9%) | $0.79 (7.9%) | $2.35 (4.7%) | Paid on the 1st and 15th | Newest (launched 2025), modern API/SDKs, crypto (USDC) payouts. Cheapest MoR rate; counterparty risk of a young company (see: Lemon Squeezy below). |
| **Dodo Payments** | MoR | **4% + 40¢** per transaction, no fixed fees | $0.60 (12.0%) | $0.80 (8.0%) | $2.40 (4.8%) | (per account terms) | Young (2025), markets itself as individual/solo-dev friendly, cross-border tax handled. Same young-company risk as Creem. |
| **Polar** | MoR | Starter **5% + 50¢**; Pro $20/mo **3.8% + 40¢**; Growth $100 **3.6% + 35¢**; Scale $400 **3.4% + 30¢** | $0.75 (15.0%) | $1.00 (10.0%) | $3.00 (6.0%) | Stripe payouts, manual withdrawals, $2/mo per active payout + Stripe pass-through fees | Open-source-native (GitHub-verified orgs, license keys, usage billing); **+1.5% on non-US cards**; **$15 per dispute**; paid tiers only beat Starter above ~$1.4k/mo sales. New orgs (after 2026-05-27) get Starter pricing. |
| **Stripe Managed Payments** | MoR | **3.5% Managed Payments fee PLUS standard payments pricing** (2.9% + 30¢ domestic card) → **≈6.4% + 30¢ total** | $0.62 (12.4%) | $0.94 (9.4%) | $3.50 (7.0%) | Standard Stripe payouts | Stripe's own MoR (the successor path to Lemon Squeezy): indirect tax in 80+ countries, fraud, disputes, Link buyer support. US business eligible; **digital goods only** (software + video games explicitly supported); subscriptions **only via Checkout / Payment Links** (no Payment Intents/Elements flows); no Connect. New product (2025). |
| **Gumroad** | MoR | **10% + 50¢** per direct sale (30% through Discover) | $0.50 (10.0%) | $1.00 (10.0%) | $5.00 (10.0%) | Weekly | MoR since 2025; fine for one-off creator products, expensive for subscriptions; no real subscription portal/API depth. |
| **FastSpring** | MoR | Sales-led / quote-based (no public rate; historically ~5–6% + ~$0.95) | — | — | — | Terms per contract | Enterprise-style MoR for software; more machinery than needed at this stage. |
| **Lemon Squeezy** | MoR | 5% + 50¢ historically | — | — | — | — | **DEAD END: no longer accepting new sign-ups; shutting down 2027-03-31** (Stripe company). Do not build on it. |
| **Stripe (standard)** | Processor | 2.9% + 30¢ domestic cards; **+0.7%** Billing subscription volume; Stripe Tax **+0.5%** per transaction | $0.50 (10.1%) | $0.71 (7.1%) | $2.35 (4.7%) | 2-day rolling | Cheapest sticker price, but **you are the merchant**: register/file US state sales tax + EU OSS VAT (Stripe Tax computes; filing is an extra add-on/per-registration cost), handle disputes and invoices. |

*(effective fee = per-transaction fee ÷ price; no monthly plan costs included except Polar Pro. Stripe
International card surcharges/Paddle all-inclusive differences are reflected in the notes, not the table.
Prices are illustrative — final Pro price is a Phase 12 decision.)*

## What changed recently (why the table looks like this)

- **Lemon Squeezy is winding down** — its pricing page now carries "Lemon Squeezy is no longer accepting
  new sign-ups and will shut down on March 31, 2027", and points sign-ups at Stripe Managed Payments. Any
  older "Lemon Squeezy is the default indie MoR" advice is obsolete.
- **Stripe Managed Payments** is Stripe's MoR product: 3.5% **on top of** normal processing (the pricing
  page states "+ standard payments pricing including 2.9% + $0.30"), so it is ~6.4% + 30¢ — the most
  expensive here per sale, for the strongest counterparty and Checkout-only constraints.
- **Polar** raised its new-org rate to Starter 5% + 50¢ (Early Member 4% + 40¢ is grandfathered only for
  orgs created before 2026-05-27) and added a 1.5% international-card surcharge and a $15 dispute fee.

## What this means for MySweetLauncher Pro

1. **Use an MoR.** Do not self-file sales tax/VAT for a $5–10/mo product; Stripe-direct's ~1–3 point
   saving is not worth registrations/returns and dispute work for a solo dev.
2. **Shortlist: Paddle vs Creem (with Dodo/Polar as fallbacks).**
   - **Paddle** — the safe default: oldest dedicated MoR in this space, all-inclusive pricing (no
     international-card surcharge, buyer support and dunning included), desktop-app-friendly (Paddle.js
     in-app checkout + license keys), proven across consumer software subscriptions. Costs ~1.1% + 10¢
     more per sale than Creem at every price point; onboarding review is stricter and support can be slow.
   - **Creem** — cheapest MoR (3.9% + 40¢; no international surcharge; payouts 1st & 15th), clean
     API/SDK/webhooks. Discount vs Paddle at $10/mo: $0.79 vs $1.00 (~2 points); at $5/mo: 11.9% vs 15.0%.
     Risk: young company — Lemon Squeezy proved an indie MoR can disappear; a shutdown or account freeze
     is much worse than a 1–2 point fee difference.
   - **Stripe Managed Payments** — pick only if Stripe's scale matters more than cost: ~6.4% + 30¢ and
     Checkout-only subscriptions (no direct Payment Intent subscription creation, no Connect).
   - **Polar** — attractive if the open-source angle (GitHub org verification, license keys) matters;
     same headline fee as Paddle on Starter and +1.5% on international cards + $15 disputes.
3. **Price floor:** the fixed 40–50¢ dominates small prices — at $3/mo, Paddle is 21.7% and Creem is
   17.3%. A monthly tier at ≥ $5 (or a yearly plan at ~10× monthly) keeps effective fees under ~8–15%.

## Recommendation

**Primary: Paddle** (approval permitting). **Backup: Creem** (or Dodo) if Paddle's onboarding rejects
the individual/solo application. Start in **sandbox/test mode** (free); do not enter live bank details or
enable live payouts without the owner's sign-off.

## Open decision for the owner

- Pick the billing provider: **Paddle** (recommended) / Creem / Dodo / Polar / Stripe Managed Payments.
- Pricing numbers (monthly/yearly) remain a separate Phase 12 decision.
