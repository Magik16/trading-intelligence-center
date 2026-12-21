export type Entry = {
  id: string;
  instrument: string;
  direction: string;
  entry: number | null;
  stop: number | null;
  target: number | null;
  risk_usd: number | null;
  result_r: number | null;
  setup_tag: string | null;
  followed_plan: boolean;
  chart_h4: string | null;
  chart_15m: string | null;
  chart_result: string | null;
  outcome: string | null;
  session: string | null;
  mistake_tag: string | null;
  traded_at: string;
};

export const OUTCOMES = [
  { key: "win", label: "Win", active: "border-green-400 bg-green-400/15 text-green-400", text: "text-green-400", color: "#4ade80" },
  { key: "loss", label: "Loss", active: "border-red-400 bg-red-400/15 text-red-400", text: "text-red-400", color: "#f87171" },
  { key: "breakeven", label: "Breakeven", active: "border-yellow-400 bg-yellow-400/15 text-yellow-400", text: "text-yellow-400", color: "#facc15" },
];

export const KILLZONES = ["Asia", "London", "NY AM", "NY PM", "Other"];

export const MISTAKES = [
  "Moved stop",
  "Early exit",
  "Chased entry",
  "No confirmation",
  "Oversized",
  "FOMO",
  "Revenge trade",
  "Ignored news",
];

// Uses the chosen outcome; falls back to the R result for older trades.
export function outcomeOf(e: Entry) {
  if (e.outcome) return OUTCOMES.find((o) => o.key === e.outcome) ?? null;
  if (e.result_r == null) return null;
  return OUTCOMES[e.result_r > 0 ? 0 : e.result_r < 0 ? 1 : 2];
}

// R is often typed as a size (3.64) even for a loss. This gives it the right
// sign from the outcome: win = +, loss = -, breakeven = 0.
export function signedR(e: Entry): number {
  const r = e.result_r;
  const o = outcomeOf(e)?.key;
  if (o === "breakeven") return 0;
  if (r == null) return 0;
  if (o === "win") return Math.abs(r);
  if (o === "loss") return -Math.abs(r);
  return r;
}

export function mistakesOf(e: Entry): string[] {
  return (e.mistake_tag ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function localDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA");
}

// Monday of the week the trade was taken (same logic as Weekly bias).
export function mondayOf(iso: string): string {
  const d = new Date(iso);
  d.setHours(12, 0, 0, 0);
  const day = d.getDay();
  d.setDate(d.getDate() - day + (day === 0 ? -6 : 1));
  return d.toLocaleDateString("en-CA");
}

export function weekLabel(monday: string): string {
  const a = new Date(`${monday}T12:00:00`);
  const b = new Date(a);
  b.setDate(b.getDate() + 4);
  const f = (d: Date) => d.toLocaleDateString([], { month: "short", day: "numeric" });
  return `${f(a)} – ${f(b)}`;
}

export function weekStats(list: Entry[]) {
  const marked = list.filter((e) => outcomeOf(e));
  const n = marked.length;
  const count = (k: string) => marked.filter((e) => outcomeOf(e)?.key === k).length;
  const pct = (c: number) => (n > 0 ? Math.round((c / n) * 100) : 0);
  const wins = count("win");
  const losses = count("loss");
  const be = count("breakeven");
  return {
    trades: list.length,
    wins,
    losses,
    be,
    winPct: pct(wins),
    lossPct: pct(losses),
    bePct: pct(be),
    netR: list.reduce((s, e) => s + signedR(e), 0),
    planPct: list.length ? Math.round((list.filter((e) => e.followed_plan).length / list.length) * 100) : 0,
    offPlanLosses: list.filter((e) => !e.followed_plan && outcomeOf(e)?.key === "loss").length,
  };
}

// Whole-journal numbers used by the score and the reports.
export function summarize(list: Entry[]) {
  const sorted = [...list].sort((a, b) => a.traded_at.localeCompare(b.traded_at));
  const marked = sorted.filter((e) => outcomeOf(e));
  const wins = marked.filter((e) => outcomeOf(e)?.key === "win");
  const losses = marked.filter((e) => outcomeOf(e)?.key === "loss");
  const grossWin = wins.reduce((s, e) => s + signedR(e), 0);
  const grossLoss = Math.abs(losses.reduce((s, e) => s + signedR(e), 0));
  const net = sorted.reduce((s, e) => s + signedR(e), 0);
  let cum = 0;
  let peak = 0;
  let maxDD = 0;
  for (const e of sorted) {
    cum += signedR(e);
    peak = Math.max(peak, cum);
    maxDD = Math.max(maxDD, peak - cum);
  }
  const weeks = new Map<string, number>();
  for (const e of sorted) {
    const k = mondayOf(e.traded_at);
    weeks.set(k, (weeks.get(k) ?? 0) + signedR(e));
  }
  const weekVals = Array.from(weeks.values());
  return {
    trades: sorted.length,
    marked: marked.length,
    winRate: marked.length ? wins.length / marked.length : 0,
    avgWin: wins.length ? grossWin / wins.length : 0,
    avgLoss: losses.length ? grossLoss / losses.length : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0,
    expectancy: marked.length ? net / marked.length : 0,
    net,
    maxDD,
    plan: sorted.length ? sorted.filter((e) => e.followed_plan).length / sorted.length : 0,
    greenWeeks: weekVals.length ? weekVals.filter((v) => v > 0).length / weekVals.length : 0,
    weeks: weekVals.length,
  };
}

// 0-100 score made of six parts, each 0-100. Needs 5+ marked trades.
export function traderScore(s: ReturnType<typeof summarize>) {
  const c = (v: number) => Math.max(0, Math.min(1, v));
  const parts = [
    { label: "Win rate", value: Math.round(c(s.winRate / 0.6) * 100), hint: "60%+ = full marks" },
    { label: "Profit factor", value: Math.round(c(s.profitFactor / 2) * 100), hint: "2.0+ = full marks" },
    { label: "Win vs loss size", value: Math.round(c(s.avgLoss > 0 ? s.avgWin / s.avgLoss / 2 : s.avgWin > 0 ? 1 : 0) * 100), hint: "avg win 2x avg loss" },
    { label: "Plan discipline", value: Math.round(c(s.plan) * 100), hint: "trades that followed the plan" },
    { label: "Drawdown control", value: Math.round(c(1 - s.maxDD / 10) * 100), hint: "10R+ drawdown = 0" },
    { label: "Consistency", value: Math.round(c(s.greenWeeks) * 100), hint: "share of green weeks" },
  ];
  const total = Math.round(parts.reduce((a, p) => a + p.value, 0) / parts.length);
  return { total, parts, ready: s.marked >= 5 };
}
