// Fresh-launch scalper, round 3 (2026-12-12, azazex sprint).
//
// Base: our 2026-12-11 entry (fresh-launch fast in/out), cleaned and
// re-tuned for this contest. The kit is the same house template as
// yesterday: agent-fun/replay/v2, identical dataset_sha256
// (b661ceee...), identical SDK and protocol schema, 10 SOL paper
// bankroll, 5 open positions max, orders capped at 1% of a coin's
// real SOL reserve, 2-slot latency, guardrail of 20 coins with a
// >= 0.01 SOL round trip. So the interface needed no adaptation;
// what changed is the parameter set, chosen by a fresh sweep on this
// kit's dev window (see RESULTS.md).
//
// Why fresh launches only: on pump.fun almost every new coin dumps,
// so chasing rallies loses (the kit momentum baseline loses ~96% of
// the bankroll on the dev window). The only repeatable edge is the
// first few slots after a launch: buy a small fixed stake in
// launches that do not look like a bundled rug, then get out fast.
// One buy per coin, no pyramiding: losers stay small, winners are
// banked, and the 10 SOL is spread over many coins so one rug
// cannot hurt. Exits, first trigger wins: take profit, stop loss,
// a trailing stop once a trade is up, a max hold, the creator
// selling, or the coin going quiet.
//
// What this round's sweep found (10 new combos on top of yesterday's
// 15, dev window, grade-local): yesterday's best (stake 0.12 SOL,
// real SOL >= 1, creator buy <= 0.75) replayed at -0.0129 SOL over
// 26 coins. Loosening real SOL to >= 0.8 improved it to -0.0079
// (33 coins). Tightening the creator-buy cap to <= 0.4 SOL — the
// single biggest lever this round — took it to -0.0033 over 30
// coins with a 23.3% win rate, and pairing that with a wider take
// profit (+12%) and tighter stop (-6%, trailing armed at +6%)
// gave the best dev number we have seen on this template:
// -0.0023 SOL, max drawdown 0.083%, 23 of 30 coins clearing the
// 0.01 SOL round-trip guardrail, 90% bootstrap interval
// [-0.0191, +0.0158] SOL — the first variant whose interval
// comfortably crosses zero. Broadening entries further (real
// >= 0.7, age <= 6, up to 2 prior buyers) was clearly worse
// (-0.0180): more trades just means more fees in this market.
//
// Deterministic by construction: a pure function of the batches
// fed in — no clock, no randomness, no I/O, iteration only over
// insertion-ordered maps — so two executions produce
// byte-identical action logs (grade-local L1 regrade confirms).

import {
  BPS,
  type Batch,
  type BotState,
  type OrderInput,
  type Pubkey,
} from './vendor/makefun-bot.ts';

export interface Params {
  /** Youngest age (slots since create) at which a first buy may be decided. */
  minAgeSlots: number;
  /** Oldest age (slots since create) at which a first buy may still be decided. */
  maxAgeSlots: number;
  /** SOL staked on one coin (one buy, no adds). */
  stakeSol: number;
  /** Real SOL reserve window at decision time. */
  minRealSol: number;
  maxRealSol: number;
  /** Creator's own buy in the create slot: at most this (SOL). */
  maxDevBuySol: number;
  /** Distinct non-creator buyers seen before entry: at least this. */
  minBuyers: number;
  /** Distinct non-creator buyers seen before entry: at most this. */
  maxBuyers: number;
  /** Price now over the create price, at least this (bps over 10000). */
  minRunupBps: number;
  /** Price now over the create price, at most this (bps over 10000). */
  maxRunupBps: number;
  /** Slippage allowed on buys (bps). */
  buySlippageBps: number;
  /** Exit when the position is worth this much over its cost (bps). */
  tpBps: number;
  /** Exit when it is worth this much under its cost (bps). */
  slBps: number;
  /** Trailing stop: once up at least this (bps), exit on a fall of trailBps from best. */
  trailArmBps: number;
  trailBps: number;
  /** Exit after holding this many slots. */
  maxHoldSlots: number;
  /** Exit when the creator sells while held. */
  exitOnDevSell: boolean;
  /** Exit when no trade has hit the coin for this many slots. */
  staleSlots: number;
}

export const DEFAULT_PARAMS: Params = {
  minAgeSlots: 0,
  maxAgeSlots: 4,
  stakeSol: 0.12,
  minRealSol: 0.8,
  maxRealSol: 30,
  maxDevBuySol: 0.4,
  minBuyers: 0,
  maxBuyers: 1,
  minRunupBps: 0,
  maxRunupBps: 1500,
  buySlippageBps: 10000,
  tpBps: 1200,
  slBps: 600,
  trailArmBps: 600,
  trailBps: 500,
  maxHoldSlots: 20,
  exitOnDevSell: true,
  staleSlots: 120,
};

/** Curve fees: protocol 95 bps + creator 30 bps. */
const CURVE_FEE_BPS = 125n;

interface Coin {
  createSlot: number;
  creator: Pubkey;
  vq0: bigint;
  vt0: bigint;
  devBuy: bigint;
  buyers: Set<Pubkey>;
  devSold: boolean;
  lastTradeSlot: number;
  /** Never buy it again (exited, filtered out for good, or completed). */
  done: boolean;
}

interface Held {
  openedSlot: number;
  txPaid: bigint;
  best: bigint;
}

/** What selling `tokens` against (vq, vt) would pay, after curve fees. */
function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const gross = (tokens * vq) / (vt + tokens);
  return gross - (gross * CURVE_FEE_BPS + BPS - 1n) / BPS;
}

export function createStrategy(p: Params = DEFAULT_PARAMS) {
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  const selling = new Set<Pubkey>();
  const stake = BigInt(Math.round(p.stakeSol * 1e9));
  const minReal = BigInt(Math.round(p.minRealSol * 1e9));
  const maxReal = BigInt(Math.round(p.maxRealSol * 1e9));
  const maxDevBuy = BigInt(Math.round(p.maxDevBuySol * 1e9));

  const hasPending = (state: BotState, mint: Pubkey, side: 'buy' | 'sell'): boolean => {
    for (const po of state.pending.values()) {
      if (po.order.mint === mint && po.order.side === side) return true;
    }
    return false;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      // Fold this batch's events into the per-coin tape.
      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          coins.set(e.mint, {
            createSlot: e.slot,
            creator: e.creator,
            vq0: BigInt(e.virtual_quote_reserves),
            vt0: BigInt(e.virtual_token_reserves),
            devBuy: 0n,
            buyers: new Set(),
            devSold: false,
            lastTradeSlot: e.slot,
            done: false,
          });
        } else if (e.event === 'TradeEvent') {
          const coin = coins.get(e.mint);
          if (coin === undefined) continue;
          coin.lastTradeSlot = e.slot;
          const isDev = e.user === coin.creator;
          if (e.is_buy) {
            if (isDev && e.slot === coin.createSlot) coin.devBuy += BigInt(e.sol_amount);
            else if (!isDev) coin.buyers.add(e.user);
          } else if (isDev) {
            coin.devSold = true;
          }
        } else {
          // CompleteEvent: the coin graduated, never trade it again.
          const coin = coins.get(e.mint);
          if (coin !== undefined) coin.done = true;
        }
      }

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      const marks = new Map<Pubkey, { vq: bigint; vt: bigint }>();
      for (const m of batch.marks) {
        marks.set(m.mint, {
          vq: BigInt(m.virtual_quote_reserves),
          vt: BigInt(m.virtual_token_reserves),
        });
      }

      // Track fills: new positions, harness closes, tx fees paid.
      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          held.delete(f.mint);
          selling.delete(f.mint);
          continue;
        }
        const hp = held.get(f.mint);
        if (f.status !== 'rejected' && hp !== undefined) {
          hp.txPaid += BigInt(f.tx_fee_lamports);
        }
        if (f.side === 'buy' && f.status === 'filled' && hp === undefined) {
          held.set(f.mint, { openedSlot: f.slot, txPaid: BigInt(f.tx_fee_lamports), best: 0n });
        }
      }
      for (const mint of [...selling]) {
        if (!hasPending(state, mint, 'sell')) selling.delete(mint);
      }
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !selling.has(mint) && !hasPending(state, mint, 'buy')) {
          held.delete(mint);
        }
      }

      // Exits first: freeing a slot matters more than a new entry.
      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (selling.has(mint)) continue;
        const coin = coins.get(mint);
        let hp = held.get(mint);
        if (hp === undefined) {
          hp = { openedSlot: state.slot, txPaid: tx, best: 0n };
          held.set(mint, hp);
        }
        let mark = marks.get(mint);
        if (mark === undefined) {
          const cv = state.curves.get(mint);
          if (cv === undefined) continue;
          mark = { vq: cv.virtual_quote_reserves, vt: cv.virtual_token_reserves };
        }
        const value = sellValue(pos.token_amount, mark.vq, mark.vt) - tx;
        const basis = pos.cost_lamports + hp.txPaid;
        if (value > hp.best) hp.best = value;
        let exit = false;
        if (basis > 0n) {
          if (value * BPS >= basis * (BPS + BigInt(p.tpBps))) exit = true;
          if (value * BPS <= basis * (BPS - BigInt(p.slBps))) exit = true;
          if (
            hp.best * BPS >= basis * (BPS + BigInt(p.trailArmBps)) &&
            value * BPS <= hp.best * (BPS - BigInt(p.trailBps))
          ) {
            exit = true;
          }
        }
        if (state.slot - hp.openedSlot >= p.maxHoldSlots) exit = true;
        if (coin !== undefined) {
          if (p.exitOnDevSell && coin.devSold) exit = true;
          if (state.slot - coin.lastTradeSlot >= p.staleSlots) exit = true;
        }
        if (!exit) continue;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10000 });
        selling.add(mint);
        if (coin !== undefined) coin.done = true;
      }

      // Entries: one small buy per fresh launch that passes the rug filter.
      let free = state.freeCashLamports() - tx * BigInt(orders.length);
      let open = state.committedPositionCount();
      for (const [mint, coin] of coins) {
        if (orders.length >= cap) break;
        if (coin.done) continue;
        const age = state.slot - coin.createSlot;
        if (age < p.minAgeSlots) continue;
        if (age > p.maxAgeSlots) {
          coin.done = true;
          continue;
        }
        if (open >= state.hello.caps.max_open_positions) continue;
        if (hasPending(state, mint, 'buy')) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (coin.devSold) {
          coin.done = true;
          continue;
        }
        const rq = curve.real_quote_reserves;
        if (rq < minReal || rq > maxReal) continue;
        if (coin.devBuy > maxDevBuy) continue;
        if (coin.buyers.size < p.minBuyers || coin.buyers.size > p.maxBuyers) continue;
        const vq = curve.virtual_quote_reserves;
        const vt = curve.virtual_token_reserves;
        const runup = (vq * coin.vt0 * BPS) / (vt * coin.vq0);
        if (runup < BPS + BigInt(p.minRunupBps)) continue;
        if (runup > BPS + BigInt(p.maxRunupBps)) continue;
        const maxBuy = state.maxBuyLamports(mint);
        const amount = stake < maxBuy ? stake : maxBuy;
        if (amount <= 0n) continue;
        if (free < amount + tx) continue;
        orders.push({
          side: 'buy',
          mint,
          quote_lamports: amount,
          max_slippage_bps: p.buySlippageBps,
        });
        free -= amount + tx;
        open += 1;
        coin.done = true; // one shot per coin: no re-entry, no adds
      }
      return orders;
    },
  };
}

// ---------------------------------------------------------------------------
// Sizing helper kept beside the strategy for the next tuning pass.
//
// The live strategy stakes a fixed amount per coin. That is simple and
// matches how the replay was tuned, but it ignores how much free balance
// is left late in the window: with two slots of buying power remaining,
// a fixed stake either leaves SOL idle or crowds out the last entry once
// fees are counted. stakeForFreeBalance spreads whatever is free across
// the positions still allowed, never above the configured cap and never
// below the minimum that keeps a trade worth its transaction fee.
// It is exported for tests and for the parameter sweep; the shipped
// strategy does not call it yet, so replay numbers stay comparable
// with the run recorded in the README.
export function stakeForFreeBalance(
  freeSol: number,
  positionsLeft: number,
  capSol: number,
  minSol: number,
  feeSol: number,
): number {
  if (positionsLeft <= 0) return 0;
  const spendable = freeSol - feeSol * positionsLeft;
  if (spendable <= 0) return 0;
  const evenShare = spendable / positionsLeft;
  const capped = Math.min(evenShare, capSol);
  return capped >= minSol ? capped : 0;
}

// Drawdown guard sketch, also for the tuning pass: halt new entries
// once realized losses pass a fraction of the starting stack, instead
// of letting a bad hour compound. Returns true when trading may go on.
export function drawdownAllowsEntry(
  startSol: number,
  realizedPnlSol: number,
  maxLossFraction: number,
): boolean {
  if (startSol <= 0) return false;
  return realizedPnlSol >= -startSol * maxLossFraction;
}
