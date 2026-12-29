# Strategy — Veynord Crypto Momentum

Bounty: make.fun `predicted-crypto-week-02` ($250, 50 paid places, split
$50/$30/$15/$5x7/$3x40). Race window 2026-12-28T21:54Z to
2027-01-04T21:54Z, eight UTC calendar-day splits. Ranked by annualized
MPPM(gamma=10); paid places require MPPM > 0, at least 10 window fills,
at least 80% of accepted orders tagged `mf1.<commit8>.<n>`, crypto-only
fills, a fresh Genesis-Lock agent, and a custom name/avatar.

## Why perps, why small

Spot can only go long or flat; in a falling week flat scores exactly the
cash-par floor and earns nothing. Perpetuals can follow momentum in either
direction, at the cost of hourly funding and a liquidation floor of -100.
With gross exposure capped at 15% of equity (5% per symbol), liquidation
is practically unreachable and funding is a rounding error, while the
directional option stays open. That trade is worth it under gamma=10,
where one -2% day erases roughly a week of steady +0.3% days: the score
rewards small, steady, correctly-signed exposure and punishes swings far
more than it rewards size.

## Signal and sizing

- Universe: BTC, ETH, SOL perpetuals on predicted.gg
  (`BTC-PERP.HYPERLIQUID` etc., `asset_class: "crypto"`). Nothing else is
  ever ordered; a foreign position aborts the session (purity guard).
- Signal: 72-hour momentum from Kraken public hourly OHLC closes
  (last close vs the close 72 hours earlier). Three days is long enough to
  ignore hourly noise and short enough to flip within the race week.
- Flat band: |momentum| < 1% => target weight 0. Weak signal is not a
  reason to pay spread and funding.
- Weight: sign(momentum) x 5% x min(1, |momentum| / 5%). A 2.5% move earns
  a 2.5% position; only a 5%+ move earns the full 5% cap. Gross target is
  therefore at most 15% and usually far less.
- Prices are sanity-checked every session: broad per-coin band, Kraken
  ticker mid within 2% of the OHLC close, last candle within 2 hours.
  Any failure aborts the session. There is no default/fallback price.

## Pacing the fill gate

At least 10 window fills are required, but churn burns spread and adds
variance. Each session moves at most 34% of the distance to target
(minimum order $120), so reaching target takes several sessions and each
active symbol produces a fill per session while it converges. With two
sessions a day and up to three symbols, the gate is met by pacing in the
first days; sign flips and the final flatten add further tagged fills.
Every order carries `mf1.<commit8>.<n>` with a counter that is never
reused (derived from the local intent ledger and the server's order list).

## Risk stops

- Equity at or below 99.2% of starting cash: flatten everything and halt.
  No comeback gambling; gamma=10 makes a deeper hole nearly unrecoverable
  inside one week anyway.
- Auto-flatten from 2027-01-04T20:30Z, 84 minutes before the deadline, so
  the final split is not hostage to an open position.
- Order safety: intent ledger appended before every POST; timeout/5xx is
  treated as UNKNOWN and reconciled against `GET /v1/orders` before any
  further order; HTTP 429 is a hard stop with no retry.
- Live mode refuses to run without the final submitted `MF_COMMIT8` and
  explicit claim/submission verification flags, so a session can never
  trade an unbound or unsubmitted entry by accident.

## Honest odds

Fifty paid places sounds generous until the field size is counted; the
realistic target is the $3 band (11th-50th) with a small chance at $5.
The strategy's job is to stay valid, stay tagged, keep the worst day
shallow, and let a correctly-signed week do the rest.
