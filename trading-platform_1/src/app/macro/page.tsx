"use client";
import { useEffect, useState } from "react";
import { LineChart, Line, ResponsiveContainer } from "recharts";

type Indicator = {
  id: string;
  label: string;
  category: string;
  unit: string;
  latest: number | null;
  previous: number | null;
  pctChange: number | null;
  sparkline: number[];
  lastDate: string | null;
};

type Live = {
  name: string;
  unit: string;
  note: string;
  data: { latest: number; changePct: number | null; closes: number[]; asOf: string | null } | null;
};
type Ev = { title: string; country: string; date: string; impact: string; forecast: string | null; previous: string | null; actual: string | null };

const CATEGORIES = ["Inflation", "Employment", "Growth", "Monetary Policy", "Other"];

export default function MacroPage() {
  const [indicators, setIndicators] = useState<Indicator[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [live, setLive] = useState<Live[]>([]);
  const [weekOf, setWeekOf] = useState("");
  const [events, setEvents] = useState<Ev[] | null>(null);
  const [evError, setEvError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/macro")
      .then((r) => r.json())
      .then((d) => {
        if (d.error) setError(d.error);
        else setIndicators(d.indicators ?? []);
      })
      .catch(() => setError("Failed to load macro data"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetch("/api/macro-live", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        setLive(d.items ?? []);
        setWeekOf(d.weekOf ?? "");
      })
      .catch(() => {});
    fetch("/api/calendar")
      .then((r) => r.json())
      .then((d) => {
        if (d.error) setEvError(d.error);
        else
          setEvents(
            ((d.events ?? []) as Ev[])
              .filter((e) => e.country === "USD" && ["high", "medium"].includes((e.impact ?? "").toLowerCase()))
              .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
          );
      })
      .catch(() => setEvError("Calendar unavailable"));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-medium">USD macro dashboard</h1>
        <p className="text-sm text-neutral-500">
          Live markets, this week's releases and official data from FRED. EUR/GBP dashboards need a different data
          source (ECB, ONS) — not wired up yet.
        </p>
      </div>

      <section className="space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-medium text-neutral-400">
            This week now{weekOf ? ` — week of ${weekOf}` : ""}
          </h2>
          <span className="text-[10px] text-neutral-600">Live market data, change vs last week&apos;s close</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {live.map((m) => (
            <LiveCard key={m.name} m={m} />
          ))}
        </div>

        <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
          <div className="mb-2 text-xs text-neutral-500">USD high and medium impact events this week</div>
          {evError ? (
            <p className="text-sm text-amber-300">{evError}</p>
          ) : events === null ? (
            <p className="text-sm text-neutral-500">Loading…</p>
          ) : events.length === 0 ? (
            <p className="text-sm text-neutral-500">No USD events found for this week.</p>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="text-neutral-500">
                <tr>
                  <th className="py-1">When</th>
                  <th>Event</th>
                  <th>Impact</th>
                  <th>Previous</th>
                  <th>Forecast</th>
                  <th>Actual</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e, idx) => (
                  <tr key={idx} className="border-t border-neutral-800">
                    <td className="whitespace-nowrap py-1.5 text-neutral-400">
                      {new Date(e.date).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}
                    </td>
                    <td>{e.title}</td>
                    <td className={e.impact.toLowerCase() === "high" ? "text-red-400" : "text-orange-300"}>{e.impact}</td>
                    <td className="text-neutral-400">{e.previous || "—"}</td>
                    <td className="text-neutral-400">{e.forecast || "—"}</td>
                    <td className={e.actual ? "font-medium text-neutral-100" : "text-neutral-600"}>
                      {e.actual || "not yet"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      <h2 className="pt-2 text-sm font-medium text-neutral-400">Official monthly data (FRED)</h2>
      <p className="-mt-3 text-xs text-neutral-500">
        These are government releases, published once a month or quarter. The date on each card is the
        period it measures, not today, so it stays on the latest release until the next one comes out.
      </p>

      {error && (
        <div className="rounded border border-amber-800 bg-amber-950/40 p-3 text-sm text-amber-300">
          {error}.
        </div>
      )}

      {loading ? (
        <p className="text-neutral-500">Loading…</p>
      ) : (
        CATEGORIES.map((cat) => {
          const items = indicators.filter((i) => i.category === cat);
          if (items.length === 0) return null;
          return (
            <section key={cat} className="space-y-3">
              <h2 className="text-sm font-medium text-neutral-400">{cat}</h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {items.map((i) => (
                  <IndicatorCard key={i.id} indicator={i} />
                ))}
              </div>
            </section>
          );
        })
      )}

      <p className="pt-4 text-xs text-neutral-600">
        This is raw indicator data, not yet a composite score. The
        transparent weighted scoring described in the architecture doc
        (inflation/growth/employment/policy weights, user-configurable) is
        the next layer to build on top of this — this page is the data
        foundation it reads from.
      </p>
    </div>
  );
}

function IndicatorCard({ indicator }: { indicator: Indicator }) {
  const { label, unit, latest, pctChange, sparkline, lastDate } = indicator;
  const up = (pctChange ?? 0) >= 0;
  const chartData = sparkline.map((v, idx) => ({ idx, v }));

  return (
    <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-xs text-neutral-500">{label}</div>
          <div className="mt-1 text-2xl font-medium">
            {latest !== null ? latest.toLocaleString() : "—"}
            <span className="ml-1 text-xs text-neutral-500">{unit}</span>
          </div>
          {pctChange !== null && (
            <div className={`text-xs ${up ? "text-green-400" : "text-red-400"}`}>
              {up ? "+" : ""}
              {pctChange.toFixed(2)}% vs prior
            </div>
          )}
          {lastDate && (
            <div className="mt-1 text-[10px] text-neutral-600">period measured: {lastDate}</div>
          )}
        </div>
        <div className="h-12 w-20">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData}>
              <Line
                type="monotone"
                dataKey="v"
                stroke={up ? "#4ade80" : "#f87171"}
                strokeWidth={2}
                dot={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

function LiveCard({ m }: { m: Live }) {
  const d = m.data;
  if (!d) {
    return (
      <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
        <div className="text-xs text-neutral-500">{m.name}</div>
        <div className="mt-1 text-sm text-neutral-600">unavailable</div>
      </div>
    );
  }
  const up = (d.changePct ?? 0) >= 0;
  const chartData = d.closes.map((v, idx) => ({ idx, v }));
  return (
    <div className="rounded-lg border border-neutral-800 bg-neutral-900 p-4">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-xs text-neutral-500">{m.name}</div>
          <div className="mt-1 text-xl font-medium">
            {m.unit === "$" ? "$" : ""}
            {d.latest.toLocaleString("en-US", { maximumFractionDigits: 2 })}
            {m.unit === "%" ? <span className="ml-1 text-xs text-neutral-500">%</span> : null}
          </div>
          {d.changePct !== null && (
            <div className={`text-xs ${up ? "text-green-400" : "text-red-400"}`}>
              {up ? "+" : ""}
              {d.changePct.toFixed(2)}% this week
            </div>
          )}
          <div className="mt-1 text-[10px] text-neutral-600">{m.note}</div>
        </div>
        <div className="h-10 w-16">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData}>
              <Line type="monotone" dataKey="v" stroke={up ? "#4ade80" : "#f87171"} strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
