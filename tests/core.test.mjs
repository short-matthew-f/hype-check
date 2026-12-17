// Behavior tests for core.js. Run: node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import * as C from "../core.js";

const on = (y, m, d, h = 12) => new Date(y, m - 1, d, h);

test("daysUntil counts calendar days, not 24h blocks", () => {
  assert.equal(C.daysUntil("2026-12-17", on(2026, 12, 17, 23)), 0);
  assert.equal(C.daysUntil("2026-12-18", on(2026, 12, 17, 23)), 1);
  assert.equal(C.daysUntil("2026-12-16", on(2026, 12, 17, 0)), -1);
  assert.equal(C.daysUntil("2027-03-05", on(2026, 12, 17)), 78);
  assert.ok(Number.isNaN(C.daysUntil(null, on(2026, 12, 17))));
});

test("daysUntil is not thrown off by a DST change in between", () => {
  assert.equal(C.daysUntil("2027-03-15", on(2027, 3, 13, 1)), 2); // US DST starts Mar 14 2027
});

test("pickReleaseDate prefers wide theatrical in the region over premieres and other countries", () => {
  const details = {
    release_date: "2027-02-01",
    release_dates: { results: [
      { iso_3166_1: "GB", release_dates: [{ type: 3, release_date: "2027-02-10T00:00:00.000Z" }] },
      { iso_3166_1: "US", release_dates: [
        { type: 1, release_date: "2027-02-20T00:00:00.000Z" },
        { type: 3, release_date: "2027-03-05T00:00:00.000Z" },
        { type: 4, release_date: "2027-04-01T00:00:00.000Z" },
      ] },
    ] },
  };
  assert.deepEqual(C.pickReleaseDate(details, "US"), { date: "2027-03-05", type: 3, regional: true });
  assert.equal(C.pickReleaseDate(details, "GB").date, "2027-02-10");
});

test("pickReleaseDate uses digital release for a streaming-only film, and falls back to the global date", () => {
  const streaming = { release_dates: { results: [{ iso_3166_1: "US", release_dates: [{ type: 4, release_date: "2027-01-09T00:00:00.000Z" }] }] } };
  assert.equal(C.pickReleaseDate(streaming).date, "2027-01-09");
  assert.deepEqual(C.pickReleaseDate({ release_date: "2027-06-01" }), { date: "2027-06-01", type: null, regional: false });
  assert.equal(C.pickReleaseDate({ release_date: "" }).date, null);
});

test("authFor sends a read-access token as Bearer and a v3 key as a query param", () => {
  assert.deepEqual(C.authFor("eyJhbGciOi.abc.def").headers, { Authorization: "Bearer eyJhbGciOi.abc.def" });
  assert.deepEqual(C.authFor(" 0123abcd ").params, { api_key: "0123abcd" });
  assert.equal(C.authFor(""), null);
  const url = C.tmdbURL("/search/movie", { query: "dune part three" }, C.authFor("k1"));
  assert.match(url, /query=dune\+part\+three/);
  assert.match(url, /api_key=k1/);
});

test("providersFor groups streaming, free, rent and buy by priority, and returns null when nothing is offered", () => {
  const details = { "watch/providers": { results: { US: {
    link: "https://www.themoviedb.org/movie/1/watch?locale=US",
    flatrate: [{ provider_name: "B", display_priority: 5 }, { provider_name: "A", display_priority: 1 }],
    ads: [{ provider_name: "Free TV", display_priority: 3 }],
    rent: [{ provider_name: "R", display_priority: 2 }],
  } } } };
  const p = C.providersFor(details, "US");
  assert.deepEqual(p.stream.map(x => x.name), ["A", "B"]);
  assert.deepEqual(p.free.map(x => x.name), ["Free TV"]);
  assert.deepEqual(p.rent.map(x => x.name), ["R"]);
  assert.equal(p.link, "https://www.themoviedb.org/movie/1/watch?locale=US");
  assert.equal(C.providersFor(details, "CA"), null);
  assert.equal(C.providersFor({ "watch/providers": { results: { US: { link: "x" } } } }, "US"), null);
});

test("movieFromDetails keeps your ratings and remembers when a release date slips", () => {
  const prev = { id: 7, title: "Old", release: "2027-03-05", hype: 4, addedAt: "2026-12-01" };
  const m = C.movieFromDetails({ id: 7, title: "New Title", release_date: "2027-05-01" }, "US", prev);
  assert.equal(m.release, "2027-05-01");
  assert.equal(m.movedFrom, "2027-03-05");
  assert.equal(m.hype, 4);
  assert.equal(m.title, "New Title");
  const again = C.movieFromDetails({ id: 7, title: "New Title", release_date: "2027-05-01" }, "US", m);
  assert.equal(again.movedFrom, "2027-03-05");
});

test("statusOf sorts films into out / soon / later / tba / stale / seen", () => {
  const now = on(2026, 12, 17);
  assert.equal(C.statusOf({ release: "2026-12-17" }, now), "out");
  assert.equal(C.statusOf({ release: "2026-12-30" }, now, 21), "soon");
  assert.equal(C.statusOf({ release: "2027-01-07" }, now, 21), "soon");  // exactly 21 days out
  assert.equal(C.statusOf({ release: "2027-01-08" }, now, 21), "later");
  assert.equal(C.statusOf({ release: null }, now), "tba");
  assert.equal(C.statusOf({ release: "2026-09-01" }, now), "stale");
  assert.equal(C.statusOf({ release: "2026-12-01", score: 3 }, now), "seen");
});

test("grouped hides skipped films and orders upcoming soonest first", () => {
  const now = on(2026, 12, 17);
  const g = C.grouped([
    { title: "C", release: "2027-06-01" }, { title: "A", release: "2027-02-01" },
    { title: "Gone", release: "2027-02-01", skipped: true }, { title: "Out1", release: "2026-12-01" }, { title: "Out2", release: "2026-12-10" },
  ], now);
  assert.deepEqual(g.later.map(m => m.title), ["A", "C"]);
  assert.deepEqual(g.out.map(m => m.title), ["Out2", "Out1"]);
});

test("stats: bias is actual minus hype, miss is mean absolute error, by seen date", () => {
  const s = C.stats([
    { id: 1, title: "Late", hype: 3, score: 4, seenAt: "2027-01-03" },
    { id: 2, title: "Early", hype: 5, score: 2, seenAt: "2027-01-01" },
    { id: 3, title: "Mid", hype: 4, score: 4, seenAt: "2027-01-02" },
    { id: 4, title: "Unrated", hype: 4, seenAt: null },
    { id: 5, title: "No hype", score: 5, seenAt: "2027-01-04" },
  ]);
  assert.equal(s.n, 3);
  assert.deepEqual(s.rows.map(r => r.title), ["Early", "Mid", "Late"]);
  assert.deepEqual(s.rows.map(r => r.delta), [-3, 0, 1]);
  assert.equal(s.bias, -2 / 3);
  assert.equal(s.miss, 4 / 3);
  assert.equal(s.rows[2].rolling, -2 / 3);
  assert.equal(s.byHype.find(b => b.level === 4).avg, 4);
  assert.equal(C.verdict(s.bias), "You over-hype by 0.7★");
});

test("pearson r is null below 3 points or with no spread, and 1 for a perfect line", () => {
  assert.equal(C.pearson([1, 2], [1, 2]), null);
  assert.equal(C.pearson([3, 3, 3], [1, 2, 3]), null);
  assert.ok(Math.abs(C.pearson([1, 2, 3], [2, 4, 6]) - 1) < 1e-12);
});

test("fmtDelta and verdict read naturally", () => {
  assert.equal(C.fmtDelta(1.5), "+1.5");
  assert.equal(C.fmtDelta(-0.5), "−0.5");
  assert.equal(C.fmtDelta(0.04), "±0");
  assert.equal(C.verdict(0.1, 0.3), "Your hype is right on");
  assert.equal(C.verdict(0, 1.2), "No lean either way, but you miss by 1.2★"); // +2 and −2 cancel: not "right on"
  assert.equal(C.verdict(1), "You under-hype by 1★");
});

test("icsFor makes a heads-up and a release-day event with 9am alarms, escaped and CRLF", () => {
  const ics = C.icsFor({ id: 42, title: "Salt, Iron; Fire", release: "2027-03-05" }, { lead: 21, now: on(2026, 12, 17), stamp: new Date(Date.UTC(2026, 11, 17, 18, 0, 0)) });
  assert.match(ics, /DTSTART;VALUE=DATE:20270212\r\n/);
  assert.match(ics, /DTSTART;VALUE=DATE:20270305\r\n/);
  assert.match(ics, /DTEND;VALUE=DATE:20270306\r\n/);
  assert.match(ics, /SUMMARY:Salt\\, Iron\\; Fire opens in 21 days/);
  assert.equal((ics.match(/TRIGGER;RELATED=START:PT9H/g) || []).length, 2);
  assert.match(ics, /DTSTAMP:20261217T180000Z/);
  assert.ok(!/[^\r]\n/.test(ics), "every line ends in CRLF");
});

test("icsFor skips a heads-up that has passed, and returns null for a released or undated film", () => {
  const ics = C.icsFor({ id: 1, title: "Soon", release: "2026-12-30" }, { lead: 21, now: on(2026, 12, 17) });
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 1);
  assert.match(ics, /is out today/);
  assert.equal(C.icsFor({ id: 1, title: "Old", release: "2026-12-01" }, { now: on(2026, 12, 17) }), null);
  assert.equal(C.icsFor({ id: 1, title: "TBA", release: null }), null);
});

test("long ics lines are folded under 75 octets", () => {
  const ics = C.icsFor({ id: 1, title: "A".repeat(120), release: "2027-06-01" }, { now: on(2026, 12, 17) });
  for (const line of ics.split("\r\n")) assert.ok(new TextEncoder().encode(line).length <= 75, line);
});

test("movieFromDetails stores genre names and an original title only when it differs", () => {
  const m = C.movieFromDetails({ id: 1, title: "Spirited Away", original_title: "千と千尋の神隠し", genres: [{ id: 16, name: "Animation" }, { id: 14, name: "Fantasy" }] });
  assert.deepEqual(m.genres, ["Animation", "Fantasy"]);
  assert.equal(m.originalTitle, "千と千尋の神隠し");
  const same = C.movieFromDetails({ id: 2, title: "Low Tide", original_title: "Low Tide" }, "US", { genres: ["Drama"] });
  assert.equal(same.originalTitle, null);
  assert.deepEqual(same.genres, ["Drama"], "keeps known genres when a response has none");
});

test("title search ignores case, accents, punctuation and word order", () => {
  const m = { title: "Spider-Man: Beyond the Café", genres: [] };
  assert.ok(C.matches(m, { q: "spider man" }));
  assert.ok(C.matches(m, { q: "CAFE beyond" }));
  assert.ok(C.matches(m, { q: "spid" }), "partial words match while typing");
  assert.ok(!C.matches(m, { q: "spider woman" }));
  assert.ok(C.matches({ title: "Spirited Away", originalTitle: "Sen to Chihiro" }, { q: "chihiro" }), "original title counts");
  assert.ok(C.matches(m, { q: "   " }), "blank search matches everything");
});

test("selected genres all have to be on the film, and combine with the title search", () => {
  const hc = { title: "Night Shift", genres: ["Horror", "Comedy"] };
  const h = { title: "Night Train", genres: ["Horror"] };
  assert.ok(C.matches(hc, { genres: ["Horror", "Comedy"] }));
  assert.ok(!C.matches(h, { genres: ["Horror", "Comedy"] }));
  assert.ok(C.matches(h, { genres: new Set(["Horror"]) }), "accepts a Set");
  assert.ok(!C.matches({ title: "Untagged" }, { genres: ["Horror"] }), "a film with no genres yet doesn't match a genre filter");
  assert.ok(!C.matches(hc, { q: "train", genres: ["Horror"] }));
  assert.ok(C.matches(h, { q: "train", genres: ["Horror"] }));
});

test("filterActive is false for an empty or whitespace-only filter", () => {
  assert.equal(C.filterActive({ q: "  ", genres: new Set() }), false);
  assert.equal(C.filterActive({ q: "a" }), true);
  assert.equal(C.filterActive({ genres: ["Drama"] }), true);
});

test("genreCounts lists genres on your films, most common first, then A to Z", () => {
  const counts = C.genreCounts([{ genres: ["Horror", "Comedy"] }, { genres: ["Horror", "Horror"] }, { genres: ["Drama"] }, {}]);
  assert.deepEqual(counts, [{ name: "Horror", count: 2 }, { name: "Comedy", count: 1 }, { name: "Drama", count: 1 }]);
});

test("sanitize repairs imported data: clamps stars to half steps, drops junk, defaults settings", () => {
  const s = C.sanitize({ movies: { 9: { title: "X", hype: 7, score: 2.26 }, bad: { nope: 1 } }, settings: { lead: 99, key: "k" } });
  assert.equal(s.movies[9].hype, 5);
  assert.equal(s.movies[9].score, 2.5);
  assert.equal(s.movies[9].id, 9);
  assert.equal(s.movies.bad, undefined);
  assert.equal(s.settings.lead, 21);
  assert.equal(s.settings.key, "k");
  assert.equal(s.settings.region, "US");
  assert.deepEqual(C.sanitize(null), C.EMPTY);
});
