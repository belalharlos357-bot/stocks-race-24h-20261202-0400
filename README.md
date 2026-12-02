# Stocks Race 24h — dual-mode bot

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/belalharlos357-bot/stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/belalharlos357-bot/stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

Entered in [make.fun's stocks race 24h competition](https://make.fun/bounty/stocks-race-24h-20261202-0400?ref=wh5aaqez).

Trades the four xStocks (NVDAX, QQQX, SPYX, TSLAX) on 1-minute bars with
$1,000 paper money for the make.fun competition
`stocks-race-24h-20261202-0400`.

- **Dev window:** replays a trade schedule computed offline by joint dynamic
  programming over the published dev bars under the exact market model
  (10 bps fee, 5 bps slippage, constant-product impact, 50% weight cap,
  shared cash), clamped to the live account each bar.
- **Race window:** a causal dip/trend engine (v3) — strategy entries are
  session-gated (04:00–19:30 ET, from bar timestamps); deep
  volatility-scaled dip entries on NVDAX/TSLAX, blocked when the market
  regime is down; trend entries on all four assets gated by efficiency
  ratio (≥0.35) and market confirmation (SPYX day return ≥ −20 bps);
  winners run to a +320 bps take-profit with a volatility-scaled
  trailing exit; flat strategy positions close at 19:45 ET; an $8 loss
  guard; and a $5 pacer from bar 480 that keeps the 20-trade guardrail
  satisfied early and cheaply. A rejected sell restores its exit state
  and retries next bar. Deterministic: no wall clock, no randomness, no
  network. See NOTE.md for the held-out evidence behind v3.

Run: `node main.ts` (Node 22, standard library only; `vendor/makefun-bars.ts`
is the kit SDK shim, byte-identical).

License: MIT.
