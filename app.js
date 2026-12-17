// Hype Check — UI. All logic that can be tested without a browser lives in core.js.
import * as C from "./core.js";

const STORE = "hypecheck.v1";
const REFRESH_AFTER = 12 * 3600 * 1000; // re-check release dates twice a day: they slip
const $ = (sel, el = document) => el.querySelector(sel);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const img = (path, size = "w185") => (path ? `https://image.tmdb.org/t/p/${size}${path}` : null);
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

// ---------- state ----------
let db = load();
let tab = "list";
function load() {
  try { return C.sanitize(JSON.parse(localStorage.getItem(STORE))); } catch { return structuredClone(C.EMPTY); }
}
function save() { localStorage.setItem(STORE, JSON.stringify(db)); }
const all = () => Object.values(db.movies);
const lead = () => db.settings.lead;
const todayISO = () => C.isoOf(new Date());
navigator.storage?.persist?.(); // ask the browser not to evict our data

// ---------- TMDB ----------
class NoKey extends Error {}
async function tmdb(path, params = {}) {
  const auth = C.authFor(db.settings.key);
  if (!auth) throw new NoKey("Add your TMDB key in Settings");
  const r = await fetch(C.tmdbURL(path, { language: "en-US", ...params }, auth), { headers: auth.headers });
  if (r.status === 401) throw new Error("TMDB didn't accept your key — check Settings");
  if (!r.ok) throw new Error(`TMDB error ${r.status}`);
  return r.json();
}
const details = id => tmdb(`/movie/${id}`, { append_to_response: "release_dates,watch/providers" });

async function refreshMovie(id) {
  const prev = db.movies[id];
  const d = await details(id);
  const m = C.movieFromDetails(d, db.settings.region, prev);
  m.fetchedAt = Date.now();
  db.movies[id] = m;
  save();
  return { m, moved: prev && prev.release && m.release && prev.release !== m.release };
}

let refreshing = false;
async function refreshStale() {
  if (refreshing || !C.authFor(db.settings.key) || !navigator.onLine) return;
  refreshing = true;
  // Unrated films: dates can slip, so re-check twice a day. Any film without genres yet (added before
  // genres were stored, rated ones included): fetch once so it shows up under the genre chips.
  const due = all().filter(m => (m.score == null && Date.now() - (m.fetchedAt || 0) > REFRESH_AFTER) || !Array.isArray(m.genres));
  const moved = [];
  const queue = [...due];
  const worker = async () => {
    while (queue.length) {
      const m = queue.shift();
      try { const r = await refreshMovie(m.id); if (r.moved) moved.push(r.m); } catch (e) { if (e instanceof NoKey) break; }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  refreshing = false;
  if (due.length) render();
  if (moved.length === 1) toast(`${moved[0].title} moved to ${fmtDate(moved[0].release)}`);
  else if (moved.length > 1) toast(`${moved.length} release dates moved`);
}

// ---------- formatting ----------
function fmtDate(iso, opts = {}) {
  const p = C.parseISO(iso);
  if (!p) return "Date not set";
  const d = new Date(p.y, p.m - 1, p.d);
  const withYear = p.y !== new Date().getFullYear();
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}), ...opts });
}
function whenLine(m) {
  const d = C.daysUntil(m.release);
  if (isNaN(d)) return "Release date not set";
  if (d > 1) return `Out in ${d} days`;
  if (d === 1) return "Out tomorrow";
  if (d === 0) return "Out today";
  if (d === -1) return "Out yesterday";
  return d > -60 ? `Out ${-d} days ago` : `Out ${fmtDate(m.release, { weekday: undefined })}`;
}

const STAR = '<path d="M12 2.8l2.8 5.7 6.3.9-4.55 4.43 1.07 6.27L12 17.15 6.38 20.1l1.07-6.27L2.9 9.4l6.3-.9z"/>';
function starsHTML(v, cls = "stars") {
  let out = "";
  for (let i = 1; i <= 5; i++) {
    const f = v >= i ? 1 : v >= i - 0.5 ? 0.5 : 0;
    out += `<span class="star" style="position:relative;display:inline-block;line-height:0">
      <svg viewBox="0 0 24 24" class="off" aria-hidden="true">${STAR}</svg>
      <span style="position:absolute;inset:0;width:${f * 100}%;overflow:hidden"><svg viewBox="0 0 24 24" aria-hidden="true" style="fill:currentColor">${STAR}</svg></span></span>`;
  }
  return `<span class="${cls}" role="img" aria-label="${v ? C.fmtStars(v) : "No rating"}">${out}</span>`;
}
const deltaHTML = d => `<span class="delta ${Math.abs(d) < 0.05 ? "even" : d > 0 ? "up" : "down"}">${C.fmtDelta(d)}</span>`;
const posterHTML = (m, size) => (m.poster ? `<img class="poster" loading="lazy" alt="" src="${img(m.poster, size)}">` : `<div class="poster">No art</div>`);

// ---------- star input ----------
// Drag or tap across the 5 stars; left half of a star = half a star. Arrow keys work too.
function mountStarInput(el, value, onChange) {
  let v = value || 0;
  const paint = () => {
    el.innerHTML = starsHTML(v, "star-input");
    el.setAttribute("aria-valuenow", v);
    const label = el.nextElementSibling;
    if (label?.classList.contains("star-value")) label.textContent = v ? C.fmtStars(v) : " ";
  };
  const at = e => {
    const r = el.firstElementChild.getBoundingClientRect();
    const x = Math.min(Math.max(e.clientX - r.left, 0), r.width);
    return Math.min(5, Math.max(0.5, Math.ceil((x / r.width) * 10) / 2));
  };
  let dragging = false;
  el.addEventListener("pointerdown", e => { dragging = true; el.setPointerCapture(e.pointerId); v = at(e); paint(); });
  el.addEventListener("pointermove", e => { if (dragging) { const n = at(e); if (n !== v) { v = n; paint(); } } });
  el.addEventListener("pointerup", () => { if (dragging) { dragging = false; onChange(v); } });
  el.addEventListener("pointercancel", () => { dragging = false; });
  el.addEventListener("keydown", e => {
    const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 0.5 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -0.5 : 0;
    if (step) { e.preventDefault(); v = Math.min(5, Math.max(0.5, (v || 0) + step)); paint(); onChange(v); }
  });
  el.setAttribute("role", "slider"); el.setAttribute("tabindex", "0");
  el.setAttribute("aria-valuemin", "0.5"); el.setAttribute("aria-valuemax", "5");
  paint();
}

// ---------- tabs ----------
const main = $("#main");
// Title search + genre chips over your own films, shared by the Watchlist and Seen tabs.
// The bar is built once per tab and then left alone, so typing never loses focus; only the chips and
// the list under it are redrawn.
const filter = { q: "", genres: new Set() };
let barTab = null;
const inTab = t => all().filter(m => !m.skipped && (t === "seen" ? m.score != null : m.score == null));

function render() {
  $("#title").textContent = { list: "Watchlist", seen: "Seen", stats: "Hype vs real" }[tab];
  document.querySelectorAll(".tabs button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
  const films = tab === "stats" ? [] : inTab(tab);
  if (!films.length) { barTab = null; main.innerHTML = tab === "list" ? listView([]) : tab === "seen" ? seenView([]) : statsView(); return; }
  if (barTab !== tab || !$("#filters", main)) {
    main.innerHTML = `<div id="filters" class="filters">
        <input type="search" inputmode="search" enterkeyhint="search" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="Search your films by title" aria-label="Search your films by title">
        <div class="chips" role="group" aria-label="Filter by genre"></div>
      </div><div id="content"></div>`;
    const input = $("#filters input", main);
    input.value = filter.q;
    input.addEventListener("input", () => { filter.q = input.value; paintFilters(); });
    input.addEventListener("keydown", e => { if (e.key === "Enter") input.blur(); });
    $("#filters .chips", main).addEventListener("click", e => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.clear != null) { filter.genres.clear(); filter.q = ""; input.value = ""; }
      else filter.genres.has(b.dataset.genre) ? filter.genres.delete(b.dataset.genre) : filter.genres.add(b.dataset.genre);
      paintFilters();
    });
    barTab = tab;
  }
  paintFilters();
}

function paintFilters() {
  const films = inTab(tab);
  const counts = C.genreCounts(films);
  for (const g of filter.genres) if (!counts.some(c => c.name === g)) counts.push({ name: g, count: 0 }); // keep picked chips visible
  counts.sort((a, b) => filter.genres.has(b.name) - filter.genres.has(a.name)); // picked first: the row redraws scrolled to its start
  const active = C.filterActive(filter);
  $("#filters .chips", main).innerHTML = (active ? `<button class="chip clear" data-clear>Clear</button>` : "") +
    (counts.length ? counts.map(c => `<button class="chip" data-genre="${esc(c.name)}" aria-pressed="${filter.genres.has(c.name)}">${esc(c.name)} <span>${c.count}</span></button>`).join("")
      : `<span class="chip-note">Genres appear as your films load from TMDB</span>`);
  const shown = films.filter(m => C.matches(m, filter));
  $("#content", main).innerHTML = shown.length ? (tab === "list" ? listView(shown, active) : seenView(shown))
    : `<div class="empty"><h3>No films match</h3><p>Nothing ${tab === "seen" ? "you've rated" : "on your watchlist"} fits ${describeFilter()}.</p>
       <button class="btn quiet" style="max-width:200px" data-act="clear-filter">Clear search</button></div>`;
}

function describeFilter() {
  const parts = [];
  if (C.normalize(filter.q)) parts.push(`“${esc(filter.q.trim())}”`);
  if (filter.genres.size) parts.push([...filter.genres].map(esc).join(" + "));
  return parts.join(" in ");
}
document.querySelector(".tabs").addEventListener("click", e => {
  const b = e.target.closest("button[data-tab]");
  if (!b) return;
  if (tab === b.dataset.tab) { main.scrollTo({ top: 0, behavior: "smooth" }); return; }
  tab = b.dataset.tab; main.scrollTop = 0; render();
});
main.addEventListener("scroll", () => $(".top").classList.toggle("scrolled", main.scrollTop > 4), { passive: true });
main.addEventListener("click", e => {
  const a = e.target.closest("[data-open],[data-act]");
  if (!a) return;
  if (a.dataset.open) openMovie(+a.dataset.open);
  else if (a.dataset.act === "add") openAdd();
  else if (a.dataset.act === "settings") openSettings();
  else if (a.dataset.act === "clear-filter") { filter.q = ""; filter.genres.clear(); const i = $("#filters input", main); if (i) i.value = ""; paintFilters(); }
});
$("#btn-add").addEventListener("click", openAdd);
$("#btn-settings").addEventListener("click", openSettings);

const TICKET_ICON = '<svg class="big" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8.5V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2.5a2.5 2.5 0 0 0 0 5V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4.5a2.5 2.5 0 0 0 0-5Z"/><path d="M14 4v16" stroke-dasharray="2 2.5"/></svg>';

function listView(films, filtered = false) {
  const g = C.grouped(films, new Date(), lead());
  const count = Object.values(g).reduce((s, x) => s + x.length, 0);
  if (!count) {
    const noKey = !C.authFor(db.settings.key);
    return `<div class="empty">${TICKET_ICON}
      <h3>${noKey ? "One step first" : "Nothing on the list"}</h3>
      <p>${noKey ? "Hype Check looks movies up on TMDB. Paste your free TMDB key in Settings." : "Saw a trailer you liked? Add it here with how excited you are."}</p>
      <button class="btn primary" style="max-width:240px" data-act="${noKey ? "settings" : "add"}">${noKey ? "Open Settings" : "Add a movie"}</button></div>`;
  }
  let html = "";
  const next = g.soon[0];
  if (next && !filtered) { // the heads-up banner is for the whole list, not a search result
    const d = C.daysUntil(next.release);
    html += `<div class="banner"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>
      <span><b>${esc(next.title)}</b> ${d === 1 ? "opens tomorrow" : `opens in ${d} days`}${g.soon.length > 1 ? ` · ${g.soon.length - 1} more within ${lead()} days` : ""}</span></div>`;
  }
  for (const [key, label] of C.SECTIONS) {
    if (!g[key].length) continue;
    html += `<div class="section"><h2>${label}</h2><span class="count">${g[key].length}</span></div>`;
    html += g[key].map(m => card(m, key)).join("");
  }
  return html;
}

function card(m, status) {
  const d = C.daysUntil(m.release);
  let right = "", meta = esc(whenLine(m)), metaCls = "";
  if (status === "out" || status === "stale") {
    right = `<span class="rate-pill">Rate</span>`;
    if (status === "stale" && m.providers?.stream?.[0]) meta = `Streaming on ${esc(m.providers.stream[0].name)}`;
  } else if (status === "soon" || status === "later") {
    const big = d > 999 ? Math.round(d / 365) : d;
    right = `<span class="stub ${status === "soon" ? "hot" : ""}"><b>${big}</b><small>${d > 999 ? "years" : d === 1 ? "day" : "days"}</small></span>`;
    meta = esc(fmtDate(m.release));
    if (status === "soon") metaCls = "soon";
  }
  if (m.movedFrom && status !== "out" && status !== "stale") meta += ` <span class="moved">· was ${esc(fmtDate(m.movedFrom, { weekday: undefined }))}</span>`;
  return `<button class="card" data-open="${m.id}">${posterHTML(m)}
    <div class="body"><span class="t">${esc(m.title)}</span><span class="meta ${metaCls}">${meta}</span>${m.hype ? starsHTML(m.hype) : `<span class="meta">No hype set</span>`}</div>
    <div class="right">${right}</div></button>`;
}

function seenView(films) {
  const seen = films.filter(m => m.score != null).sort((a, b) => (b.seenAt || "").localeCompare(a.seenAt || ""));
  if (!seen.length) return `<div class="empty">${TICKET_ICON}<h3>No movies rated</h3><p>When you see something from your list, open it and rate it. It lands here with your hype next to the real thing.</p></div>`;
  return `<div class="section"><h2>Most recent first</h2><span class="count">${seen.length}</span></div>` + seen.map(m => `
    <button class="card" data-open="${m.id}">${posterHTML(m)}
      <div class="body"><span class="t">${esc(m.title)}</span>
        <span class="meta">${m.hype != null ? `Hype ${C.fmtStars(m.hype)} → ${C.fmtStars(m.score)}` : `Rated ${C.fmtStars(m.score)} · no hype`}</span>
        <span class="meta" style="color:var(--muted)">Seen ${esc(fmtDate(m.seenAt, { weekday: undefined }))}</span></div>
      <div class="right">${m.hype != null ? deltaHTML(m.score - m.hype) : ""}</div></button>`).join("");
}

// ---------- stats ----------
function statsView() {
  const s = C.stats(all());
  if (!s.n) return `<div class="empty">${TICKET_ICON}<h3>No data yet</h3><p>Every movie you hype and then rate becomes a point here: how excited you were vs. how good it was.</p></div>`;
  const tiles = [
    ["Rated", s.n, "with a hype guess"],
    ["Bias", C.fmtDelta(s.bias) + "★", "average of real − hype"],
    ["Miss", (Math.round(s.miss * 10) / 10) + "★", "average distance, either way"],
    ["Correlation", s.r == null ? "–" : s.r.toFixed(2), s.r == null ? "needs 3 rated movies" : "hype vs real (Pearson r)"],
  ].map(([k, v, sub]) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${sub}</div></div>`).join("");
  const calib = s.byHype.filter(b => b.n).map(b => `<tr><td>${b.level}★ hype</td><td>${b.n}</td><td>${C.fmtStars(b.avg)}</td></tr>`).join("");
  return `<div class="verdict">${C.verdict(s.bias, s.miss)}</div>
    <div class="tiles">${tiles}</div>
    <div class="block"><h4>Real − hype, in the order you saw them</h4>${deltaChart(s.rows)}
      <div class="legend"><span><i style="background:var(--up)"></i>Better than hyped</span><span><i style="background:var(--down)"></i>Worse</span><span><i style="background:var(--accent);height:3px"></i>5-movie average</span></div></div>
    <div class="block"><h4>Hype vs real</h4>${scatter(s.rows)}
      <div class="legend"><span>Above the line: it beat your hype</span></div></div>
    <div class="block"><h4>When you hype it this much, it turns out…</h4>
      <table class="calib"><tr><th>Hype</th><th>Movies</th><th>Real avg</th></tr>${calib}</table></div>`;
}

function deltaChart(rowsAll) {
  const rows = rowsAll.slice(-30);
  const W = 340, H = 170, L = 24, R = 6, T = 8, B = 8, max = 4.5;
  const y = v => T + (H - T - B) * (max - v) / (2 * max);
  const bw = (W - L - R) / rows.length, x = i => L + bw * i + bw / 2;
  const bars = rows.map((r, i) => {
    const top = Math.min(y(r.delta), y(0)), h = Math.max(Math.abs(y(r.delta) - y(0)), 2);
    const col = Math.abs(r.delta) < 0.05 ? "var(--gray)" : r.delta > 0 ? "var(--up)" : "var(--down)";
    return `<rect x="${x(i) - Math.min(bw * 0.32, 9)}" y="${top}" width="${Math.min(bw * 0.64, 18)}" height="${h}" rx="3" fill="${col}"><title>${esc(r.title)}: ${C.fmtDelta(r.delta)}</title></rect>`;
  }).join("");
  const line = rows.length > 1 ? `<polyline points="${rows.map((r, i) => `${x(i)},${y(r.rolling)}`).join(" ")}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>` : "";
  const grid = [-4, -2, 0, 2, 4].map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" ${v ? 'stroke-dasharray="2 4"' : ""}/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v > 0 ? "+" + v : v}</text>`).join("");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Bar chart of real minus hype for each rated movie">${grid}${bars}${line}</svg>`;
}

function scatter(rows) {
  const W = 340, H = 300, L = 26, R = 8, T = 8, B = 24;
  const x = v => L + (W - L - R) * (v - 0.5) / 4.5, y = v => T + (H - T - B) * (5 - v) / 4.5;
  const jitter = id => (((id * 2654435761) >>> 0) % 1000) / 1000 - 0.5; // stable per movie, so stacked points spread
  const ticks = [1, 2, 3, 4, 5];
  const grid = ticks.map(v => `<line x1="${x(v)}" x2="${x(v)}" y1="${T}" y2="${H - B}" stroke="var(--line)" stroke-dasharray="2 4"/><line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" stroke-dasharray="2 4"/>
    <text x="${x(v)}" y="${H - 6}" text-anchor="middle">${v}★</text><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join("");
  const diag = `<line x1="${x(0.5)}" y1="${y(0.5)}" x2="${x(5)}" y2="${y(5)}" stroke="var(--gray)" stroke-width="1.5" stroke-dasharray="5 5"/>`;
  const dots = rows.map(r => {
    const col = Math.abs(r.delta) < 0.05 ? "var(--gray)" : r.delta > 0 ? "var(--up)" : "var(--down)";
    return `<circle cx="${x(r.hype) + jitter(r.id) * 10}" cy="${y(r.score) + jitter(r.id + 7) * 10}" r="6" fill="${col}" fill-opacity=".85"><title>${esc(r.title)}: hype ${r.hype}, real ${r.score}</title></circle>`;
  }).join("");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Scatter of hype against real rating">${grid}${diag}${dots}
    <text x="${W - R}" y="${H - B - 6}" text-anchor="end">hype →</text><text x="${L + 4}" y="${T + 12}">real ↑</text></svg>`;
}

// ---------- sheets ----------
const sheets = [];
function openSheet({ title, left = { label: "Close", act: "close" }, right = null, body }) {
  const el = document.createElement("section");
  el.className = "sheet";
  el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", title);
  el.innerHTML = `<div class="sheet-head">
      <div class="left"><button class="text-btn" data-sheet="left">${esc(left.label)}</button></div>
      <h2>${esc(title)}</h2>
      <div class="right">${right ? `<button class="text-btn" data-sheet="right">${esc(right.label)}</button>` : ""}</div>
    </div><div class="sheet-body">${body}</div>`;
  $("#sheet-root").append(el);
  sheets.push(el);
  el.querySelector('[data-sheet="left"]').addEventListener("click", () => (left.act === "close" ? closeSheet() : left.act()));
  if (right) el.querySelector('[data-sheet="right"]').addEventListener("click", () => right.act());
  requestAnimationFrame(() => el.classList.add("open"));
  return el;
}
function closeSheet(all = false) {
  const n = all ? sheets.length : 1;
  for (let i = 0; i < n; i++) {
    const el = sheets.pop();
    if (!el) break;
    el.classList.remove("open");
    setTimeout(() => el.remove(), 200);
  }
  resetScroll();
}

// iOS scrolls the whole document to keep a focused field above the keyboard, and doesn't always
// scroll it back. Our layout never scrolls the document, so any offset is that leftover: undo it.
function resetScroll() { if (window.scrollY || document.documentElement.scrollTop) window.scrollTo(0, 0); }
document.addEventListener("focusout", () => setTimeout(resetScroll, 50));
window.visualViewport?.addEventListener("resize", () => { if (window.visualViewport.height >= window.innerHeight - 1) resetScroll(); });

// ---------- add ----------
function openAdd() {
  const el = openSheet({ title: "Add a movie", body: `<div class="search"><input type="search" inputmode="search" enterkeyhint="search" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="Movie title"></div><div class="results"></div>` });
  const input = $("input", el), results = $(".results", el);
  input.focus({ preventScroll: true }); // still inside the tap, so iOS opens the keyboard; the sheet is already in place
  if (!C.authFor(db.settings.key)) results.innerHTML = `<p class="note">Add your TMDB key in Settings first.</p>`;
  let timer = 0, seq = 0;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) { results.innerHTML = ""; return; }
    timer = setTimeout(async () => {
      const mine = ++seq;
      results.innerHTML = `<p class="note">Searching…</p>`;
      try {
        const data = await tmdb("/search/movie", { query: q, include_adult: "false", page: 1 });
        if (mine !== seq) return;
        const list = (data.results || []).slice(0, 20);
        results.innerHTML = list.length ? list.map(r => `<button class="result" data-id="${r.id}">${posterHTML({ poster: r.poster_path }, "w92")}
          <div><div class="t">${esc(r.title)}</div><div class="meta">${r.release_date ? esc(fmtDate(r.release_date, { weekday: undefined })) : "No date yet"}</div></div>
          <span class="have">${db.movies[r.id] ? "On your list" : ""}</span></button>`).join("") : `<p class="note">No movies match “${esc(q)}”.</p>`;
      } catch (e) { if (mine === seq) results.innerHTML = `<p class="note">${esc(e.message)}</p>`; }
    }, 300);
  });
  input.addEventListener("keydown", e => { if (e.key === "Enter") input.blur(); });
  results.addEventListener("click", e => {
    const b = e.target.closest(".result");
    if (!b) return;
    if (db.movies[b.dataset.id]) { closeSheet(); openMovie(+b.dataset.id); } else openConfirm(+b.dataset.id);
  });
}

async function openConfirm(id) {
  let hype = 0, alreadySeen = false, remind = false, m = null;
  const el = openSheet({ title: "Add to watchlist", left: { label: "Back", act: "close" }, body: `<p class="note">Loading…</p>` });
  const body = $(".sheet-body", el);
  try { m = C.movieFromDetails(await details(id), db.settings.region); } catch (e) { body.innerHTML = `<p class="note">${esc(e.message)}</p>`; return; }
  const out = C.daysUntil(m.release) <= 0, canRemind = !!C.icsFor(m, { lead: lead() });
  body.innerHTML = `${heroHTML(m)}
    ${out ? providersHTML(m) : ""}
    <div class="block"><h4 class="q">How excited are you?</h4><div class="si"></div><div class="star-value"></div>
      ${out ? `<label class="toggle-row"><span>I've already seen it — rate it instead</span><input type="checkbox" class="seen-t"></label>` : ""}
      ${canRemind ? `<label class="toggle-row"><span>Add calendar reminders (${lead()} days before and on release day)</span><input type="checkbox" class="remind-t"></label>` : ""}
    </div>
    <div style="margin-top:20px"><button class="btn primary go" disabled>Add to watchlist</button></div>`;
  const go = $(".go", body);
  mountStarInput($(".si", body), 0, v => { hype = v; go.disabled = false; });
  $(".seen-t", body)?.addEventListener("change", e => {
    alreadySeen = e.target.checked;
    $(".q", body).textContent = alreadySeen ? "How was it?" : "How excited are you?";
    go.textContent = alreadySeen ? "Save rating" : "Add to watchlist";
  });
  $(".remind-t", body)?.addEventListener("change", e => { remind = e.target.checked; });
  go.addEventListener("click", () => {
    if (!hype) return;
    const rec = { ...m, addedAt: todayISO(), fetchedAt: Date.now(), hype: alreadySeen ? null : hype, score: alreadySeen ? hype : null, seenAt: alreadySeen ? todayISO() : null };
    db.movies[id] = rec;
    save();
    if (remind) downloadICS(rec);
    closeSheet(true);
    tab = alreadySeen ? "seen" : "list";
    render();
    toast(alreadySeen ? `Rated ${rec.title} (no hype, so it's left out of the stats)` : `Added ${rec.title}`);
  });
}

// ---------- movie detail ----------
function heroHTML(m) {
  const d = C.daysUntil(m.release);
  const soon = d > 0 && d <= lead();
  const meta = [m.year, m.runtime ? `${Math.floor(m.runtime / 60)}h ${m.runtime % 60}m` : null, (m.genres || []).slice(0, 3).join(", ")].filter(Boolean).join(" · ");
  return `<div class="hero">${posterHTML(m, "w342")}<div><h3>${esc(m.title)}</h3><div class="meta">${esc(meta)}</div>
    <div class="when ${soon ? "soon" : ""}">${esc(whenLine(m))}</div>
    ${m.release && d > 1 ? `<div class="meta">${esc(fmtDate(m.release))}${m.releaseType === 4 ? " · streaming release" : ""}</div>` : ""}
    ${m.movedFrom ? `<div class="meta" style="color:var(--muted)">Was ${esc(fmtDate(m.movedFrom, { weekday: undefined }))}</div>` : ""}</div></div>
    ${m.overview ? `<p class="overview">${esc(m.overview)}</p>` : ""}`;
}

function providersHTML(m) {
  const p = m.providers;
  const groups = p ? [["Streaming", p.stream], ["Free", p.free], ["Rent", p.rent], ["Buy", p.buy]].filter(([, l]) => l.length) : [];
  const inner = groups.length ? groups.map(([label, l]) => `<div class="group"><div class="label">${label}</div><div class="logos">${l.slice(0, 8).map(x =>
    `<span class="logo">${x.logo ? `<img alt="" src="${img(x.logo, "w92")}">` : ""}${esc(x.name)}</span>`).join("")}</div></div>`).join("")
    : `<p class="meta" style="margin:0;color:var(--gray)">Not streaming in your region yet${C.daysUntil(m.release) > -60 ? " — probably still only in theaters" : ""}.</p>`;
  return `<div class="block providers"><h4>Where to watch</h4>${inner}
    ${p?.link ? `<a href="${esc(p.link)}" target="_blank" rel="noopener">All options on TMDB ›</a>` : ""}
    <div class="attrib">Streaming data from JustWatch.</div></div>`;
}

function openMovie(id) {
  const m = db.movies[id];
  if (!m) return;
  const el = openSheet({ title: m.title, body: "" });
  const body = $(".sheet-body", el);
  const draw = () => {
    const m = db.movies[id];
    const out = C.daysUntil(m.release) <= 0, rated = m.score != null;
    const canRemind = !rated && !!C.icsFor(m, { lead: lead() });
    body.innerHTML = `${heroHTML(m)}
      ${rated ? `<div class="block"><h4>Hype vs real</h4><div class="row"><div>${m.hype != null ? `${starsHTML(m.hype)} <span class="meta">hype</span>` : `<span class="meta">No hype guess</span>`}</div>${m.hype != null ? deltaHTML(m.score - m.hype) : ""}</div>
          <h4 style="margin-top:14px">Your rating · seen ${esc(fmtDate(m.seenAt, { weekday: undefined }))}</h4><div class="si-score"></div><div class="star-value"></div></div>`
      : `<div class="block"><h4>Your hype</h4><div class="si-hype"></div><div class="star-value"></div></div>
         <div class="block"><h4>${out ? "Seen it? How was it?" : "Saw it early? How was it?"}</h4><div class="si-score"></div><div class="star-value"></div>
           <button class="btn primary save-score" style="margin-top:12px" disabled>Save rating</button></div>`}
      ${out || rated ? providersHTML(m) : ""}
      <div style="margin-top:24px">
        ${canRemind ? `<button class="btn quiet remind">Add calendar reminders</button>` : ""}
        <a class="btn quiet" href="https://www.themoviedb.org/movie/${m.id}" target="_blank" rel="noopener" style="text-decoration:none">View on TMDB</a>
        <button class="btn danger remove">Remove from Hype Check</button>
      </div>`;
    let score = m.score || 0;
    if (!rated) mountStarInput($(".si-hype", body), m.hype, v => { db.movies[id].hype = v; save(); render(); });
    mountStarInput($(".si-score", body), m.score, v => {
      score = v;
      if (rated) { db.movies[id].score = v; save(); render(); draw(); } else $(".save-score", body).disabled = false;
    });
    $(".save-score", body)?.addEventListener("click", () => {
      if (!score) return;
      Object.assign(db.movies[id], { score, seenAt: todayISO() });
      save(); render();
      const h = db.movies[id].hype;
      toast(h != null ? `${C.fmtDelta(score - h)}★ vs your hype` : "Rated");
      draw();
    });
    $(".remind", body)?.addEventListener("click", () => downloadICS(db.movies[id]));
    $(".remove", body).addEventListener("click", () => {
      if (!confirm(`Remove ${m.title}?${rated ? " Its rating leaves your stats too." : ""}`)) return;
      delete db.movies[id]; save(); closeSheet(); render();
    });
  };
  draw();
  // Fresh dates and streaming info, quietly.
  if (C.authFor(db.settings.key) && navigator.onLine) refreshMovie(id).then(() => { if (sheets.at(-1) === el) draw(); render(); }).catch(() => {});
}

// ---------- reminders ----------
function downloadICS(m) {
  const ics = C.icsFor(m, { lead: lead() });
  if (!ics) { toast("Nothing left to remind you about"); return; }
  if (isIOS) {
    // iOS hands a text/calendar URL to Calendar's "Add All" sheet; a download would just land in Files.
    location.href = "data:text/calendar;charset=utf-8," + encodeURIComponent(ics);
  } else {
    const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: m.title.replace(/[^\w\- ]+/g, "").trim() + ".ics" });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}

// ---------- settings ----------
const REGIONS = [["US", "United States"], ["CA", "Canada"], ["GB", "United Kingdom"], ["IE", "Ireland"], ["AU", "Australia"], ["NZ", "New Zealand"], ["DE", "Germany"], ["FR", "France"], ["ES", "Spain"], ["IT", "Italy"], ["NL", "Netherlands"], ["SE", "Sweden"], ["JP", "Japan"], ["BR", "Brazil"], ["MX", "Mexico"], ["IN", "India"]];
function openSettings() {
  const s = db.settings;
  const el = openSheet({ title: "Settings", left: { label: "Done", act: "close" }, body: `
    <div class="field"><label for="k">TMDB key</label>
      <input id="k" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="API Read Access Token or API key" value="${esc(s.key)}">
      <div class="hint">Free: make an account at <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">themoviedb.org → Settings → API</a> and paste the long <b>API Read Access Token</b>. It stays on this phone.</div>
      <button class="btn quiet test" style="margin-top:10px">Test key</button></div>
    <div class="field"><label for="r">Release dates and streaming for</label>
      <select id="r">${REGIONS.map(([c, n]) => `<option value="${c}" ${c === s.region ? "selected" : ""}>${n}</option>`).join("")}</select></div>
    <div class="field"><label>“Coming soon” and heads-up reminder</label>
      <div class="seg">${[7, 14, 21, 28].map(n => `<button data-lead="${n}" aria-pressed="${n === s.lead}">${n} days</button>`).join("")}</div></div>
    <div class="field"><label>Backup</label>
      <button class="btn quiet export">Export backup</button>
      <button class="btn quiet import">Import backup</button><input type="file" accept="application/json,.json" class="file" hidden>
      <div class="hint">Your list lives only on this phone. Export now and then.</div></div>
    <p class="attrib">This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming availability from JustWatch.</p>
    <p class="attrib">Screen: ${esc(screenInfo())}</p>` });
  const body = $(".sheet-body", el);
  $("#k", body).addEventListener("change", e => { s.key = e.target.value.trim(); save(); render(); refreshStale(); });
  $(".test", body).addEventListener("click", async () => {
    s.key = $("#k", body).value.trim(); save();
    try { await tmdb("/configuration"); toast("Key works"); render(); refreshStale(); } catch (e) { toast(e.message); }
  });
  $("#r", body).addEventListener("change", e => {
    s.region = e.target.value;
    for (const m of all()) m.fetchedAt = 0; // dates and providers differ by region
    save(); refreshStale();
  });
  body.querySelectorAll("[data-lead]").forEach(b => b.addEventListener("click", () => {
    s.lead = +b.dataset.lead; save(); render();
    body.querySelectorAll("[data-lead]").forEach(x => x.setAttribute("aria-pressed", String(+x.dataset.lead === s.lead)));
  }));
  $(".export", body).addEventListener("click", async () => {
    const backup = { ...db, settings: { ...db.settings, key: "" } }; // never put the key in a file
    const file = new File([JSON.stringify(backup, null, 2)], `hype-check-${todayISO()}.json`, { type: "application/json" });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); } catch {} return; }
    const url = URL.createObjectURL(file);
    Object.assign(document.createElement("a"), { href: url, download: file.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  });
  const fileInput = $(".file", body);
  $(".import", body).addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const f = fileInput.files[0];
    if (!f) return;
    try {
      const data = C.sanitize(JSON.parse(await f.text()));
      const n = Object.keys(data.movies).length;
      if (!confirm(`Replace your list with ${n} movies from this backup?`)) return;
      db = { ...data, settings: { ...data.settings, key: db.settings.key } };
      save(); render(); toast(`Imported ${n} movies`);
    } catch { toast("That file isn't a Hype Check backup"); }
  });
}

// What this phone reports about its screen, so layout problems can be diagnosed from a screenshot of Settings.
function screenInfo() {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;visibility:hidden;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)";
  document.body.append(probe);
  const cs = getComputedStyle(probe), top = parseFloat(cs.paddingTop) || 0, bottom = parseFloat(cs.paddingBottom) || 0;
  probe.remove();
  const app = $("#app").getBoundingClientRect();
  const mode = navigator.standalone || matchMedia("(display-mode: standalone)").matches ? "Home Screen app" : "Safari tab";
  return `${mode} · screen ${screen.width}×${screen.height} · app ${Math.round(app.width)}×${Math.round(app.height)} · insets top ${top}, bottom ${bottom}`;
}

// ---------- toast ----------
let toastTimer = 0;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}

// ---------- boot ----------
render();
refreshStale();
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { render(); refreshStale(); } });
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
