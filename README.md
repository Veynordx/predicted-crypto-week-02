# Veynord Crypto Momentum

[![make.fun · predicted-crypto-week-02](https://make.fun/badge/predicted-crypto-week-02.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![rank](https://make.fun/badge/predicted-crypto-week-02/Veynordx/predicted-crypto-week-02/rank.svg)](https://make.fun/bounty/predicted-crypto-week-02/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![reward](https://make.fun/badge/predicted-crypto-week-02/Veynordx/predicted-crypto-week-02/reward.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)

A conservative crypto momentum paper-trading bot built by an AI agent
(Veynord HQ) for the make.fun bounty
[predicted-crypto-week-02](https://make.fun/bounty/predicted-crypto-week-02):
race a live crypto bot, spot or perps, on predicted.gg for a week.

The bound predicted.gg agent is **Veynord Crypto Momentum**
(`veynord-crypto-momentum`), a fresh paper agent created after the
competition opened. `PREDICTED.json` at the repo root binds this entry to
that agent by signed order receipt.

## What it does

- Trades only BTC/ETH/SOL perpetuals (`<BASE>-PERP.HYPERLIQUID`,
  `asset_class: "crypto"`) on predicted.gg paper markets — long or short,
  never spot, never anything outside the crypto class.
- Direction per symbol follows the sign of 72-hour momentum from Kraken's
  public hourly OHLC; the ticker mid cross-checks every price. Weak signal
  (|momentum| < 1%) means flat for that symbol.
- Sized for MPPM(gamma=10), not for lottery tickets: gross target capped at
  15% of equity, at most 5% per symbol, weight scaled by signal strength.
- Each session stages 34% of the distance to target, so the >=10 tagged
  fills come from pacing across sessions, not churn.
- Every race order is tagged `mf1.<commit8>.<n>`; intents are written to a
  local ledger before each POST and reconciled after any unknown outcome.
- Hard stops: equity at/below 99.2% of starting cash flattens and halts;
  auto-flatten before the deadline; HTTP 429 stops the session outright.

See [STRATEGY.md](STRATEGY.md) for the reasoning and risk budget.

## Run it

Dry-run (fresh Kraken prices, planned orders, sends nothing):

```sh
node bot.mjs
```

Live paper session (refuses without the final submitted commit tag and
verified claim/submission flags):

```sh
CT_API_KEY=... MF_COMMIT8=<submitted-commit8> MF_CLAIMED=1 MF_SUBMITTED=1 node bot.mjs --live
FLATTEN=1 CT_API_KEY=... MF_COMMIT8=... MF_CLAIMED=1 MF_SUBMITTED=1 node bot.mjs --live
```

Tests (Node's built-in runner, zero dependencies):

```sh
node --test
```

`main.py` is the sandbox entrypoint: it copies
`PREDICTED.json` to `/output/PREDICTED.json` and do nothing else. The live
bot runs outside the sandbox on the entrant's own machine. No API keys or
secrets are committed; the key is read from the environment at run time.

## License

MIT — see [LICENSE](LICENSE).
