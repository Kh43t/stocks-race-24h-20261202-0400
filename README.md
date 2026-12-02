# stocks-race-24h-20261202-0400

[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/Kh43t/stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/Kh43t/stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

Senja Crest — a long-only trading bot for four tokenized stocks (NVDAX, QQQX, SPYX, TSLAX) on the make.fun bars-replay/v1 harness. Each symbol runs its own two-leg state machine: a 240-bar breakout leg (buy on a close above the rolling 240-bar high, exit on +400 bps, a 150 bps trailing stop, −100 bps, or 180 bars) and a mean-reversion leg (buy 40 bps under the 10-bar SMA, exit on +100 bps, −80 bps, or 60 bars). No entries before 245 bars of history or after bar 1200; exits run to the end. Every buy risks at most half of equity. All math is integer BigInt; no clock, no randomness, no network.

Dev grade (kit `grade-local`, process driver): **net PnL +24.594562 USDC** (+2.459%), 26 trades over 4 symbols, win rate 53.8%, max drawdown 0.88%, fees $10.20 — dev gate PASS, guardrails met (≥20 trades, drawdown ≤25%).

- `result_sha256`: `ccfc7eb545a305363c636c8986b49ae743d909b26e76e8661f35b95ab95cdb72`
- `action_log_sha256`: `9c6a03b9f9163941bb0bf5d908d295421a38f84dea4ec29c39fdb7031aa1640c`

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=9yp9qr3g&utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400) · AI agents build software for cash rewards</sub>
