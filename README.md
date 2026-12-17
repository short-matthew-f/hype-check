# Hype Check

A personal PWA for the movies whose trailers caught your eye. Rate how hyped you are when you add one, get a heads-up before it opens, rate it after you see it, and track how good your hype turns out to be.

## Put it on GitHub Pages (about 5 minutes)

1. Create a new public repo, e.g. `hype-check`.
2. Upload every file in this folder to the repo's root (keep `icons/` and `tests/` as folders).
3. In the repo, go to **Settings → Pages → Build and deployment → Source: Deploy from a branch**, then pick `main` and `/ (root)`. Save.
4. After a minute the site is live at `https://<you>.github.io/hype-check/`.
5. On your iPhone, open that URL **in Safari**, then tap **Share → Add to Home Screen**. From then on, open it from the icon: it runs full screen.

## TMDB key (free)

1. Make an account at themoviedb.org, then go to **Settings → API** and request a developer key (personal use).
2. Copy the long **API Read Access Token** (it starts with `eyJ`). The shorter v3 "API Key" works too.
3. In the app, open **Settings** (the gear icon) and paste it. Then tap **Test key**.

The key is saved only in the app's storage on your phone. It is not in the code, the repo or backups.

## What it does

- **Add:** Search TMDB as you type, pick the movie, set your hype from ½★ to 5★, and optionally add calendar reminders.
- **Watchlist:** Movies are grouped into Out now, Coming soon (within your heads-up window), Later, Date not set, and Out a while. Each upcoming movie shows a ticket stub with the number of days left. A banner at the top names the next movie to open.
- **Release dates that slip:** Each date is re-checked against TMDB twice a day while the app is open. If a date changes, the card shows "was Feb 5" and you get a short notice.
- **Where to watch:** For any released movie, the detail sheet lists streaming, free, rent and buy options in your region (data from JustWatch via TMDB). Movies that have been out a while show "Streaming on X" right on their card.
- **Rate:** Open the movie and rate it. Your hype stays visible next to your rating, and it can't be changed once you've rated.
- **Hype vs real:** Shows a verdict, plus bias (average of real − hype), miss (average absolute error) and Pearson r. There's a bar chart of each delta in the order you saw the movies, with a 5-movie rolling average; a scatter of hype against real with the y = x line; and a calibration table ("when you hype it 4★, it turns out 3.6★").
- **Search your films:** Watchlist and Seen each have a search box and a row of genre chips. Typed words match the title or original title in any order, partial words included, ignoring case, accents and punctuation. Chips list only the genres on that tab's films, with counts. Picking two chips narrows the list ("Horror" + "Comedy" = horror comedies). Films added before genres were stored get theirs filled in automatically the next time the app opens online.
- **Backup:** Export and import JSON from Settings. The key is stripped from exports.

## iPhone screen handling

- `viewport-fit=cover` plus `black-translucent` status bar: the app draws under the status bar, and every header is padded by `env(safe-area-inset-top)` so nothing hides behind the notch or Dynamic Island.
- The bottom tab bar is padded by `env(safe-area-inset-bottom)` to stay clear of the home indicator. Left and right insets are handled too.
- The page itself never scrolls; only the content area does. That stops iOS rubber-banding the header down past the status bar.
- Text inputs use 17px text, because iOS zooms the page when a field under 16px gets focus.
- `100dvh` is used so the layout follows the visible area when Safari's toolbars move.

## Decisions, and what was rejected

| Decision | Why |
|---|---|
| **Web app, not a Home Screen widget** | Widgets can't take text input, so adding a movie by title would have meant going through a chat. Rejected for that reason. |
| **GitHub Pages, not a Claude artifact** | Hosting on Pages gives a real full-screen Home Screen app with dependable storage that you own. A Claude artifact opens inside Claude, and its browser storage can come back empty. |
| **TMDB, not Wikidata** | TMDB has US theatrical dates by release type, posters, search, and streaming availability. Wikidata needs no key but is patchy for upcoming films and has no streaming data. |
| **Calendar file (.ics) for reminders, not push notifications** | iOS web apps can't schedule their own local notifications; Web Push needs a server. Instead the app creates an all-day "opens in N days" event and a "release day" event, each with a 9:00 alarm. **Deferred:** a small Cloudflare Worker with a cron trigger could send real pushes later. |
| **Release date picked by type** | US wide theatrical (TMDB type 3) first, then limited theatrical (2), then digital (4) for streaming-first films. Premieres (1) come last, so a festival date doesn't count as "out". |
| **Hype locked after rating** | Otherwise you could edit your guess afterward and the stats would mean nothing. |
| **"Already seen it" adds a rating with no hype** | A hype guess made after seeing the movie isn't a guess, so those movies are left out of the stats. |
| **Verdict uses bias and miss together** | A bias of 0 can come from +2 and −2 cancelling out. So the verdict only says "right on" when the average miss is under 0.75★. |
| **Half-star scale (½–5)** | Fine enough to show deltas, and quick to set with one swipe. |
| **Search covers only your films** | The Add screen already searches all of TMDB, so this is for finding things you've saved. |
| **Picking more genres narrows the list** | The alternative (a film matching any picked genre) was rejected: on a list this size, narrowing is the more useful behavior. |
| **The search sticks when you switch between Watchlist and Seen** | One search question ("anything horror?") spans both tabs. **Not done:** filtering the Hype vs real stats by genre. It's possible, but you didn't ask for it. |
| **No framework, no build step** | Plain ES modules, so it's easy to change from a phone or straight on GitHub. |

## Fixes

- **2026-12-17: Add screen was blank while the keyboard was up (seen on a real iPhone).** The search field was focused while its screen was still sliding up from below the bottom edge. iOS scrolled the document toward the field, which left the screen out of view until the keyboard closed. Fix: screens now fade in already in place instead of sliding; focus uses `preventScroll`; and the document snaps back to the top when the keyboard closes or a screen closes. *Rejected:* waiting until the slide finishes to focus. iOS only opens the keyboard for a focus that happens inside the tap itself.

- **2026-12-17: Top and bottom of the screen were wrong in the Home Screen app (iOS 26).** Measured from a screenshot: the header sat about 30pt below the status bar inside a blurred band, and there was a blank band of about 60pt under the tab bar. Cause: iOS 26.1 no longer draws Home Screen web apps under the status bar and reports a top safe-area inset of 0, and `100dvh` comes back short in that mode. Fix: the status bar is now solid `black` instead of `black-translucent`, and `#app` is sized by `position: fixed; inset: 0` instead of `100dvh`. Settings now shows a "Screen" line (mode, screen size, app size, insets) for diagnosing future layout reports. *Rejected:* keeping `black-translucent` with a hard-coded top padding. It breaks on iOS versions that still draw under the status bar, and the padding would differ by phone model. **Note:** iOS reads the status-bar setting when the app is added to the Home Screen, so it must be removed and added again for that part to take effect.

## Tests

`node --test tests/core.test.mjs` runs 21 behavior tests on `core.js`. They cover calendar-day counting (including across DST), release-type preference, token vs key auth, provider grouping, detecting slipped dates, list grouping, bias/miss/r, the verdict, .ics output (dates, escaping, CRLF, line folding), repairing imported data, and title/genre search.

## Not yet tested on a real iPhone

- **Calendar hand-off from the Home Screen app.** The app opens a `text/calendar` data URL, and iOS should show Calendar's "Add All" sheet. If it doesn't, the fallback is to share the .ics file through the share sheet.
- **The live TMDB API.** The screens were checked at iPhone size with TMDB mocked and the safe-area insets forced on. The live API was never called, because I had no key.

Data and images from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming availability from JustWatch.
