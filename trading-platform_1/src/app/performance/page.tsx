"use client";
import { useEffect, useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { createClient } from "@/lib/supabase";
import {
  Entry,
  localDate,
  mistakesOf,
  mondayOf,
  outcomeOf,
  signedR,
  summarize,
  traderScore,
} from "@/lib/journal";

const DAYS_SUN = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const DAYS_MON = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const LIMITS_KEY = "risk-limits-v1";
const SIZE_KEY = "account-size-v1";
const UNIT_KEY = "perf-unit-v1";

type Unit = "R" | "$" | "%";

function money(n: number, unit: Unit, sign = true) {
  const s = sign && n > 0 ? "+" : n < 0 ? "-" : "";
  const a = Math.abs(n);
  if (unit === "R") return `${s}${a.toFixed(2)}R`;
  if (unit === "%") return `${s}${a.toFixed(2)}%`;
  return `${s}$${a.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function Performance() {
  const supabase = createClient();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<"%" | "$">("%");
  const [size, setSize] = useState("");
  const [tab, setTab] = useState<"daily" | "closed" | "charts">("daily");
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
  const [limits, setLimits] = useState({ daily: 2, weekly: 4, streak: 3 });

  useEffect(() => {
    supabase
      .from("journal_entries")
      .select("*")
      .order("traded_at", { ascending: true })
      .then(({ data, error }) => {
        if (error) setError(error.message);
        else setEntries((data ?? []) as Entry[]);
        setLoading(false);
      });
    try {
      const raw = localStorage.getItem(LIMITS_KEY);
      if (raw) setLimits({ daily: 2, weekly: 4, streak: 3, ...JSON.parse(raw) });
      setSize(localStorage.getItem(SIZE_KEY) ?? "");
      if (localStorage.getItem(UNIT_KEY) === "$") setPick("$");
    } catch {
      /* ignore */
    }
  }, []);

  function save(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* ignore */
    }
  }
  function setLimit(k: "daily" | "weekly" | "streak", v: string) {
    const next = { ...limits, [k]: parseFloat(v) || 0 };
    setLimits(next);
    save(LIMITS_KEY, JSON.stringify(next));
  }
  function pickUnit(u: "%" | "$") {
    setPick(u);
    save(UNIT_KEY, u);
  }

  const sizeNum = parseFloat(size.replace(/,/g, "")) || 0;
  // % needs the account size; until it is entered the page shows R.
  const unit: Unit = pick === "%" && !sizeNum ? "R" : pick;
  const ruleUnit: Unit = sizeNum ? "%" : "R";
  const usd = (e: Entry) => signedR(e) * (e.risk_usd ?? 0);
  const val = (e: Entry) => (unit === "R" ? signedR(e) : unit === "$" ? usd(e) : (usd(e) / sizeNum) * 100);
  const rv = (e: Entry) => (ruleUnit === "%" ? (usd(e) / sizeNum) * 100 : signedR(e));
  const sum = useMemo(() => summarize(entries), [entries]);
  const score = useMemo(() => traderScore(sum), [sum]);

  // equity curve
  const curve = useMemo(() => {
    const pts: { label: string; value: number }[] = [];
    let cum = 0;
    if (entries.length) pts.push({ label: localDate(entries[0].traded_at), value: 0 });
    for (const e of entries) {
      cum += val(e);
      pts.push({ label: localDate(e.traded_at), value: Number(cum.toFixed(2)) });
    }
    const vals = pts.map((p) => p.value);
    const max = Math.max(0, ...vals);
    const min = Math.min(0, ...vals);
    const off = max === min ? 0.5 : max / (max - min);
    let pk = 0;
    let dd = 0;
    for (const v of vals) {
      pk = Math.max(pk, v);
      dd = Math.max(dd, pk - v);
    }
    return { pts, current: vals[vals.length - 1] ?? 0, peak: max, off, dd };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, unit, sizeNum]);

  const netNow = entries.reduce((s, e) => s + val(e), 0);

  const breakdowns = useMemo(() => {
    const group = (key: (e: Entry) => string | null) => {
      const m = new Map<string, Entry[]>();
      for (const e of entries) {
        const k = key(e);
        if (!k) continue;
        m.set(k, [...(m.get(k) ?? []), e]);
      }
      return Array.from(m.entries())
        .map(([k, list]) => {
          const marked = list.filter((e) => outcomeOf(e));
          const wins = marked.filter((e) => outcomeOf(e)?.key === "win").length;
          const net = list.reduce((s, e) => s + val(e), 0);
          return {
            key: k,
            trades: list.length,
            winPct: marked.length ? Math.round((wins / marked.length) * 100) : 0,
            net,
            avg: list.length ? net / list.length : 0,
          };
        })
        .sort((a, b) => b.net - a.net);
    };
    return {
      pair: group((e) => e.instrument),
      dir: group((e) => (e.direction ? e.direction[0].toUpperCase() + e.direction.slice(1) : null)),
      zone: group((e) => e.session),
      day: group((e) => DAYS_MON[(new Date(e.traded_at).getDay() + 6) % 7]).sort(
        (a, b) => DAYS_MON.indexOf(a.key) - DAYS_MON.indexOf(b.key)
      ),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, unit, sizeNum]);

  const mistakeStats = useMemo(() => {
    const m = new Map<string, { count: number; net: number }>();
    for (const e of entries) {
      for (const t of mistakesOf(e)) {
        const cur = m.get(t) ?? { count: 0, net: 0 };
        m.set(t, { count: cur.count + 1, net: cur.net + val(e) });
      }
    }
    return Array.from(m.entries())
      .map(([k, v]) => ({ key: k, ...v }))
      .sort((a, b) => a.net - b.net);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, unit, sizeNum]);

  // Rules, always measured in R
  const rules = useMemo(() => {
    const byDay = new Map<string, number>();
    const byWeek = new Map<string, number>();
    for (const e of entries) {
      const d = localDate(e.traded_at);
      byDay.set(d, (byDay.get(d) ?? 0) + rv(e));
      const w = mondayOf(e.traded_at);
      byWeek.set(w, (byWeek.get(w) ?? 0) + rv(e));
    }
    const worstDay = Math.min(0, ...Array.from(byDay.values()));
    const worstWeek = Math.min(0, ...Array.from(byWeek.values()));
    let streak = 0;
    let longest = 0;
    for (const e of entries) {
      const o = outcomeOf(e)?.key;
      if (o === "loss") {
        streak++;
        longest = Math.max(longest, streak);
      } else if (o === "win") streak = 0;
    }
    let current = 0;
    for (let i = entries.length - 1; i >= 0; i--) {
      const o = outcomeOf(entries[i])?.key;
      if (o === "loss") current++;
      else if (o === "win") break;
    }
    const today = localDate(new Date().toISOString());
    const wk = mondayOf(new Date().toISOString());
    const todayNet = byDay.get(today) ?? 0;
    const weekNet = byWeek.get(wk) ?? 0;
    const clean = entries.length ? entries.filter((e) => mistakesOf(e).length === 0).length / entries.length : 0;
    const sfx = ruleUnit === "%" ? "%" : "R";
    const alerts: string[] = [];
    if (limits.daily > 0 && todayNet <= -limits.daily) alerts.push(`Daily loss limit hit (${money(todayNet, ruleUnit)} today, limit -${limits.daily}${sfx}). Stop trading for today.`);
    if (limits.weekly > 0 && weekNet <= -limits.weekly) alerts.push(`Weekly loss limit hit (${money(weekNet, ruleUnit)} this week, limit -${limits.weekly}${sfx}). Step back and review.`);
    if (limits.streak > 0 && current >= limits.streak) alerts.push(`${current} losses in a row. Pause and re-read your plan before the next trade.`);
    const rows = [
      { label: `Max daily loss: -${limits.daily}${sfx}`, off: !limits.daily, result: money(worstDay, ruleUnit, false) + " worst day", ok: !limits.daily || worstDay > -limits.daily },
      { label: `Max weekly loss: -${limits.weekly}${sfx}`, off: !limits.weekly, result: money(worstWeek, ruleUnit, false) + " worst week", ok: !limits.weekly || worstWeek > -limits.weekly },
      { label: `Max losses in a row: ${limits.streak}`, off: !limits.streak, result: `${longest} longest streak`, ok: !limits.streak || longest < limits.streak },
      { label: "Followed the plan on 80%+ of trades", off: false, result: `${Math.round(sum.plan * 100)}%`, ok: sum.plan >= 0.8 },
      { label: "No tagged mistake on 70%+ of trades", off: false, result: `${Math.round(clean * 100)}%`, ok: clean >= 0.7 },
    ];
    return { rows, alerts, todayNet, weekNet, current };
  }, [entries, limits, sum.plan, sizeNum, ruleUnit]);

  // calendar
  const cal = useMemo(() => {
    const [y, m] = month.split("-").map(Number);
    const first = new Date(y, m - 1, 1);
    const daysInMonth = new Date(y, m, 0).getDate();
    const offset = first.getDay();
    const byDay = new Map<string, { net: number; n: number }>();
    for (const e of entries) {
      const k = localDate(e.traded_at);
      if (!k.startsWith(month)) continue;
      const cur = byDay.get(k) ?? { net: 0, n: 0 };
      byDay.set(k, { net: cur.net + val(e), n: cur.n + 1 });
    }
    const cells: ({ day: number; key: string } | null)[] = Array(offset).fill(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d, key: `${month}-${String(d).padStart(2, "0")}` });
    while (cells.length % 7 !== 0) cells.push(null);
    let monthNet = 0;
    byDay.forEach((v) => (monthNet += v.net));
    return { cells, byDay, monthNet, days: byDay.size, label: first.toLocaleDateString([], { month: "long", year: "numeric" }) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, month, unit, sizeNum]);

  function shiftMonth(delta: number) {
    const [y, m] = month.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  function goToday() {
    const d = new Date();
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }

  const todayKey = localDate(new Date().toISOString());
  const nowMonth = todayKey.slice(0, 7);
  const firstDate = entries[0] ? localDate(entries[0].traded_at) : "—";
  const instruments = new Set(entries.map((e) => e.instrument)).size;
  const usdUnknown = unit !== "R" && entries.some((e) => e.risk_usd == null);

  if (loading) return <p className="text-neutral-500">Loading…</p>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-medium">Performance</h1>
          <p className="text-sm text-neutral-500">Built from your journal.</p>
        </div>
        <div className="flex overflow-hidden rounded-full border border-neutral-700 text-xs">
          {(["%", "$"] as const).map((u) => (
            <button
              key={u}
              onClick={() => pickUnit(u)}
              className={`px-4 py-1.5 ${pick === u ? "bg-blue-500 text-white" : "text-neutral-400 hover:text-white"}`}
            >
              {u === "%" ? "In %" : "In $"}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="text-sm text-red-400">{error}</p>}
      {pick === "%" && !sizeNum && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/40 bg-amber-950/30 p-3 text-sm text-amber-200">
          Enter your account size to see everything in %. Until then it shows R.
          <input
            value={size}
            placeholder="Account size, e.g. 50000"
            onChange={(e) => {
              setSize(e.target.value);
              save(SIZE_KEY, e.target.value);
            }}
            className="w-48 rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-sm text-neutral-100"
          />
        </div>
      )}
      {usdUnknown && (
        <p className="text-xs text-amber-300">Some trades have no Risk ($) logged, so they count as 0 here.</p>
      )}

      {rules.alerts.length > 0 && (
        <div className="space-y-1 rounded-xl border border-red-500/60 bg-red-950/40 p-4 text-sm text-red-300">
          {rules.alerts.map((a) => (
            <div key={a}>{a}</div>
          ))}
        </div>
      )}

      {/* Equity chart + account */}
      <section className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-neutral-800 bg-neutral-900 p-4 lg:col-span-2">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 className="text-sm font-medium text-neutral-300">Equity curve</h2>
            <span className="text-[11px] text-neutral-500">{entries.length} trades</span>
          </div>
          {curve.pts.length < 2 ? (
            <p className="py-16 text-center text-sm text-neutral-500">Log trades with a result to draw your curve.</p>
          ) : (
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={curve.pts} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="eqFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset={0} stopColor="#4ade80" stopOpacity={0.35} />
                      <stop offset={curve.off} stopColor="#4ade80" stopOpacity={0.05} />
                      <stop offset={curve.off} stopColor="#f87171" stopOpacity={0.05} />
                      <stop offset={1} stopColor="#f87171" stopOpacity={0.35} />
                    </linearGradient>
                    <linearGradient id="eqStroke" x1="0" y1="0" x2="0" y2="1">
                      <stop offset={curve.off} stopColor="#4ade80" />
                      <stop offset={curve.off} stopColor="#f87171" />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="#262626" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: "#737373", fontSize: 11 }} tickLine={false} axisLine={{ stroke: "#404040" }} minTickGap={40} />
                  <YAxis
                    tick={{ fill: "#737373", fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={64}
                    tickFormatter={(v: number) => (unit === "R" ? `${v}R` : unit === "%" ? `${v}%` : `$${v.toLocaleString("en-US")}`)}
                  />
                  <Tooltip
                    contentStyle={{ background: "#0a0a0a", border: "1px solid #404040", borderRadius: 8, fontSize: 12 }}
                    formatter={(v) => [money(Number(v), unit), "Equity"]}
                  />
                  <ReferenceLine y={0} stroke="#525252" />
                  <ReferenceLine y={curve.current} stroke="#3b82f6" strokeDasharray="4 3" />
                  <Area type="monotone" dataKey="value" stroke="url(#eqStroke)" strokeWidth={2} fill="url(#eqFill)" baseValue={0} dot={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
          <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
            <span className="rounded bg-yellow-400 px-2 py-0.5 font-medium text-black">Equity {money(curve.current, unit, false)}</span>
            <span className="rounded bg-blue-500 px-2 py-0.5 font-medium text-white">Peak {money(curve.peak, unit, false)}</span>
            <span className="rounded bg-neutral-800 px-2 py-0.5 text-neutral-300">Max drawdown {money(curve.dd, unit, false)}</span>
          </div>
        </div>

        <div className="rounded-xl border border-neutral-800 bg-neutral-900">
          <h2 className="border-b border-neutral-800 px-4 py-3 text-sm font-medium text-neutral-300">Account</h2>
          <InfoRow label="Trades logged" value={String(sum.trades)} />
          <InfoRow label="Net result" value={money(netNow, unit)} tone={netNow > 0 ? "up" : netNow < 0 ? "down" : undefined} />
          <div className="flex items-center justify-between border-t border-neutral-800 px-4 py-3 text-sm">
            <span className="text-neutral-500">Account size ($)</span>
            <input
              value={size}
              placeholder="optional"
              onChange={(e) => {
                setSize(e.target.value);
                save(SIZE_KEY, e.target.value);
              }}
              className="w-28 rounded border border-neutral-700 bg-neutral-950 px-2 py-1 text-right text-sm"
            />
          </div>
          {sizeNum > 0 && (
            <InfoRow
              label="Balance (size + $ result)"
              value={`$${(sizeNum + entries.reduce((s, e) => s + signedR(e) * (e.risk_usd ?? 0), 0)).toLocaleString("en-US", { maximumFractionDigits: 2 })}`}
            />
          )}
          <InfoRow label="Journal started" value={firstDate} />
          <InfoRow label="Instruments traded" value={String(instruments)} />
          <InfoRow label="Profit factor" value={sum.profitFactor >= 99 ? "∞" : sum.profitFactor.toFixed(2)} />
          <InfoRow label="Win rate" value={sum.marked ? `${Math.round(sum.winRate * 100)}%` : "—"} />
        </div>
      </section>

      {/* Stats */}
      <h2 className="pt-2 text-base font-medium">Your stats</h2>
      <section className="grid gap-4 lg:grid-cols-5">
        <div className="rounded-xl border border-neutral-800 bg-neutral-900 p-4 lg:col-span-2">
          <h3 className="text-sm font-medium text-neutral-300">Trader score</h3>
          <div className="mt-1 flex items-center gap-3 text-[10px] text-neutral-500">
            <Dot c="#f87171" t="0 - 30" />
            <Dot c="#fb923c" t="30 - 80" />
            <Dot c="#4ade80" t="80 - 100" />
          </div>
          {score.ready ? (
            <>
              <Gauge value={score.total} />
              <div className="mt-2 grid gap-1.5">
                {score.parts.map((p) => (
                  <div key={p.label}>
                    <div className="flex justify-between text-[11px]">
                      <span className="text-neutral-300">{p.label}</span>
                      <span className="text-neutral-500">{p.value}</span>
                    </div>
                    <div className="mt-0.5 h-1 rounded-full bg-neutral-800">
                      <div className="h-1 rounded-full" style={{ width: `${p.value}%`, background: p.value >= 80 ? "#4ade80" : p.value >= 30 ? "#fb923c" : "#f87171" }} />
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="py-10 text-center text-sm text-neutral-500">Log 5 trades with a Win/Loss/Breakeven result to get your score. You have {sum.marked}.</p>
          )}
        </div>

        <div className="rounded-xl border border-neutral-800 bg-neutral-900 lg:col-span-3">
          <h3 className="border-b border-neutral-800 px-4 py-3 text-sm font-medium text-neutral-300">Rules</h3>
          <table className="w-full text-left text-sm">
            <thead className="text-[11px] text-neutral-500">
              <tr>
                <th className="px-4 py-2 font-medium">Trading rule</th>
                <th className="font-medium">Result</th>
                <th className="px-4 text-right font-medium">Summary</th>
              </tr>
            </thead>
            <tbody>
              {rules.rows.map((r) => (
                <tr key={r.label} className="border-t border-neutral-800">
                  <td className="px-4 py-3 text-blue-400">{r.label}</td>
                  <td className="text-neutral-300">{entries.length ? r.result : "—"}</td>
                  <td className="px-4 text-right">
                    {!entries.length || r.off ? (
                      <span className="text-neutral-600">—</span>
                    ) : (
                      <span className={`inline-flex h-5 w-5 items-center justify-center rounded text-xs font-bold text-white ${r.ok ? "bg-green-600" : "bg-red-500"}`}>
                        {r.ok ? "✓" : "✕"}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="grid gap-3 border-t border-neutral-800 p-4 sm:grid-cols-3">
            <Limit label={`Daily loss limit (${ruleUnit})`} value={limits.daily} onChange={(v) => setLimit("daily", v)} now={`Today ${money(rules.todayNet, ruleUnit)}`} />
            <Limit label={`Weekly loss limit (${ruleUnit})`} value={limits.weekly} onChange={(v) => setLimit("weekly", v)} now={`This week ${money(rules.weekNet, ruleUnit)}`} />
            <Limit label="Losses in a row" value={limits.streak} onChange={(v) => setLimit("streak", v)} now={`Current streak ${rules.current}`} />
          </div>
        </div>
      </section>

      {/* Journal tabs */}
      <h2 className="pt-2 text-base font-medium">Trading journal</h2>
      <section className="rounded-xl border border-neutral-800 bg-neutral-900">
        <div className="flex gap-6 border-b border-neutral-800 px-4 text-sm">
          {([["daily", "Daily PnL"], ["closed", "Closed trades"], ["charts", "Charts"]] as const).map(([k, l]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`-mb-px border-b-2 py-3 ${tab === k ? "border-blue-500 text-blue-400" : "border-transparent text-neutral-400 hover:text-white"}`}
            >
              {l}
            </button>
          ))}
        </div>

        {tab === "daily" && (
          <div className="p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <button onClick={goToday} className="rounded-lg border border-neutral-700 px-3 py-1.5 text-sm hover:bg-neutral-800">Today</button>
                <button onClick={() => shiftMonth(-1)} className="rounded-full border border-neutral-700 px-2.5 py-1 text-neutral-300 hover:bg-neutral-800">‹</button>
                <span className="min-w-[9rem] text-center text-sm font-medium">{cal.label}</span>
                <button onClick={() => shiftMonth(1)} className="rounded-full border border-neutral-700 px-2.5 py-1 text-neutral-300 hover:bg-neutral-800">›</button>
              </div>
              <div className="flex items-center gap-2 text-[11px]">
                <span className="text-neutral-500">Monthly stats:</span>
                <span className={`rounded px-2 py-0.5 ${cal.monthNet > 0 ? "bg-green-500/15 text-green-400" : cal.monthNet < 0 ? "bg-red-500/15 text-red-400" : "bg-neutral-800 text-neutral-400"}`}>
                  {money(cal.monthNet, unit)}
                </span>
                <span className="rounded bg-neutral-800 px-2 py-0.5 text-neutral-300">Trading days: {cal.days}</span>
              </div>
            </div>
            <div className="overflow-hidden rounded-lg border border-neutral-800">
              <div className="grid grid-cols-7 border-b border-neutral-800 bg-neutral-950 text-[11px] text-neutral-500">
                {DAYS_SUN.map((d) => (
                  <div key={d} className="px-3 py-2">{d}</div>
                ))}
              </div>
              <div className="grid grid-cols-7">
                {cal.cells.map((c, i) => {
                  const v = c ? cal.byDay.get(c.key) : undefined;
                  const isToday = c?.key === todayKey;
                  return (
                    <div key={i} className="min-h-[5.2rem] border-b border-r border-neutral-800 p-1.5 [&:nth-child(7n)]:border-r-0">
                      {c && (
                        <>
                          <div className="px-1 text-[11px] text-neutral-500">
                            {isToday ? (
                              <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-blue-500 text-white">{c.day}</span>
                            ) : (
                              c.day
                            )}
                          </div>
                          {v && (
                            <div className={`mt-1 rounded-md px-2 py-1 ${v.net > 0 ? "bg-green-500/15" : v.net < 0 ? "bg-red-500/15" : "bg-yellow-400/15"}`}>
                              <div className={`text-xs font-semibold ${v.net > 0 ? "text-green-400" : v.net < 0 ? "text-red-400" : "text-yellow-400"}`}>{money(v.net, unit, false)}</div>
                              <div className="text-[10px] text-neutral-500">Trades: {v.n}</div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            {month !== nowMonth && <p className="mt-2 text-[11px] text-neutral-600">Click Today to jump back to this month.</p>}
          </div>
        )}

        {tab === "closed" && (
          <div className="overflow-x-auto p-4">
            {entries.length === 0 ? (
              <p className="text-sm text-neutral-500">No trades yet.</p>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="text-[11px] text-neutral-500">
                  <tr>
                    <th className="py-2">Date</th><th>Instrument</th><th>Dir</th><th>Killzone</th><th>Result</th><th>{unit}</th><th>Plan?</th><th>Mistakes</th>
                  </tr>
                </thead>
                <tbody>
                  {[...entries].reverse().map((e) => {
                    const o = outcomeOf(e);
                    return (
                      <tr key={e.id} className="border-t border-neutral-800">
                        <td className="py-2 text-neutral-400">{localDate(e.traded_at)}</td>
                        <td>{e.instrument}</td>
                        <td className="capitalize">{e.direction}</td>
                        <td className="text-neutral-400">{e.session ?? "—"}</td>
                        <td>{o ? <span className={`rounded-full border px-2 py-0.5 text-xs ${o.active}`}>{o.label}</span> : "—"}</td>
                        <td className={o?.text ?? ""}>{e.result_r != null ? money(val(e), unit) : "—"}</td>
                        <td>{e.followed_plan ? "Yes" : "No"}</td>
                        <td className="text-xs text-red-400">{mistakesOf(e).join(" · ") || "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === "charts" && (
          <div className="space-y-4 p-4">
            <div className="grid gap-4 lg:grid-cols-2">
              <Breakdown title="By pair" rows={breakdowns.pair} unit={unit} />
              <Breakdown title="By direction" rows={breakdowns.dir} unit={unit} />
              <Breakdown title="By killzone" rows={breakdowns.zone} unit={unit} empty="Pick a killzone when you log a trade to fill this in." />
              <Breakdown title="By weekday" rows={breakdowns.day} unit={unit} />
            </div>
            <div className="rounded-lg border border-neutral-800 p-4">
              <h3 className="mb-2 text-sm font-medium text-neutral-300">What your mistakes cost</h3>
              {mistakeStats.length === 0 ? (
                <p className="text-sm text-neutral-500">Tag mistakes on your trades in the Journal and the cost shows here.</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="text-[11px] text-neutral-500">
                    <tr><th className="py-1">Mistake</th><th>Times</th><th>Result on those trades</th></tr>
                  </thead>
                  <tbody>
                    {mistakeStats.map((m) => (
                      <tr key={m.key} className="border-t border-neutral-800">
                        <td className="py-1.5">{m.key}</td>
                        <td>{m.count}</td>
                        <td className={m.net < 0 ? "text-red-400" : "text-green-400"}>{money(m.net, unit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function Dot({ c, t }: { c: string; t: string }) {
  return (
    <span className="flex items-center gap-1">
      <span className="inline-block h-2 w-2 rounded-full" style={{ background: c }} />
      {t}
    </span>
  );
}

function Gauge({ value }: { value: number }) {
  const cx = 100, cy = 100, r = 80;
  const pt = (pct: number) => {
    const a = Math.PI * (1 - pct / 100);
    return [cx + r * Math.cos(a), cy - r * Math.sin(a)];
  };
  const arc = (from: number, to: number, color: string) => {
    const [x1, y1] = pt(from);
    const [x2, y2] = pt(to);
    return <path key={color} d={`M ${x1} ${y1} A ${r} ${r} 0 0 1 ${x2} ${y2}`} stroke={color} strokeWidth={14} fill="none" />;
  };
  const [nx, ny] = (() => {
    const a = Math.PI * (1 - value / 100);
    return [cx + (r - 24) * Math.cos(a), cy - (r - 24) * Math.sin(a)];
  })();
  const color = value >= 80 ? "#4ade80" : value >= 30 ? "#fb923c" : "#f87171";
  return (
    <div className="mx-auto w-full max-w-[260px]">
      <svg viewBox="0 0 200 140" className="w-full">
        {arc(0, 29.5, "#f87171")}
        {arc(30.5, 79.5, "#fb923c")}
        {arc(80.5, 100, "#4ade80")}
        <line x1={cx} y1={cy} x2={nx} y2={ny} stroke="#e5e5e5" strokeWidth={3} strokeLinecap="round" />
        <circle cx={cx} cy={cy} r={6} fill="#e5e5e5" />
        <text x={cx} y={cy + 34} textAnchor="middle" fontSize={20} fontWeight={600} fill={color}>{value}%</text>
      </svg>
    </div>
  );
}

function InfoRow({ label, value, tone }: { label: string; value: string; tone?: "up" | "down" }) {
  return (
    <div className="flex items-center justify-between border-t border-neutral-800 px-4 py-3 text-sm first:border-t-0">
      <span className="text-neutral-500">{label}</span>
      <span className={`font-medium ${tone === "up" ? "text-green-400" : tone === "down" ? "text-red-400" : ""}`}>{value}</span>
    </div>
  );
}

function Limit({ label, value, onChange, now }: { label: string; value: number; onChange: (v: string) => void; now: string }) {
  return (
    <label className="block text-[11px] text-neutral-500">
      {label}
      <input
        type="number"
        min={0}
        step="0.5"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-sm text-neutral-100"
      />
      <span className="mt-1 block text-[10px] text-neutral-600">{now}</span>
    </label>
  );
}

function Breakdown({
  title,
  rows,
  unit,
  empty,
}: {
  title: string;
  rows: { key: string; trades: number; winPct: number; net: number; avg: number }[];
  unit: Unit;
  empty?: string;
}) {
  const best = rows[0];
  const worst = rows.length > 1 ? rows[rows.length - 1] : null;
  return (
    <div className="rounded-lg border border-neutral-800 p-4">
      <h3 className="mb-2 text-sm font-medium text-neutral-300">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-neutral-500">{empty ?? "No trades yet."}</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead className="text-[11px] text-neutral-500">
            <tr><th className="py-1">Name</th><th>Trades</th><th>Win %</th><th>Net</th><th>Avg</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-neutral-800">
                <td className="py-1.5">
                  {r.key}
                  {r === best && r.net > 0 && <span className="ml-2 text-[10px] text-green-400">best</span>}
                  {worst && r === worst && r.net < 0 && <span className="ml-2 text-[10px] text-red-400">weakest</span>}
                </td>
                <td>{r.trades}</td>
                <td>{r.winPct}%</td>
                <td className={r.net > 0 ? "text-green-400" : r.net < 0 ? "text-red-400" : "text-yellow-400"}>{money(r.net, unit)}</td>
                <td className="text-neutral-400">{money(r.avg, unit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
