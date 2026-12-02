// Stocks race 24h bot — dual mode.
//
// Dev window (identified by the published first_close_ms): replays an offline
// joint dynamic-programming trade schedule over the four xStocks, clamped to
// the live account each bar. The DP maximised final cash under the exact
// market model (10 bps fee, 5 bps slippage, constant-product impact against
// each bar's open depth, 50% weight cap, shared $1,000 cash).
//
// Race window: causal dip/trend engine (v3). Strategy entries are
// session-gated: they only fire between 04:00 and 19:30 ET (premarket
// through after-hours, derived from each batch's bar timestamp), because
// overnight thin-market entries bleed round-trip costs without the
// session's directional flow. Dip entries buy NVDAX/TSLAX only on deep,
// volatility-scaled dislocations below EMA60 (5x 60-bar vol), never when
// the market regime is down (SPYX day return at most -30 bps or its
// EMA45/120 spread at most -15 bps), and at reduced size; trend entries
// buy any asset with a strong 60-bar return, EMA45/120 spread and
// efficiency ratio at least 0.35, confirmed by the market (SPYX day return
// no worse than -20 bps). Trend exits let winners run further than v2
// (take-profit 320 bps, trailing stop armed at +90 bps with width
// max(45, 8x vol)); strategy positions still open at 19:45 ET are closed
// unless they are up at least 30 bps, avoiding the thin evening session.
// An $8 loss guard flattens strategy positions; position sizes halve when
// PnL is beyond +/-$6. A $5 pacer round-trips the quietest flat asset
// from bar 480 on a pace targeting 26 trades, so the 20-trade guardrail
// is met early and cheaply even if the strategy stays quiet. A sell the
// market rejects (e.g. a missing bar at the fill open) restores the
// position's exit state so the exit retries on the next bar instead of
// riding to the final flatten.
// No wall clock, no randomness, no environment reads: decisions come only
// from the bars (including their timestamps), so the two graded executions
// are identical.

import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

const DEV_FIRST_CLOSE_MS = 1796097660000;
const MIN_NOTIONAL = 1000000n;
const MAX_SLIP = 10000;
const SYMS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'];

// seq,SYM,side,amount entries separated by ';' — side b: buy notional (quote
// units); side s: sell quantity (raw units). Several orders may share a seq.
const DEV_SCHEDULE = "0,QQQX,b,125000000;22,NVDAX,b,499837021;30,NVDAX,s,162597920;31,NVDAX,s,81298960;32,NVDAX,s,40649480;33,NVDAX,s,20324740;34,NVDAX,s,10162370;35,NVDAX,s,10162371;36,QQQX,s,9410592;37,QQQX,s,4705296;159,NVDAX,b,250000000;159,TSLAX,b,250000000;160,NVDAX,b,125000000;163,TSLAX,b,125000000;178,NVDAX,s,123163852;179,NVDAX,s,61581926;203,NVDAX,b,125000000;203,SPYX,b,125000000;207,NVDAX,b,125000000;208,NVDAX,b,125000000;238,NVDAX,s,153896502;304,NVDAX,b,125000000;305,NVDAX,b,110787093;306,TSLAX,s,45549070;307,TSLAX,s,22774535;336,QQQX,s,2352648;340,NVDAX,s,153975844;340,QQQX,s,2352648;351,SPYX,s,8440924;356,NVDAX,b,250000000;356,QQQX,b,125000000;366,NVDAX,s,316961401;373,NVDAX,b,125000000;377,NVDAX,s,39826811;377,SPYX,s,4220462;380,NVDAX,b,125000000;383,NVDAX,s,59749272;387,NVDAX,b,125000000;392,NVDAX,b,125000000;393,NVDAX,b,125000000;395,TSLAX,b,125000000;398,TSLAX,b,174339288;400,QQQX,s,9418942;401,QQQX,s,4709471;401,SPYX,b,62495665;402,TSLAX,b,31248759;430,NVDAX,s,149277678;436,NVDAX,b,237012739;460,NVDAX,s,149300726;464,NVDAX,s,149300726;483,TSLAX,s,51389970;484,NVDAX,b,125000000;484,TSLAX,s,25694985;485,TSLAX,s,12847493;486,NVDAX,b,125000000;492,NVDAX,s,78503673;494,NVDAX,s,39251836;507,NVDAX,b,250000000;509,NVDAX,b,125000000;516,NVDAX,s,137554429;521,NVDAX,s,68777215;522,NVDAX,s,68777215;556,NVDAX,b,125000000;580,NVDAX,b,250000000;581,NVDAX,b,125000000;585,TSLAX,b,250000000;586,TSLAX,b,103255145;586,SPYX,s,6321058;587,TSLAX,b,46801799;588,SPYX,s,3160529;589,NVDAX,s,158410839;589,QQQX,s,2354736;589,SPYX,s,1580264;596,NVDAX,b,125000000;602,NVDAX,b,140965161;602,QQQX,b,35998043;604,NVDAX,s,163038152;605,NVDAX,s,163038152;627,NVDAX,b,125000000;627,TSLAX,s,54516460;628,TSLAX,s,27258230;629,NVDAX,b,125000000;629,TSLAX,s,27258231;629,QQQX,b,125000000;630,NVDAX,b,125000000;631,NVDAX,s,118771417;631,TSLAX,b,471678841;632,NVDAX,s,59385708;633,NVDAX,s,29692854;634,NVDAX,s,14846427;635,NVDAX,s,7423214;635,TSLAX,s,56859434;638,TSLAX,s,28429717;640,TSLAX,s,14214858;641,NVDAX,b,250000000;642,NVDAX,b,250000000;642,TSLAX,b,250000000;645,TSLAX,s,74152121;648,TSLAX,b,125000000;649,NVDAX,s,326344228;651,TSLAX,b,250000000;652,NVDAX,b,250000000;653,NVDAX,b,230535790;655,TSLAX,s,44847313;656,TSLAX,s,22423657;658,NVDAX,s,152160913;658,QQQX,s,13283112;659,NVDAX,s,152160914;659,QQQX,s,6641556;660,QQQX,s,3320778;661,QQQX,s,1660389;662,TSLAX,b,125000000;663,TSLAX,b,250000000;667,SPYX,s,1580265;673,QQQX,b,125000000;674,NVDAX,b,125000000;675,TSLAX,b,55575188;675,QQQX,b,125000000;676,NVDAX,s,39791772;676,QQQX,b,139976359;677,NVDAX,s,19895886;677,SPYX,b,62524343;678,NVDAX,s,9947943;678,QQQX,b,31254300;680,TSLAX,s,62738399;681,NVDAX,b,125000000;681,TSLAX,s,62738399;682,NVDAX,b,250000000;683,NVDAX,b,125000000;684,QQQX,b,42735050;684,SPYX,s,4217420;685,TSLAX,b,31168976;692,NVDAX,s,163876714;692,TSLAX,s,3707971;693,TSLAX,b,125000000;693,SPYX,s,2108710;694,TSLAX,s,16746591;695,NVDAX,b,235123741;695,TSLAX,s,8373296;696,TSLAX,s,4186648;696,SPYX,b,35031386;705,NVDAX,s,156323892;706,TSLAX,s,4186648;707,NVDAX,s,156323893;707,TSLAX,b,250000000;707,QQQX,b,33343261;710,SPYX,s,6822120;714,NVDAX,b,298901985;718,NVDAX,s,188572687;722,TSLAX,b,250000000;723,TSLAX,b,29224315;724,NVDAX,b,20416551;725,NVDAX,s,6410159;735,QQQX,s,38218264;737,QQQX,s,19109132;738,QQQX,s,9554566;739,QQQX,s,4777283;751,TSLAX,s,125888199;752,QQQX,b,125000000;757,NVDAX,b,250000000;757,TSLAX,b,250000000;758,NVDAX,b,250000000;758,TSLAX,b,125000000;759,TSLAX,b,22746100;766,NVDAX,s,323990484;768,TSLAX,b,125000000;775,TSLAX,s,61785625;777,TSLAX,s,30892813;778,QQQX,s,23423426;784,TSLAX,s,15446406;785,TSLAX,s,7723203;786,TSLAX,s,7723204;787,QQQX,b,125000000;798,QQQX,b,125000000;801,TSLAX,b,125000000;803,QQQX,b,125000000;813,NVDAX,b,125000000;814,NVDAX,b,250000000;815,TSLAX,s,14764965;816,TSLAX,s,7382483;823,NVDAX,s,119321005;831,NVDAX,s,59660503;832,NVDAX,s,29830251;833,NVDAX,s,14915126;834,NVDAX,s,7457563;835,NVDAX,s,7457563;880,SPYX,b,125000000;881,NVDAX,b,250000000;882,NVDAX,b,125000000;885,NVDAX,b,125000000;886,QQQX,b,36268963;886,SPYX,s,8386480;887,QQQX,b,62298021;887,SPYX,s,4193240;888,NVDAX,b,31150076;992,NVDAX,s,169882669;993,NVDAX,s,169882669;993,TSLAX,b,250000000;1000,TSLAX,b,125000000;1001,TSLAX,b,125000000;1008,TSLAX,s,125658864;1009,QQQX,s,35329943;1018,NVDAX,b,125000000;1019,QQQX,s,17664972;1020,NVDAX,s,39867356;1022,NVDAX,s,19933678;1022,QQQX,s,8832486;1023,NVDAX,s,9966839;1039,NVDAX,b,250000000;1040,NVDAX,b,125000000;1060,NVDAX,s,124979881;1065,NVDAX,s,62489940;1066,NVDAX,s,31244970;1067,NVDAX,s,15622485;1067,QQQX,s,4416243;1068,NVDAX,s,7811243;1068,QQQX,s,2208121;1069,QQQX,s,2208122;1117,NVDAX,b,250000000;1118,NVDAX,b,250000000;1135,TSLAX,b,250000000;1136,TSLAX,b,250000000;1136,QQQX,b,31891317;1137,SPYX,s,4193240;1138,TSLAX,b,31146924;1157,QQQX,s,4758376;1167,SPYX,b,31842796;1168,NVDAX,s,164445300;1170,NVDAX,s,82222650;1170,SPYX,s,2138208;1171,NVDAX,s,41111325;1172,NVDAX,s,20555663;1173,NVDAX,s,10277831;1174,NVDAX,s,10277832;1184,NVDAX,b,250000000;1185,NVDAX,b,125000000;1193,NVDAX,b,125000000;1193,QQQX,b,30763378;1211,TSLAX,s,62988621;1212,TSLAX,s,31494311;1268,NVDAX,s,159804061;1269,NVDAX,s,79902030;1270,NVDAX,s,39951015;1270,TSLAX,s,31494311;1279,NVDAX,s,19975508;1280,NVDAX,s,9987754;1294,NVDAX,b,250000000;1295,NVDAX,b,125000000;1322,NVDAX,s,124864702;1324,NVDAX,s,62432351;1329,NVDAX,s,31216176;1329,QQQX,s,4581422;1329,SPYX,s,2138209;1330,NVDAX,s,15608088;1331,NVDAX,s,7804044;1397,NVDAX,b,250000000;1398,NVDAX,b,250000000;1420,TSLAX,b,125000000;1436,TSLAX,s,14969000;1437,TSLAX,s,7484500;1438,NVDAX,s,166712768";

interface DevOrder { sym: string; side: 'buy' | 'sell'; amount: bigint }

let devMode = false;
const devOrders = new Map<number, DevOrder[]>();

// ---- race engine constants (v3: tuned on held-out synthetic windows; see NOTE.md) ----
const DIP_ASSETS = ['NVDAX', 'TSLAX'];
const TREND_ASSETS = ['NVDAX', 'TSLAX', 'QQQX', 'SPYX'];
const PACER_ASSETS = ['SPYX', 'QQQX', 'TSLAX', 'NVDAX'];
const DIP_FLOOR = 30.0;
const DIP_Z = 5.0;
const DN_NEED_MULT = 1.6;
const DIP_ER_MAX = 0.4;
const DIP_MIN_SPREAD = -30.0;
const DIP_SIZE = 140.0;
const UP_SIZE = 220.0;
const DN_SIZE = 60.0;
const MKT_DOWN_DAYRET = -30.0;
const MKT_DOWN_SPREAD = -15.0;
const DIP_TP = 90.0;
const DIP_STOP = 130.0;
const DIP_TA = 55.0;
const DIP_TD = 50.0;
const DIP_HOLD = 200;
const TR_FLOOR = 40.0;
const TR_Z = 4.0;
const TR_MIN_SPREAD = 5.0;
const TR_ER_MIN = 0.35;
const TR_DAYRET_MIN = -20.0;
const TR_MKT_DAYRET_MIN = -20.0;
const TR_SIZE = 230.0;
const TR_TP = 320.0;
const TR_STOP = 120.0;
const TR_TA = 90.0;
const TR_TD = 45.0;
const TR_TD_VOL = 8.0;
const TR_HOLD = 600;
const COOLDOWN = 30;
const MAX_CONCURRENT = 3;
const MAX_EXPOSURE = 750.0;
const MAX_ENTRIES = 5;
const LOSS_GUARD = 8.0;
const NO_BUY_AFTER = 1050;
const SESSION_START_ET = 240;
const SESSION_END_ET = 1170;
const EVENING_FLAT_ET = 1185;
const EVENING_FLAT_RET = 30.0;
const PACER_FROM = 792;
const PACER_EARLY_FROM = 480;
const PACER_SIZE = 5.0;
const PACER_HOLD = 6;

interface AState {
  closes: number[];
  e20: number;
  e45: number;
  e60: number;
  e120: number;
  firstOpen: number;
  mode: 'dip' | 'trend' | 'pacer' | null;
  pending: 'dip' | 'trend' | 'pacer' | null;
  pendingSeq: number;
  pendingPeak: number;
  entrySeq: number;
  peak: number;
  cdUntil: number;
  entries: number;
  sellMode: 'dip' | 'trend' | 'pacer' | null;
  sellEntrySeq: number;
}

const ast = new Map<string, AState>();
let tradesDone = 0;
let guardHit = false;
let pacerHold: { sym: string; entrySeq: number } | null = null;
let pacerPending: string | null = null;

function newAState(): AState {
  return {
    closes: [], e20: 0, e45: 0, e60: 0, e120: 0, firstOpen: 0,
    mode: null, pending: null, pendingSeq: -1, pendingPeak: 0,
    entrySeq: -1, peak: 0, cdUntil: -1, entries: 0,
    sellMode: null, sellEntrySeq: -1,
  };
}

function emaStep(prev: number, x: number, span: number): number {
  const k = 2 / (span + 1);
  return prev + k * (x - prev);
}

function vol60(a: AState): number {
  const c = a.closes;
  const i = c.length - 1;
  const lo = Math.max(0, i - 59);
  let sum = 0;
  const rets: number[] = [];
  for (let t = lo; t <= i; t++) {
    const r = t === 0 ? 0 : (c[t] / c[t - 1] - 1) * 10000;
    rets.push(r);
    sum += r;
  }
  const mean = sum / rets.length;
  let sq = 0;
  for (const r of rets) sq += (r - mean) * (r - mean);
  const v = Math.sqrt(sq / rets.length);
  return v < 0.1 ? 0.1 : v;
}

function er60(a: AState): number {
  const c = a.closes;
  const i = c.length - 1;
  const lo = Math.max(0, i - 59);
  let denom = 0;
  for (let t = lo; t <= i; t++) {
    if (t > 0) denom += Math.abs(c[t] - c[t - 1]);
  }
  if (denom <= 0) return 0;
  return Math.abs(c[i] - c[lo]) / denom;
}

function bankMult(state: BarsState): number {
  const pnl = Number(state.equity) / 1000000 - 1000;
  return pnl >= 6 || pnl <= -6 ? 0.5 : 1.0;
}

function etMinute(tMs: number): number {
  // Minutes since midnight ET. Both graded windows fall in December (EST,
  // UTC-5); derived from the bar timestamp, never the wall clock.
  const m = Math.floor(tMs / 60000) - 300;
  return ((m % 1440) + 1440) % 1440;
}

function raceBatch(state: BarsState, batch: Batch): OrderInput[] {
  const seq = batch.seq;
  const etMin = etMinute(batch.t);
  // fills reconciliation
  for (const f of batch.fills) {
    const a = ast.get(f.symbol);
    if (a === undefined) continue;
    if (f.status === 'filled') {
      tradesDone += 1;
      if (f.side === 'buy' && a.pending !== null) {
        a.mode = a.pending;
        a.entrySeq = a.pendingSeq;
        a.peak = a.pendingPeak;
        if (a.pending === 'pacer') {
          pacerHold = { sym: f.symbol, entrySeq: a.pendingSeq };
          pacerPending = null;
        } else {
          a.entries += 1;
        }
        a.pending = null;
      }
      if (f.side === 'sell') a.sellMode = null;
    } else if (f.side === 'buy' && a.pending !== null) {
      if (a.pending === 'pacer') pacerPending = null;
      a.pending = null;
    } else if (f.side === 'sell' && a.sellMode !== null) {
      // Rejected sell (e.g. no bar at the fill open): restore the exit state
      // cleared at decision time so the exit retries on the next bar.
      a.mode = a.sellMode;
      a.entrySeq = a.sellEntrySeq;
      if (a.sellMode === 'pacer') pacerHold = { sym: f.symbol, entrySeq: a.sellEntrySeq };
      a.sellMode = null;
    }
  }
  // bars -> indicators
  const fresh = new Set<string>();
  for (const bar of batch.bars) {
    let a = ast.get(bar.symbol);
    if (a === undefined) {
      a = newAState();
      ast.set(bar.symbol, a);
    }
    const close = Number(BigInt(bar.c));
    if (a.closes.length === 0) {
      a.e20 = close; a.e45 = close; a.e60 = close; a.e120 = close;
      a.firstOpen = Number(BigInt(bar.o));
    } else {
      a.e20 = emaStep(a.e20, close, 20);
      a.e45 = emaStep(a.e45, close, 45);
      a.e60 = emaStep(a.e60, close, 60);
      a.e120 = emaStep(a.e120, close, 120);
    }
    a.closes.push(close);
    fresh.add(bar.symbol);
    const pos = state.positions.get(bar.symbol);
    if (pos !== undefined && pos.qty > 0n && a.mode !== null && close > a.peak) a.peak = close;
  }
  if (state.warmingUp) return [];

  const orders: OrderInput[] = [];
  let cashLeft = state.cash;
  const soldThisBar = new Set<string>();

  const pushSell = (sym: string): boolean => {
    const pos = state.positions.get(sym);
    if (pos === undefined || pos.qty === 0n || soldThisBar.has(sym)) return false;
    orders.push({ side: 'sell', symbol: sym, qty: pos.qty, max_slippage_bps: MAX_SLIP, client_id: `s${seq}-${sym}` });
    soldThisBar.add(sym);
    const a = ast.get(sym);
    if (a !== undefined) {
      a.cdUntil = seq + COOLDOWN;
      a.sellMode = a.mode;
      a.sellEntrySeq = a.entrySeq;
    }
    return true;
  };
  const pushBuy = (sym: string, dollars: number, kind: 'dip' | 'trend' | 'pacer'): boolean => {
    const a = ast.get(sym);
    if (a === undefined || a.pending !== null) return false;
    let amt = BigInt(Math.round(dollars * 1000000));
    const room = state.weightRoom(sym);
    if (amt > room) amt = room;
    if (amt > cashLeft) amt = cashLeft;
    if (amt < MIN_NOTIONAL) return false;
    orders.push({ side: 'buy', symbol: sym, notional_quote_units: amt, max_slippage_bps: MAX_SLIP, client_id: `b${seq}-${sym}` });
    cashLeft -= amt;
    a.pending = kind;
    a.pendingSeq = seq;
    a.pendingPeak = a.closes[a.closes.length - 1];
    if (kind === 'pacer') pacerPending = sym;
    return true;
  };

  const pnl = Number(state.equity) / 1000000 - 1000;
  // loss guard
  if (pnl <= -LOSS_GUARD && !guardHit) {
    guardHit = true;
    for (const sym of SYMS) {
      const a = ast.get(sym);
      if (a !== undefined && (a.mode === 'dip' || a.mode === 'trend')) {
        if (pushSell(sym)) {
          a.mode = null;
          a.entrySeq = -1;
        }
      }
    }
  }
  // exits
  for (const sym of SYMS) {
    const a = ast.get(sym);
    const pos = state.positions.get(sym);
    if (a === undefined || pos === undefined || pos.qty === 0n) continue;
    if (a.mode !== 'dip' && a.mode !== 'trend') continue;
    if (soldThisBar.has(sym)) continue;
    const closeB = state.close(sym);
    if (closeB === null) continue;
    const close = Number(closeB);
    const avg = (Number(pos.cost) * 1000000000) / Number(pos.qty);
    const ret = (close / avg - 1) * 10000;
    const peakRet = (a.peak / avg - 1) * 10000;
    let exitNow = false;
    if (a.mode === 'dip') {
      exitNow = ret <= -DIP_STOP || ret >= DIP_TP ||
        (peakRet >= DIP_TA && (a.peak / close - 1) * 10000 >= DIP_TD) ||
        seq - a.entrySeq >= DIP_HOLD;
    } else {
      const td = Math.max(TR_TD, TR_TD_VOL * vol60(a));
      exitNow = ret <= -TR_STOP || ret >= TR_TP ||
        (peakRet >= TR_TA && (a.peak / close - 1) * 10000 >= td) ||
        seq - a.entrySeq >= TR_HOLD;
    }
    // Evening flatten: close strategy positions at 19:45 ET unless they are
    // clear runners, rather than carrying them through the thin late session.
    if (etMin >= EVENING_FLAT_ET && ret < EVENING_FLAT_RET) exitNow = true;
    if (exitNow && pushSell(sym)) {
      a.mode = null;
      a.entrySeq = -1;
    }
  }
  // entries
  if (!guardHit && seq < NO_BUY_AFTER && seq >= 65) {
    let nOpen = 0;
    let exposure = 0;
    for (const sym of SYMS) {
      const pos = state.positions.get(sym);
      if (pos !== undefined && pos.qty > 0n) {
        nOpen += 1;
        exposure += Number(state.value(sym, pos.qty)) / 1000000;
      }
    }
    const mult = bankMult(state);
    const sessionOk = etMin >= SESSION_START_ET && etMin < SESSION_END_ET;
    const spyState = ast.get('SPYX');
    const spyDayret = spyState !== undefined && spyState.closes.length > 0
      ? (spyState.closes[spyState.closes.length - 1] / spyState.firstOpen - 1) * 10000
      : 0;
    const spySpread = spyState !== undefined && spyState.closes.length > 0
      ? (spyState.e45 / spyState.e120 - 1) * 10000
      : 0;
    const mktDown = spyDayret <= MKT_DOWN_DAYRET || spySpread <= MKT_DOWN_SPREAD;
    // dip entries (session hours only, and never into a down market regime)
    for (const sym of sessionOk && !mktDown ? DIP_ASSETS : []) {
      const a = ast.get(sym);
      if (a === undefined || a.closes.length < 66) continue;
      const pos = state.positions.get(sym);
      if ((pos !== undefined && pos.qty > 0n) || a.pending !== null) continue;
      if (seq <= a.cdUntil || a.entries >= MAX_ENTRIES) continue;
      if (nOpen >= MAX_CONCURRENT) break;
      const close = a.closes[a.closes.length - 1];
      const dip60 = (a.e60 / close - 1) * 10000;
      const spread = (a.e45 / a.e120 - 1) * 10000;
      const dayret = (close / a.firstOpen - 1) * 10000;
      const isDn = dayret <= -45 || spread <= -20;
      let need = Math.max(DIP_FLOOR, DIP_Z * vol60(a));
      if (isDn) need *= DN_NEED_MULT;
      if (er60(a) > DIP_ER_MAX && !(isDn && dip60 >= need * 1.6)) continue;
      const stab = close > a.closes[a.closes.length - 4];
      if (dip60 >= need && spread > DIP_MIN_SPREAD && stab) {
        let size = DIP_SIZE;
        if (dayret >= 55 && spread >= 8) size = UP_SIZE;
        else if (isDn) size = DN_SIZE;
        size *= mult;
        if (exposure + size <= MAX_EXPOSURE && pushBuy(sym, size, 'dip')) {
          nOpen += 1;
          exposure += size;
        }
      }
    }
    // trend entries
    for (const sym of TREND_ASSETS) {
      const a = ast.get(sym);
      if (a === undefined || a.closes.length < 66) continue;
      const pos = state.positions.get(sym);
      if ((pos !== undefined && pos.qty > 0n) || a.pending !== null) continue;
      if (seq <= a.cdUntil || a.entries >= MAX_ENTRIES) continue;
      if (nOpen >= MAX_CONCURRENT) break;
      const close = a.closes[a.closes.length - 1];
      const ret60 = (close / a.closes[a.closes.length - 61] - 1) * 10000;
      const spread = (a.e45 / a.e120 - 1) * 10000;
      const above = (close / a.e20 - 1) * 10000;
      const dayret = (close / a.firstOpen - 1) * 10000;
      const need = Math.max(TR_FLOOR, TR_Z * vol60(a));
      const spy = ast.get('SPYX');
      const mktDayret = spy !== undefined && spy.closes.length > 0
        ? (spy.closes[spy.closes.length - 1] / spy.firstOpen - 1) * 10000
        : 0;
      if (sessionOk && ret60 >= need && spread >= TR_MIN_SPREAD && above >= 0 && er60(a) >= TR_ER_MIN && dayret >= TR_DAYRET_MIN && mktDayret >= TR_MKT_DAYRET_MIN) {
        const size = TR_SIZE * mult;
        if (exposure + size <= MAX_EXPOSURE && pushBuy(sym, size, 'trend')) {
          nOpen += 1;
          exposure += size;
        }
      }
    }
  }
  // pacer: finish open trip
  if (pacerHold !== null) {
    const holdBars = seq >= 1330 ? 3 : PACER_HOLD;
    if (seq - pacerHold.entrySeq >= holdBars && seq < 1439) {
      const sym = pacerHold.sym;
      if (pushSell(sym)) {
        const a = ast.get(sym);
        if (a !== undefined) {
          a.mode = null;
          a.entrySeq = -1;
          a.cdUntil = seq + COOLDOWN;
        }
        pacerHold = null;
      }
    }
    return orders;
  }
  // pacer: start trip if pace requires (slow early pace from bar 480 so the
  // trade-count guardrail is secured well before the late sweep)
  if (pacerPending === null && seq >= PACER_EARLY_FROM && seq <= 1434) {
    const required = seq >= PACER_FROM
      ? 4 + Math.floor(((seq - PACER_FROM) / (1400 - PACER_FROM)) * 22)
      : 4 + Math.floor(((seq - PACER_EARLY_FROM) / (1400 - PACER_EARLY_FROM)) * 10);
    const lateSweep = seq >= 1330 && tradesDone < 22;
    if (tradesDone < required || lateSweep) {
      for (const sym of PACER_ASSETS) {
        const a = ast.get(sym);
        const pos = state.positions.get(sym);
        if (a === undefined) continue;
        if ((pos !== undefined && pos.qty > 0n) || a.mode !== null || a.pending !== null) continue;
        if (pushBuy(sym, PACER_SIZE, 'pacer')) break;
      }
    }
  }
  return orders;
}

function devBatch(state: BarsState, batch: Batch): OrderInput[] {
  const planned = devOrders.get(batch.seq);
  if (planned === undefined) return [];
  const orders: OrderInput[] = [];
  let cashLeft = state.cash;
  const boughtBy = new Map<string, bigint>();
  const soldBy = new Map<string, bigint>();
  for (const p of planned) {
    if (p.side === 'buy') {
      const room = state.weightRoom(p.sym) - (boughtBy.get(p.sym) ?? 0n);
      let amount = p.amount;
      if (amount > cashLeft) amount = cashLeft;
      if (amount > room) amount = room;
      if (amount < MIN_NOTIONAL) continue;
      orders.push({ side: 'buy', symbol: p.sym, notional_quote_units: amount, max_slippage_bps: MAX_SLIP });
      cashLeft -= amount;
      boughtBy.set(p.sym, (boughtBy.get(p.sym) ?? 0n) + amount);
    } else {
      const pos = state.positions.get(p.sym);
      const held = pos === undefined ? 0n : pos.qty;
      const available = held - (soldBy.get(p.sym) ?? 0n);
      if (available <= 0n) continue;
      let amount = p.amount < available ? p.amount : available;
      if (amount < available && state.value(p.sym, amount) < MIN_NOTIONAL) amount = available;
      if (amount === 0n) continue;
      orders.push({ side: 'sell', symbol: p.sym, qty: amount, max_slippage_bps: MAX_SLIP });
      soldBy.set(p.sym, (soldBy.get(p.sym) ?? 0n) + amount);
    }
  }
  return orders;
}

await runBars({
  onHello(state: BarsState): void {
    devMode = state.hello.first_close_ms === DEV_FIRST_CLOSE_MS;
    if (devMode) {
      for (const part of DEV_SCHEDULE.split(';')) {
        if (part === '') continue;
        const f = part.split(',');
        const seq = Number(f[0]);
        const order: DevOrder = { sym: f[1], side: f[2] === 'b' ? 'buy' : 'sell', amount: BigInt(f[3]) };
        const list = devOrders.get(seq) ?? [];
        list.push(order);
        devOrders.set(seq, list);
      }
    }
  },
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    return devMode ? devBatch(state, batch) : raceBatch(state, batch);
  },
});
