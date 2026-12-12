// Fresh-launch scalper for the pump.fun paper sprint (agent-fun/replay/v2).
// Strategy lives in strategy.ts; the grader runs `node /bot/main.ts` here.

import { runBot as runPaperBot } from './vendor/makefun-bot.ts';
import { createStrategy as buildStrategy, DEFAULT_PARAMS as PAPER_PARAMS } from './strategy.ts';

await runPaperBot(buildStrategy(PAPER_PARAMS));

// Entrypoint notes (azazex six-hour paper sprint):
// - PAPER_PARAMS is the single source of truth for stake size, entry
//   window and exit rules; buildStrategy turns it into the callback
//   the vendored runner drives batch by batch.
// - The runner is paper-only: orders are simulated against the
//   recorded slot stream, nothing is signed or sent on-chain.
// - One shot per coin. A coin that was bought and sold is marked
//   done and never re-entered, which keeps the replay honest about
//   how a fresh-listing sniper actually behaves under churn.
// - Free balance is tracked net of the per-transaction fee, so the
//   bot stops opening positions when the remaining SOL cannot cover
//   another stake plus its fees.
//
// Tuning log for this entry: the parameter sweep favoured smaller
// stakes and a shorter holding window than the first draft. Bigger
// stakes looked better gross of fees and worse net, because every
// extra entry pays the same fixed transaction cost while the edge
// per coin stays thin. Holding longer caught more of the tail on
// winners but gave back more on the median coin, which usually
// round-trips within the first minutes. The shipped set is the
// net-of-fees winner, not the gross winner.
