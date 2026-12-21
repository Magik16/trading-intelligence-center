"use client";
import { useEffect, useMemo, useState } from "react";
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

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const LIMITS_KEY = "risk-limits-v1";

function fmtR(n: number) {
  return `${n > 0 ? "+" : ""}${n.toFixed(2)}R`;
}

export default function Performance() {
  const supabase = createClient();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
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
    } catch {
      /* ignore */
    }
  }, []);

  function setLimit(k: "daily" | "weekly" | "streak", v: string) {
    const next = { ...limits, [k]: parseFloat(v) || 0 };
    setLimits(next);
    try {
      localStorage.setItem(LIMITS_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  }

  const sum = useMemo(() => summarize(entries), [entries]);
  const score = useMemo(() => traderScore(sum), [sum]);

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
          const net = list.reduce((s, e) => s + signedR(e), 0);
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
      day: group((e) => DAYS[(new Date(e.traded_at).getDay() + 6) % 7]).sort(
        (a, b) => DAYS.indexOf(a.key) - DAYS.indexOf(b.key)
      ),
    };
  }, [entries]);

  const mistakeStats = useMemo(() => {
    const m = new Map<string, { count: number; net: number }>();
    for (const e of entries) {
      for (const t of mistakesOf(e)) {
        const cur = m.get(t) ?? { count: 0, net: 0 };
        m.set(t, { count: cur.count + 1, net: cur.net + signedR(e) });
      }
    }
    return Array.from(m.entries())
      .map(([k, v]) => ({ key: k, ...v }))
      .sort((a, b) => a.net - b.net);
  }, [entries]);

  // Discipline: today, this week, current losing streak
  const discipline = useMemo(() => {
    const today = localDate(new Date().toISOString());
    const wk = mondayOf(new Date().toISOString());
    const todayNet = entries.filter((e) => localDate(e.traded_at) === today).reduce((s, e) => s + signedR(e), 0);
    const weekNet = entries.filter((e) => mondayOf(e.traded_at) === wk).reduce((s, e) => s + signedR(e), 0);
    let streak = 0;
    for (let i = entries.length - 1; i >= 0; i--) {
      const o = outcomeOf(entries[i])?.key;
      if (o === "loss") streak++;
      else if (o === "win") break;
    }
    const alerts: string[] = [];
    if (limits.daily > 0 && todayNet <= -limits.daily) alerts.push(`Daily loss limit hit (${fmtR(todayNet)} today, limit -${limits.daily}R). Stop trading for today.`);
    if (limits.weekly > 0 && weekNet <= -limits.weekly) alerts.push(`Weekly loss limit hit (${fmtR(weekNet)} this week, limit -${limits.weekly}R). Step back and review.`);
    if (limits.streak > 0 && streak >= limits.streak) alerts.push(`${streak} losses in a row. Pause and re-read your plan before the next trade.`);
    return { todayNet, weekNet, streak, alerts };
  }, [entries, limits]);

  // Calendar
  const cal = useMemo(() => {
    const [y, m] = month.split("-").map(Number);
    const first = new Date(y, m - 1, 1);
    const daysInMonth = new Date(y, m, 0).getDate();
    const offset = (first.getDay() + 6) % 7;
    const byDay = new Map<string, { net: number; n: number }>();
    for (const e of entries) {
      const k = localDate(e.traded_at);
      if (!k.startsWith(month)) continue;
      const cur = byDay.get(k) ?? { net: 0, n: 0 };
      byDay.set(k, { net: cur.net + signedR(e), n: cur.n + 1 });
    }
    const cells: ({ day: number; key: string } | null)[] = Array(offset).fill(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d, key: `${month}-${String(d).padStart(2, "0")}` });
    let monthNet = 0;
    byDay.forEach((v) => (monthNet += v.net));
    return { cells, byDay, monthNet, label: first.toLocaleDateString([], { month: "long", year: "numeric" }) };
  }, [entries, month]);

  function shiftMonth(delta: number) {
    const [y, m] = month.split("-").map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }

  if (loading) return <p className="text-neutral-500">Loading…</p>;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-medium">Performance</h1>
        <p className="text-sm text-neutral-500">Built from your journal. Log trades with a result and a killzone to fill this in.</p>
      </div>
      {error && <p className="text-sm text-red-400">{error}</p>}

      {discipline.alerts.length > 0 && (
        <div className="space-y-1 rounded-lg border border-red-500/60 bg-red-950/40 p-4 text-sm text-red-300">
          {discipline.alerts.map((a) => (
            <div key={a}>{a}</div>
          ))}
        </div>
      )}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card label="Trades logged" value={String(sum.trades)} />
        <Card label="Net result" value={fmtR(sum.net)} tone={sum.net > 0 ? "up" : sum.net < 0 ? "down" : undefined} />
        <Card label="Profit factor" value={sum.profitFactor >= 99 ? "∞" : sum.profitFactor.toFixed(2)} />
        <Card label="Max drawdown" value={`${sum.maxDD.toFixed(2)}R`} tone={sum.maxDD > 0 ? "down" : undefined} />
        <Card label="Avg win" value={fmtR(sum.avgWin)} tone="up" />
        <Card label="Avg loss" value={`-${sum.avgLoss.toFixed(2)}R`} tone="down" />
        <Card label="Plan followed" value={`${Math.round(sum.plan * 100)}%`} />
        <Card label="Green weeks" value={sum.weeks ? `${Math.round(sum.greenWeeks * 100)}%` : "—"} />
      </section>

      <section className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-sm font-medium text-neutral-400">Trader score</h2>
          <span className="text-[10px] text-neutral-600">Six parts, each out of 100</span>
        </div>
        {!score.ready ? (
          <p className="text-sm text-neutral-500">Log at least 5 trades with a Win/Loss/Breakeven result to get your score. You have {sum.marked}.</p>
        ) : (
          <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
            <div className="flex h-28 w-28 shrink-0 flex-col items-center justify-center rounded-full border-4" style={{ borderColor: score.total >= 70 ? "#4ade80" : score.total >= 45 ? "#facc15" : "#f87171" }}>
              <div className="text-3xl font-medium">{score.total}</div>
              <div className="text-[10px] text-neutral-500">out of 100</div>
            </div>
            <div className="grid flex-1 gap-2">
              {score.parts.map((p) => (
                <div key={p.label}>
                  <div className="flex justify-between text-xs">
                    <span className="text-neutral-300">{p.label}</span>
                    <span className="text-neutral-500">{p.value} · {p.hint}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-neutral-800">
                    <div className="h-1.5 rounded-full" style={{ width: `${p.value}%`, background: p.value >= 70 ? "#4ade80" : p.value >= 45 ? "#facc15" : "#f87171" }} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <section className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-medium text-neutral-400">P&amp;L calendar</h2>
          <div className="flex items-center gap-3 text-sm">
            <button onClick={() => shiftMonth(-1)} className="rounded border border-neutral-700 px-2 py-0.5 text-neutral-400 hover:text-white">‹</button>
            <span className="min-w-[8rem] text-center">{cal.label}</span>
            <button onClick={() => shiftMonth(1)} className="rounded border border-neutral-700 px-2 py-0.5 text-neutral-400 hover:text-white">›</button>
            <span className={`text-xs ${cal.monthNet > 0 ? "text-green-400" : cal.monthNet < 0 ? "text-red-400" : "text-neutral-500"}`}>{fmtR(cal.monthNet)}</span>
          </div>
        </div>
        <div className="grid grid-cols-7 gap-1.5 text-center text-[10px] text-neutral-500">
          {DAYS.map((d) => (
            <div key={d}>{d}</div>
          ))}
        </div>
        <div className="mt-1 grid grid-cols-7 gap-1.5">
          {cal.cells.map((c, i) => {
            if (!c) return <div key={i} />;
            const v = cal.byDay.get(c.key);
            const color = !v ? "#262626" : v.net > 0 ? "#4ade80" : v.net < 0 ? "#f87171" : "#facc15";
            return (
              <div
                key={c.key}
                className="min-h-[3.2rem] rounded-md border p-1.5 text-left"
                style={{ borderColor: v ? color : "#262626", background: v ? `${color}1f` : "transparent" }}
              >
                <div className="text-[10px] text-neutral-500">{c.day}</div>
                {v && (
                  <>
                    <div className="text-xs font-medium" style={{ color }}>{fmtR(v.net)}</div>
                    <div className="text-[10px] text-neutral-500">{v.n} trade{v.n === 1 ? "" : "s"}</div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <Breakdown title="By pair" rows={breakdowns.pair} />
        <Breakdown title="By direction" rows={breakdowns.dir} />
        <Breakdown title="By killzone" rows={breakdowns.zone} empty="Pick a killzone when you log a trade to fill this in." />
        <Breakdown title="By weekday" rows={breakdowns.day} />
      </section>

      <section className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
        <h2 className="mb-3 text-sm font-medium text-neutral-400">What your mistakes cost</h2>
        {mistakeStats.length === 0 ? (
          <p className="text-sm text-neutral-500">Tag mistakes on your trades in the Journal and the cost in R shows here.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-neutral-500">
              <tr><th className="py-1">Mistake</th><th>Times</th><th>Result on those trades</th></tr>
            </thead>
            <tbody>
              {mistakeStats.map((m) => (
                <tr key={m.key} className="border-t border-neutral-800">
                  <td className="py-1.5">{m.key}</td>
                  <td>{m.count}</td>
                  <td className={m.net < 0 ? "text-red-400" : "text-green-400"}>{fmtR(m.net)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
        <h2 className="mb-1 text-sm font-medium text-neutral-400">Risk limits</h2>
        <p className="mb-3 text-xs text-neutral-500">A red warning shows at the top of this page when you reach a limit. Set 0 to turn one off. Saved in this browser.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Limit label="Daily loss limit (R)" value={limits.daily} onChange={(v) => setLimit("daily", v)} now={`Today ${fmtR(discipline.todayNet)}`} />
          <Limit label="Weekly loss limit (R)" value={limits.weekly} onChange={(v) => setLimit("weekly", v)} now={`This week ${fmtR(discipline.weekNet)}`} />
          <Limit label="Losses in a row" value={limits.streak} onChange={(v) => setLimit("streak", v)} now={`Current streak ${discipline.streak}`} />
        </div>
      </section>
    </div>
  );
}

function Card({ label, value, tone }: { label: string; value: string; tone?: "up" | "down" }) {
  return (
    <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
      <div className="text-xs text-neutral-500">{label}</div>
      <div className={`mt-1 text-xl font-medium ${tone === "up" ? "text-green-400" : tone === "down" ? "text-red-400" : ""}`}>{value}</div>
    </div>
  );
}

function Limit({ label, value, onChange, now }: { label: string; value: number; onChange: (v: string) => void; now: string }) {
  return (
    <label className="block text-xs text-neutral-500">
      {label}
      <input
        type="number"
        min={0}
        step="0.5"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-sm text-neutral-100"
      />
      <span className="mt-1 block text-[10px] text-neutral-600">{now}</span>
    </label>
  );
}

function Breakdown({
  title,
  rows,
  empty,
}: {
  title: string;
  rows: { key: string; trades: number; winPct: number; net: number; avg: number }[];
  empty?: string;
}) {
  const best = rows[0];
  const worst = rows.length > 1 ? rows[rows.length - 1] : null;
  return (
    <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
      <h2 className="mb-2 text-sm font-medium text-neutral-400">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-neutral-500">{empty ?? "No trades yet."}</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-neutral-500">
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
                <td className={r.net > 0 ? "text-green-400" : r.net < 0 ? "text-red-400" : "text-yellow-400"}>{fmtR(r.net)}</td>
                <td className="text-neutral-400">{fmtR(r.avg)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
