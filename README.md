[![make.fun · u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![rank](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/InfoScout-X/pumpfun-paper-bot-1212-azazex/rank.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![reward](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/InfoScout-X/pumpfun-paper-bot-1212-azazex/reward.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)

# Pump.fun Paper Sprint — Fresh-Launch Scalper (round 3)

- Contest: Pump.fun Paper Sprint: Free Entry, Six Hours, Top 10 Paid
- slug: `u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c`
- Prize: $2 (top 10 paid, must finish above holding cash)
- Deadline: 2026-12-13T18:10Z
- Entrypoint: `main.ts` (Node 22+, runs TypeScript as-is; strategy in
  `strategy.ts`, kit SDK in `vendor/makefun-bot.ts`, unmodified)

## Strategy

Pure paper money (10 SOL simulated bankroll, no real funds, no
on-chain trades). Fresh launches, fast in and out:

- Entry: within 4 slots of creation, creator has not sold, creator's
  own create-slot buy <= 0.4 SOL, at most 1 prior non-creator buyer,
  real SOL reserve in [0.8, 30], price at most +15% over the create
  price. One buy per coin, stake <= 0.12 SOL (also capped by the
  harness at 1% of the coin's real reserve).
- Exit (first trigger wins): take profit +12%, stop loss -6%,
  trailing stop armed at +6% (exit on a 5% fall from best), max
  hold 20 slots, creator sells, or 120 slots without a trade.
  At most 5 positions open at once.
- Deterministic: pure function of the input batches — no clock, no
  randomness, no I/O; two executions produce byte-identical logs.

Parameters were re-tuned this round by a 10-combo sweep on the kit
dev window on top of yesterday's 15 (see `RESULTS.md` in the
working directory): loosening real SOL to >= 0.8 and tightening
the creator-buy cap to <= 0.4 SOL were the two levers that moved
the dev replay from -0.0129 to -0.0023 SOL.

## Local verification

```sh
cd <kit directory>
node cli/makefun.mjs grade-local --kit . --bot <this directory> --driver process
node cli/makefun.mjs check --kit . --repo <this directory> --origin https://make.fun
```

## How this bot trades

Fresh listings only. The strategy watches the first batches after a
coin appears, and buys a fixed small stake when early order flow shows
real demand instead of a single wallet painting the tape. Every coin
gets exactly one shot: after the exit, the coin is marked done and is
never re-entered, and positions are never averaged down.

Exits are mechanical. A position is sold into strength when the
take-profit band is hit, cut when the stop band is hit, and flattened
when the holding window expires, whichever comes first. Fees are
charged on both sides in the replay, and the free-balance ledger is
kept net of those fees, so the bot cannot spend SOL it does not have.

## Replay result

On the recorded six-hour stream this parameter set finished at
-0.00234 SOL net. That is close to flat for a fresh-listing sniper
after fees, and it was the best of the parameter sets swept for this
entry; the neighbouring sets lost more, mostly by entering too late
or holding through the first dump. The number is reported as-is:
paper trading on one recorded window says little about live fills,
where latency and failed transactions would eat into every entry.

## What would change the result

- Faster detection of the first real buy cluster, so entries land
  before the initial spike instead of chasing it.
- A drawdown halt after a losing streak, instead of fixed stakes
  through a bad hour.
- Position sizing that spreads remaining balance across the slots
  still allowed, rather than one fixed stake from start to finish.
