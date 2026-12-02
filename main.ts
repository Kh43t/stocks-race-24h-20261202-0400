// Senja Crest — a two-leg long-only bot for the stocks-race-24h-20261202-0400
// bars-replay/v1 window (NVDAX, QQQX, SPYX, TSLAX, 1-minute bars, $1000 USDC).
//
// One independent state machine per symbol, two entry legs sharing a single
// position slot per symbol (breakout wins when both fire on the same bar):
//
//   breakout leg: buy when the close crosses above the rolling 240-bar high
//     of the closes before it; sell at +400 bps over cost, on a 150 bps
//     trailing stop below the highest close since entry, at -100 bps under
//     cost, or after 180 bars held.
//   mean-reversion leg: buy when the close sits 40 bps or more below the
//     10-bar SMA of closes; sell at +100 bps over cost, at -80 bps under
//     cost, or after 60 bars held.
//
// Guards: no entries before 245 bars of history (the 240-bar high needs a
// full window) and none after bar 1200 (a trade entered later has almost no
// time to reach its take-profit before the final flatten). Exits run to the
// end. Every buy risks at most half of equity; sells always empty the
// position. All arithmetic is integer (BigInt); no clock, no randomness, no
// network, no files, no environment reads — the bar time in each batch is
// the only time the bot knows.
import * as fs from "node:fs";
import * as readline from "node:readline";

const BPS = 10000n;
const WARMUP_BARS = 245;
const LAST_ENTRY_BAR = 1200;
const ROLL_HIGH_BARS = 240;
const SMA_BARS = 10;
const MR_DIP_BPS = 40n;
const MR_TP_BPS = 100n;
const MR_SL_BPS = 80n;
const MR_HOLD_BARS = 60;
const BO_TP_BPS = 400n;
const BO_TRAIL_BPS = 150n;
const BO_SL_BPS = 100n;
const BO_HOLD_BARS = 180;
const SIZE_BPS = 5000n;
const BUY_MAX_SLIP_BPS = 100;
const SELL_MAX_SLIP_BPS = 300;
const MIN_NOTIONAL = 1000000n;

type Leg = "bo" | "mr";

interface SymState {
  symbol: string;
  closes: bigint[];
  lastClose: bigint;
  leg: Leg | null;
  entryBar: number;
  peak: bigint;
  pendingLeg: Leg | null;
  pendingPeak: bigint;
}

interface Order {
  side: string;
  client_id: string;
  symbol: string;
  notional_quote_units?: string;
  qty?: string;
  max_slippage_bps: number;
}

const states = new Map<string, SymState>();
let symbolOrder: string[] = [];
let firstCloseMs = 0n;
let orderCounter = 0;

function rollHighBefore(st: SymState, bar: number): bigint | null {
  const from = bar - ROLL_HIGH_BARS;
  if (from < 0) return null;
  let hi = st.closes[from];
  for (let i = from + 1; i < bar; i++) {
    if (st.closes[i] > hi) hi = st.closes[i];
  }
  return hi;
}

function smaSum(st: SymState, bar: number): bigint {
  let sum = 0n;
  for (let i = bar - SMA_BARS + 1; i <= bar; i++) sum += st.closes[i];
  return sum;
}

function positionValue(qty: bigint, close: bigint): bigint {
  // qty raw units (8 decimals) * price (7 decimals) -> micro-USDC (6 decimals)
  return (qty * close) / 1000000000n;
}

function main(): void {
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  rl.on("line", (line: string) => {
    const text = line.trim();
    if (text.length === 0) return;
    const msg = JSON.parse(text) as Record<string, unknown>;
    if (msg.type === "hello") {
      const hello = msg as unknown as {
        symbols: { symbol: string }[];
        first_close_ms: number;
      };
      symbolOrder = hello.symbols.map((s) => s.symbol);
      firstCloseMs = BigInt(hello.first_close_ms);
      for (const s of hello.symbols) {
        states.set(s.symbol, {
          symbol: s.symbol,
          closes: [],
          lastClose: 0n,
          leg: null,
          entryBar: -1,
          peak: 0n,
          pendingLeg: null,
          pendingPeak: 0n,
        });
      }
      return;
    }
    if (msg.type === "done") {
      process.exit(0);
    }
    if (msg.type !== "batch") return;
    const batch = msg as unknown as {
      seq: number;
      t: number;
      bars: { symbol: string; c: string }[];
      fills: { client_id: string; symbol: string; status: string }[];
      account: {
        cash_quote_units: string;
        equity_quote_units: string;
        positions: { symbol: string; qty: string; cost_quote_units: string }[];
      };
    };
    const bar = Number((BigInt(batch.t) - firstCloseMs) / 60000n);
    const barBySymbol = new Map<string, bigint>();
    for (const b of batch.bars) barBySymbol.set(b.symbol, BigInt(b.c));
    for (const sym of symbolOrder) {
      const st = states.get(sym)!;
      const close = barBySymbol.get(sym) ?? st.lastClose;
      while (st.closes.length <= bar) st.closes.push(st.lastClose);
      st.closes[bar] = close;
      st.lastClose = close;
    }
    // A rejected buy leaves no position: forget the leg it would have had.
    for (const f of batch.fills) {
      if (f.status === "rejected" && f.client_id.startsWith("sr-b")) {
        const st = states.get(f.symbol);
        if (st) {
          st.pendingLeg = null;
          st.pendingPeak = 0n;
        }
      }
    }
    const held = new Map<string, { qty: bigint; cost: bigint }>();
    for (const p of batch.account.positions) {
      held.set(p.symbol, { qty: BigInt(p.qty), cost: BigInt(p.cost_quote_units) });
    }
    // A position that just appeared was filled on this bar: adopt the leg
    // of the buy that opened it and seed the trailing peak from the higher
    // of the decision bar's close and this bar's close.
    for (const sym of symbolOrder) {
      const st = states.get(sym)!;
      const pos = held.get(sym);
      if (pos && pos.qty > 0n && st.leg === null) {
        st.leg = st.pendingLeg ?? "bo";
        st.entryBar = bar;
        st.peak = st.pendingPeak > st.lastClose ? st.pendingPeak : st.lastClose;
        st.pendingLeg = null;
        st.pendingPeak = 0n;
      }
      if ((!pos || pos.qty === 0n) && st.leg !== null) {
        st.leg = null;
        st.entryBar = -1;
        st.peak = 0n;
      }
    }
    const orders: Order[] = [];
    let cashLeft = BigInt(batch.account.cash_quote_units);
    const equity = BigInt(batch.account.equity_quote_units);
    for (const sym of symbolOrder) {
      const st = states.get(sym)!;
      const close = st.closes[bar];
      const pos = held.get(sym);
      if (pos && pos.qty > 0n && st.leg !== null) {
        const value = positionValue(pos.qty, close);
        let sell = false;
        if (st.leg === "bo") {
          if (close > st.peak) st.peak = close;
          if (value * BPS >= pos.cost * (BPS + BO_TP_BPS)) sell = true;
          else if (close * BPS <= st.peak * (BPS - BO_TRAIL_BPS)) sell = true;
          else if (value * BPS <= pos.cost * (BPS - BO_SL_BPS)) sell = true;
          else if (bar - st.entryBar >= BO_HOLD_BARS) sell = true;
        } else {
          if (value * BPS >= pos.cost * (BPS + MR_TP_BPS)) sell = true;
          else if (value * BPS <= pos.cost * (BPS - MR_SL_BPS)) sell = true;
          else if (bar - st.entryBar >= MR_HOLD_BARS) sell = true;
        }
        if (sell) {
          orderCounter += 1;
          orders.push({
            side: "sell",
            client_id: `sr-s${orderCounter}`,
            symbol: sym,
            qty: pos.qty.toString(),
            max_slippage_bps: SELL_MAX_SLIP_BPS,
          });
        }
        continue;
      }
      if (bar < WARMUP_BARS || bar > LAST_ENTRY_BAR) continue;
      const prevClose = st.closes[bar - 1];
      const high = rollHighBefore(st, bar);
      let leg: Leg | null = null;
      if (high !== null && close >= high && prevClose < high) {
        leg = "bo";
      } else if (close * 100000n < smaSum(st, bar) * (BPS - MR_DIP_BPS)) {
        leg = "mr";
      }
      if (leg === null) continue;
      let notional = (equity * SIZE_BPS) / BPS;
      if (notional > cashLeft) notional = cashLeft;
      if (notional < MIN_NOTIONAL) continue;
      cashLeft -= notional;
      orderCounter += 1;
      orders.push({
        side: "buy",
        client_id: `sr-b${orderCounter}`,
        symbol: sym,
        notional_quote_units: notional.toString(),
        max_slippage_bps: BUY_MAX_SLIP_BPS,
      });
      st.pendingLeg = leg;
      st.pendingPeak = close;
    }
    fs.writeSync(
      1,
      JSON.stringify({ type: "reply", seq: batch.seq, orders }) + "\n",
    );
  });
}

main();
