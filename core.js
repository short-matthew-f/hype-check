// Hype Check — pure logic. No DOM, no network. Everything here is covered by tests/core.test.mjs.

export const DAY = 86400000;

// ---------- dates ----------
// Release dates are stored as calendar dates ("2027-03-05"), never as instants,
// so a film "out on Mar 5" is out on Mar 5 wherever the phone is.

export function isoOf(date) {
  const y = date.getFullYear(), m = date.getMonth() + 1, d = date.getDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function parseISO(iso) {
  if (typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return null;
  return { y: +iso.slice(0, 4), m: +iso.slice(5, 7), d: +iso.slice(8, 10) };
}

// Calendar days from `now` (a Date, local) to `iso`. 0 = today, 1 = tomorrow, negative = past. NaN if no date.
export function daysUntil(iso, now = new Date()) {
  const p = parseISO(iso);
  if (!p) return NaN;
  return Math.round((Date.UTC(p.y, p.m - 1, p.d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / DAY);
}

export function addDays(iso, n) {
  const p = parseISO(iso);
  const d = new Date(Date.UTC(p.y, p.m - 1, p.d + n));
  return d.toISOString().slice(0, 10);
}

// ---------- TMDB ----------
// TMDB release types: 1 premiere, 2 theatrical (limited), 3 theatrical, 4 digital, 5 physical, 6 TV.
// We want the date you could first see it in a normal theater, else the date you could stream it.
const TYPE_PREFERENCE = [3, 2, 4, 6, 5, 1];

export function pickReleaseDate(details, region = "US") {
  const block = details?.release_dates?.results?.find(r => r.iso_3166_1 === region);
  const dates = block?.release_dates ?? [];
  for (const type of TYPE_PREFERENCE) {
    const hits = dates.filter(r => r.type === type && r.release_date).map(r => r.release_date.slice(0, 10)).sort();
    if (hits.length) return { date: hits[0], type, regional: true };
  }
  const fallback = details?.release_date;
  return fallback ? { date: fallback.slice(0, 10), type: null, regional: false } : { date: null, type: null, regional: false };
}

// A v4 "API Read Access Token" is a JWT (starts with eyJ) sent as a Bearer header; a v3 key goes in the query.
export function authFor(key) {
  const k = (key || "").trim();
  if (!k) return null;
  return k.startsWith("eyJ") ? { headers: { Authorization: "Bearer " + k }, params: {} } : { headers: {}, params: { api_key: k } };
}

export function tmdbURL(path, params = {}, auth = { params: {} }) {
  const u = new URL("https://api.themoviedb.org/3" + path);
  for (const [k, v] of Object.entries({ ...params, ...auth.params })) if (v !== undefined && v !== null && v !== "") u.searchParams.set(k, v);
  return u.toString();
}

// Watch providers (data from JustWatch via TMDB) for one region.
export function providersFor(details, region = "US") {
  const r = details?.["watch/providers"]?.results?.[region];
  if (!r) return null;
  const names = list => (list ?? []).slice().sort((a, b) => (a.display_priority ?? 99) - (b.display_priority ?? 99))
    .map(p => ({ name: p.provider_name, logo: p.logo_path }));
  const out = { link: r.link ?? null, stream: names(r.flatrate), free: names([...(r.free ?? []), ...(r.ads ?? [])]), rent: names(r.rent), buy: names(r.buy) };
  return out.stream.length || out.free.length || out.rent.length || out.buy.length ? out : null;
}

export function movieFromDetails(details, region = "US", prev = {}) {
  const rel = pickReleaseDate(details, region);
  const moved = prev.release && rel.date && prev.release !== rel.date ? prev.release : prev.movedFrom ?? null;
  const genres = Array.isArray(details.genres) ? details.genres.map(g => g?.name).filter(Boolean) : prev.genres ?? [];
  return {
    ...prev,
    id: details.id,
    title: details.title,
    originalTitle: details.original_title && details.original_title !== details.title ? details.original_title : null,
    genres,
    year: (rel.date || details.release_date || "").slice(0, 4) || null,
    poster: details.poster_path ?? prev.poster ?? null,
    overview: details.overview ?? prev.overview ?? "",
    runtime: details.runtime ?? prev.runtime ?? null,
    release: rel.date,
    releaseType: rel.type,
    movedFrom: moved,
    providers: providersFor(details, region),
  };
}

// ---------- list logic ----------
export const STALE_AFTER = 60; // days after release before an unrated film drops to "Out a while"

export function statusOf(movie, now = new Date(), lead = 21) {
  if (movie.score != null) return "seen";
  const d = daysUntil(movie.release, now);
  if (isNaN(d)) return "tba";
  if (d <= 0) return d >= -STALE_AFTER ? "out" : "stale";
  return d <= lead ? "soon" : "later";
}

export const SECTIONS = [
  ["out", "Out now"],
  ["soon", "Coming soon"],
  ["later", "Later"],
  ["tba", "Date not set"],
  ["stale", "Out a while"],
];

export function grouped(movies, now = new Date(), lead = 21) {
  const g = Object.fromEntries(SECTIONS.map(([k]) => [k, []]));
  for (const m of movies) {
    if (m.skipped) continue;
    const s = statusOf(m, now, lead);
    if (g[s]) g[s].push(m);
  }
  const byDate = (a, b) => (a.release || "").localeCompare(b.release || "") || a.title.localeCompare(b.title);
  g.out.sort((a, b) => -byDate(a, b)); // newest first
  g.soon.sort(byDate);
  g.later.sort(byDate);
  g.tba.sort((a, b) => a.title.localeCompare(b.title));
  g.stale.sort((a, b) => -byDate(a, b));
  return g;
}

// ---------- search and genre filter (over your own films) ----------
// Lowercase, accents stripped, punctuation to spaces: "Amélie" matches "amelie", "Spider-Man" matches "spider man".
export function normalize(s) {
  return String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

// Every typed word must appear somewhere in the title (or original title), in any order.
// Every selected genre must be on the film: two chips narrow ("Horror" + "Comedy" = horror comedies).
export function matches(movie, { q = "", genres = [] } = {}) {
  const words = normalize(q).split(" ").filter(Boolean);
  if (words.length) {
    const hay = " " + normalize(movie.title) + " " + normalize(movie.originalTitle) + " ";
    if (!words.every(w => hay.includes(" " + w) || hay.includes(w))) return false;
  }
  const want = [...genres];
  if (want.length && !want.every(g => (movie.genres || []).includes(g))) return false;
  return true;
}

export const filterActive = f => !!(normalize(f?.q) || (f?.genres && [...f.genres].length));

// Genres present in your films, most common first, for the chip row.
export function genreCounts(movies) {
  const n = new Map();
  for (const m of movies) for (const g of new Set(m.genres || [])) n.set(g, (n.get(g) || 0) + 1);
  return [...n].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// ---------- hype vs actual ----------
export function rated(movies) {
  return movies.filter(m => m.score != null && m.hype != null && !m.skipped)
    .sort((a, b) => (a.seenAt || "").localeCompare(b.seenAt || "") || a.title.localeCompare(b.title));
}

const mean = xs => xs.reduce((s, x) => s + x, 0) / xs.length;

export function pearson(xs, ys) {
  if (xs.length < 3) return null;
  const mx = mean(xs), my = mean(ys);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < xs.length; i++) { const dx = xs[i] - mx, dy = ys[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}

// delta = actual − hype. Positive: better than you expected. Negative: you over-hyped it.
export function stats(movies, window = 5) {
  const r = rated(movies);
  if (!r.length) return { n: 0, rows: [], bias: null, miss: null, r: null, byHype: [] };
  const rows = r.map((m, i) => {
    const slice = r.slice(Math.max(0, i - window + 1), i + 1);
    return { id: m.id, title: m.title, hype: m.hype, score: m.score, delta: m.score - m.hype, seenAt: m.seenAt, rolling: mean(slice.map(x => x.score - x.hype)) };
  });
  const byHype = [1, 2, 3, 4, 5].map(level => {
    const hits = r.filter(m => Math.min(5, Math.max(1, Math.round(m.hype))) === level);
    return { level, n: hits.length, avg: hits.length ? mean(hits.map(m => m.score)) : null };
  });
  return {
    n: r.length,
    rows,
    bias: mean(rows.map(x => x.delta)),
    miss: mean(rows.map(x => Math.abs(x.delta))),
    r: pearson(r.map(m => m.hype), r.map(m => m.score)),
    byHype,
  };
}

// Bias alone can read 0 when big misses cancel out, so a small bias only counts as "right on" when the misses are small too.
export function verdict(bias, miss = 0) {
  if (bias == null) return "";
  if (Math.abs(bias) < 0.25) return miss < 0.75 ? "Your hype is right on" : `No lean either way, but you miss by ${fmtStars(miss)}`;
  return bias < 0 ? `You over-hype by ${fmtStars(-bias)}` : `You under-hype by ${fmtStars(bias)}`;
}

export function fmtStars(x) {
  const v = Math.round(x * 10) / 10;
  return (Number.isInteger(v) ? String(v) : v.toFixed(1)) + "★";
}

export function fmtDelta(x) {
  const v = Math.round(x * 10) / 10;
  if (v === 0) return "±0";
  return (v > 0 ? "+" : "−") + Math.abs(v).toString();
}

// ---------- calendar reminders (.ics) ----------
const icsEscape = s => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const compact = iso => iso.replace(/-/g, "");

function fold(line) {
  // RFC 5545: lines over 75 octets are folded with CRLF + space.
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out = [];
  let cur = "", len = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (len + n > (out.length ? 74 : 75)) { out.push(cur); cur = ""; len = 0; }
    cur += ch; len += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

// All-day events with a 9:00 alarm: a heads-up `lead` days before release (if still ahead), and release day.
export function icsFor(movie, { lead = 21, now = new Date(), stamp = new Date() } = {}) {
  if (!movie.release) return null;
  const events = [];
  const headsUp = addDays(movie.release, -lead);
  if (daysUntil(headsUp, now) >= 0) events.push({ uid: `hype-${movie.id}-lead`, date: headsUp, summary: `${movie.title} opens in ${lead} days` });
  if (daysUntil(movie.release, now) >= 0) events.push({ uid: `hype-${movie.id}-out`, date: movie.release, summary: `${movie.title} is out today` });
  if (!events.length) return null;
  const dtstamp = stamp.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Hype Check//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  for (const e of events) {
    lines.push("BEGIN:VEVENT", `UID:${e.uid}@hypecheck`, `DTSTAMP:${dtstamp}`,
      `DTSTART;VALUE=DATE:${compact(e.date)}`, `DTEND;VALUE=DATE:${compact(addDays(e.date, 1))}`,
      `SUMMARY:${icsEscape(e.summary)}`, "TRANSP:TRANSPARENT",
      "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsEscape(e.summary)}`, "TRIGGER;RELATED=START:PT9H", "END:VALARM",
      "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

// ---------- storage ----------
export const EMPTY = { version: 1, movies: {}, settings: { key: "", region: "US", lead: 21 } };

export function sanitize(data) {
  if (!data || typeof data !== "object") return structuredClone(EMPTY);
  const settings = { ...EMPTY.settings, ...(data.settings || {}) };
  settings.lead = [7, 14, 21, 28].includes(+settings.lead) ? +settings.lead : 21;
  const movies = {};
  for (const [id, m] of Object.entries(data.movies || {})) {
    if (!m || typeof m.title !== "string") continue;
    const star = v => (v == null || isNaN(+v) ? null : Math.min(5, Math.max(0.5, Math.round(+v * 2) / 2)));
    const genres = Array.isArray(m.genres) ? m.genres.filter(g => typeof g === "string") : undefined;
    movies[id] = { ...m, id: m.id ?? +id, hype: star(m.hype), score: star(m.score), ...(genres ? { genres } : {}) };
  }
  return { version: 1, movies, settings };
}
