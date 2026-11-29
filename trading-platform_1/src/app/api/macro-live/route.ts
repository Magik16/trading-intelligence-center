import { NextResponse } from "next/server";

export const maxDuration = 30;

// Live market snapshot for the CURRENT week (Yahoo Finance public chart
// endpoint, no key; unofficial so it can fail). Nothing is estimated.
const SYMBOLS: { name: string; symbol: string; unit: string; note: string }[] = [
  { name: "US Dollar Index (DXY)", symbol: "DX-Y.NYB", unit: "", note: "USD strength" },
  { name: "US 10-year yield", symbol: "^TNX", unit: "%", note: "Rates" },
  { name: "US 5-year yield", symbol: "^FVX", unit: "%", note: "Rates" },
  { name: "VIX", symbol: "^VIX", unit: "", note: "Fear gauge" },
  { name: "S&P 500", symbol: "^GSPC", unit: "", note: "Risk appetite" },
  { name: "Gold", symbol: "GC=F", unit: "$", note: "Safe haven" },
  { name: "Crude oil (WTI)", symbol: "CL=F", unit: "$", note: "Energy / inflation" },
];

function mondayUTC(d: Date): string {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = x.getUTCDay();
  x.setUTCDate(x.getUTCDate() - (day === 0 ? 6 : day - 1));
  return x.toISOString().slice(0, 10);
}

async function snapshot(symbol: string, weekOf: string) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1mo`;
  try {
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store" });
    if (!res.ok) return null;
    const r = (await res.json())?.chart?.result?.[0];
    const ts: number[] | undefined = r?.timestamp;
    const q = r?.indicators?.quote?.[0];
    if (!ts || !q) return null;
    const off: number = r?.meta?.gmtoffset ?? 0;
    const candles: { date: string; open: number; close: number }[] = [];
    ts.forEach((t, i) => {
      const o = q.open?.[i], c = q.close?.[i];
      if (typeof o !== "number" || typeof c !== "number") return;
      candles.push({ date: new Date((t + off) * 1000).toISOString().slice(0, 10), open: o, close: c });
    });
    const week = candles.filter((c) => c.date >= weekOf);
    const prev = candles.filter((c) => c.date < weekOf).pop();
    const latest: number | null = r?.meta?.regularMarketPrice ?? candles[candles.length - 1]?.close ?? null;
    if (latest == null) return null;
    const base = prev?.close ?? week[0]?.open ?? null;
    return {
      latest,
      weekOpen: week[0]?.open ?? null,
      prevClose: prev?.close ?? null,
      changePct: base ? ((latest - base) / base) * 100 : null,
      closes: candles.slice(-10).map((c) => c.close),
      asOf: r?.meta?.regularMarketTime ? new Date(r.meta.regularMarketTime * 1000).toISOString() : null,
    };
  } catch {
    return null;
  }
}

export async function GET() {
  const weekOf = mondayUTC(new Date());
  const items = await Promise.all(
    SYMBOLS.map(async (s) => ({ ...s, data: await snapshot(s.symbol, weekOf) }))
  );
  return NextResponse.json({ weekOf, items });
}
