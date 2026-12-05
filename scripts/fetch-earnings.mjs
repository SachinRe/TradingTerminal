// Weekly earnings calendar -> data/earnings.json (read by the Earnings tab).
// Source: Financial Modeling Prep /stable/earnings-calendar (same FMP_API_KEY secret
// the screener uses). Window: Monday of this week through Friday of next week
// (Pacific time). On a Saturday/Sunday the window starts the coming Monday.
//
// Known limit: FMP's calendar has dates and EPS/revenue estimates but NO
// before-open / after-close flag, so every row is written without a session and
// the tab shows them under "Time not announced". If the key's plan does not
// include this endpoint FMP answers HTTP 402 and this script exits non-zero
// (red X in Actions) WITHOUT touching the last good data/earnings.json.
import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

const pacificToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const addDays = (iso, n) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dow = iso => new Date(iso + "T12:00:00Z").getUTCDay(); // 0 Sun .. 6 Sat

export function windowFor(todayIso) {
  const w = dow(todayIso);
  const monday = w === 0 ? addDays(todayIso, 1) : w === 6 ? addDays(todayIso, 2) : addDays(todayIso, 1 - w);
  return { from: monday, to: addDays(monday, 11) }; // Mon .. Fri of the following week
}

export function buildRows(raw, from, to) {
  const seen = new Set(), rows = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    const s = String(r.symbol || "").toUpperCase();
    // US tickers only: drop foreign listings (digits or ".HK"-style suffixes)
    if (!s || /[0-9]/.test(s) || /\.[A-Z]{1,3}$/.test(s)) continue;
    const d = String(r.date || "").slice(0, 10);
    if (d < from || d > to) continue;
    const wd = dow(d); if (wd === 0 || wd === 6) continue;
    const e0 = r.epsEstimated ?? r.epsEstimate, rv0 = r.revenueEstimated ?? r.revenueEstimate; // FMP / Finnhub field names
    const e = e0 != null ? Number(e0) : null;
    const rev = rv0 != null ? Number(rv0) : null;
    if (e == null && rev == null) continue; // no analyst coverage = noise
    const k = s + "|" + d; if (seen.has(k)) continue; seen.add(k);
    const row = { s, d };
    if (e != null && isFinite(e)) row.e = e;
    if (rev != null && isFinite(rev)) row.r = rev;
    const h = String(r.hour || r.time || "").toLowerCase(); // Finnhub: bmo / amc / dmh
    if (h === "bmo") row.t = "B"; else if (h === "amc") row.t = "A";
    if (rev != null && rev >= 3e9) row.k = 1; // "key name" = est. quarterly revenue >= $3B
    rows.push(row);
  }
  rows.sort((a, b) => a.d.localeCompare(b.d) || a.s.localeCompare(b.s));
  return rows;
}

async function fetchRaw(from, to) {
  // Prefer Finnhub (free key; gives before-open/after-close + full coverage). Falls back to FMP.
  const fh = process.env.FINNHUB_API_KEY, fmp = process.env.FMP_API_KEY;
  if (fh) {
    const res = await fetch(`https://finnhub.io/api/v1/calendar/earnings?from=${from}&to=${to}&token=${fh}`);
    if (!res.ok) throw new Error(`Finnhub calendar/earnings failed: HTTP ${res.status}`);
    const j = await res.json();
    return { raw: j.earningsCalendar || [], source: "Finnhub /calendar/earnings" };
  }
  if (!fmp) throw new Error("Neither FINNHUB_API_KEY nor FMP_API_KEY secret is set");
  const res = await fetch(`https://financialmodelingprep.com/stable/earnings-calendar?from=${from}&to=${to}&apikey=${fmp}`);
  if (!res.ok) throw new Error(`FMP earnings-calendar failed: HTTP ${res.status}${res.status === 402 ? " (endpoint not included in this FMP plan)" : ""}`);
  return { raw: await res.json(), source: "Financial Modeling Prep /stable/earnings-calendar (free plan returns very few names)" };
}

async function main() {
  const { from, to } = windowFor(pacificToday());
  const { raw, source } = await fetchRaw(from, to);
  const rows = buildRows(raw, from, to);
  if (!rows.length) throw new Error(`${source} returned 0 usable rows for ${from}..${to} (raw ${Array.isArray(raw) ? raw.length : "n/a"}) — keeping previous file`);
  const out = { generatedAt: new Date().toISOString(), source, from, to, hasTiming: rows.some(r => r.t), rows };
  const p = path.join(process.cwd(), "data", "earnings.json");
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, JSON.stringify(out));
  console.log(`Wrote ${p}: ${rows.length} rows from ${source}, ${from}..${to}, ${rows.filter(r => r.k).length} key names, ${rows.filter(r => r.t).length} with timing`);
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], "file://").href) {
  main().catch(e => { console.error(e.message || e); process.exit(1); });
}
