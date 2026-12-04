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
    const e = r.epsEstimated != null ? Number(r.epsEstimated) : null;
    const rev = r.revenueEstimated != null ? Number(r.revenueEstimated) : null;
    if (e == null && rev == null) continue; // no analyst coverage = noise
    const k = s + "|" + d; if (seen.has(k)) continue; seen.add(k);
    const row = { s, d };
    if (e != null && isFinite(e)) row.e = e;
    if (rev != null && isFinite(rev)) row.r = rev;
    if (rev != null && rev >= 3e9) row.k = 1; // "key name" = est. quarterly revenue >= $3B
    rows.push(row);
  }
  rows.sort((a, b) => a.d.localeCompare(b.d) || a.s.localeCompare(b.s));
  return rows;
}

async function main() {
  const key = process.env.FMP_API_KEY;
  if (!key) throw new Error("FMP_API_KEY secret is not set");
  const { from, to } = windowFor(pacificToday());
  const url = `https://financialmodelingprep.com/stable/earnings-calendar?from=${from}&to=${to}&apikey=${key}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`FMP earnings-calendar failed: HTTP ${res.status}${res.status === 402 ? " (endpoint not included in this FMP plan)" : ""}`);
  const raw = await res.json();
  const rows = buildRows(raw, from, to);
  if (!rows.length) throw new Error(`FMP returned 0 usable rows for ${from}..${to} (raw ${Array.isArray(raw) ? raw.length : "n/a"}) — keeping previous file`);
  const out = { generatedAt: new Date().toISOString(), source: "Financial Modeling Prep /stable/earnings-calendar", from, to, rows };
  const p = path.join(process.cwd(), "data", "earnings.json");
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, JSON.stringify(out));
  console.log(`Wrote ${p}: ${rows.length} rows, ${from}..${to}, ${rows.filter(r => r.k).length} key names`);
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], "file://").href) {
  main().catch(e => { console.error(e.message || e); process.exit(1); });
}
