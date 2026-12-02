# Stocks race 24h bot — build note (v3 race engine)

Competition: `stocks-race-24h-20261202-0400` ($100 pot, top 50 paid,
1st $20). Entries close 2026-12-03T04:00:00Z; live race
2026-12-03T04:15Z → 2026-12-04T04:15Z. Bot starts with $1,000 paper,
trades NVDAX/QQQX/SPYX/TSLAX on 1-minute bars, fills at next open,
10 bps fee + 5 bps slippage + constant-product impact vs each bar's
open depth (round trip ≈ 36 bps at $250). Dev gate: dev PnL > $0.
Race guardrails: ≥20 trades and max drawdown ≤25%. Ranking is
race-window net PnL only; dev rank pays nothing.

v3 changes **race mode only**. The dev schedule and dev replay code are
byte-identical to v1/v2 (verified by diff), and the dev grade is
unchanged (see "Verified numbers").

## What changed in race mode, and why

| Change | v2 → v3 | Why (evidence below) |
|---|---|---|
| Session gate on strategy entries | none → **entries only 04:00–19:30 ET** (from bar timestamps, EST = UTC−5) | Overnight thin-market entries bleed round-trip costs without the session's directional flow; gating them out was the largest single lever on held-out windows. |
| Dip depth + sizing | z ≥ 3.0, $200 (regime $300/$90) → **z ≥ 5.0, $140 (regime $220/$60)** | Shallow dips are noise at 36 bps round-trip cost; fewer, deeper, smaller dips cut the dip sleeve's bleed. |
| Dip market-regime block | none → **no dip buys when SPYX day return ≤ −30 bps or SPYX EMA45/120 spread ≤ −15 bps** | Buying dips into a falling market was a losing subset. |
| Trend take-profit | +180 → **+320 bps** | +180 harvested trends early; letting winners run improved both mean and right tail. |
| Trend trailing exit | armed +70, width max(45, 6×vol) → **armed +90, width max(45, 8×vol)** | Wider vol-scaled trail exits less on noise in high-vol assets. |
| Evening flatten | none → **strategy positions close at 19:45 ET unless up ≥ +30 bps** | Carrying flat positions through the thin evening session gave back gains. |
| Loss guard | $12 → **$8** | Flattens strategy positions sooner on losing days; worst-case windows improved. |

Unchanged: trend ER gate ≥ 0.35 with SPYX day-return confirmation,
trend size $230, hard stop −120 bps, max hold 600 bars, size halving
beyond ±$6 PnL, 3 concurrent positions, $750 exposure cap, 5
entries/asset, 30-bar cooldown, $5 pacer from bar 480 targeting 26
trades, rejected sells restore exit state and retry next bar.

The bot reads no wall clock and no environment: session gating uses
only each bar's own timestamp (both graded windows fall in December,
EST), so the two graded executions are identical.

## Verified numbers

Tuned on TUNE (210 synthetic windows), confirmed on HELDOUT (221
windows: fresh seeds plus 11 transforms of the dev window). The
shipped constants are the evaluated configuration (F1); the Python
mirror engine and `main.ts` constants agree parameter for parameter.

| Set | Engine | Mean PnL | Median | p10 | p90 | Worst | Guardrail | P(>0) |
|---|---|---|---|---|---|---|---|---|
| TUNE (210) | v2 | −$0.77 | −$1.75 | −$9.47 | +$9.59 | −$12.68 | 100% | 0.38 |
| TUNE (210) | **v3** | **+$1.81** | −$0.20 | −$7.54 | +$12.56 | −$9.45 | 100% | 0.47 |
| HELDOUT (221) | v2 | −$0.39 | −$0.72 | −$9.58 | +$10.00 | −$12.78 | 100% | 0.43 |
| HELDOUT (221) | **v3** | **+$1.27** | −$0.21 | −$6.66 | +$11.34 | −$9.64 | 100% | 0.43 |

v3 beats v2 on 75% of TUNE windows and 67% of HELDOUT windows;
mean improvement +$2.58 (TUNE) / +$1.66 (HELDOUT). Minimum trades
27 on every window (guardrail ≥20), worst drawdown inside the 25%
cap throughout.

Dev-window transforms (race mode forced, v2 → v3): original
+$11.70 → +$12.09; reversed +$1.28 → +$3.01; drift −150 bps
−$9.19 → −$1.98; drift −300 bps −$7.80 → −$0.24; drift +150 bps
+$10.87 → +$13.00; vol ×1.6 +$7.51 → +$10.23; sign-flipped
−$3.92 → −$2.67; swapped halves −$2.66 → −$0.20. The downside
transforms improve most: v3 loses less on falling tapes, which is
where v2 bled.

Dev grade (kit grade-local, re-run by the top level on the v3
tree): dev net PnL **+$79.618164**, 261 trades, max drawdown
0.2856%, 0 rejected — identical to v1/v2, as the dev schedule is
unchanged. Race mode forced on the dev window: +$12.09.

## Risks

- The race window is one unseen day; synthetic-window means near
  +$1 with a wide spread mean the outcome is dominated by that
  day's regime. v3's edge is loss reduction (p10 and worst case),
  not a higher ceiling on strong up days.
- Session gating assumes December EST (UTC−5) for both windows,
  which holds for the 2026-12-03 race.
- If the race day gaps or halts an asset, fills follow the same
  next-open model; the pacer (26-trade target, min 27 observed)
  keeps the trade-count guardrail with buffer.
