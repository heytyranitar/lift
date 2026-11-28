# Lift: notes for AI coding agents

Personal workout logger (a StrongLifts replacement): an installable PWA that works offline and keeps
all data on the phone. The owner uses it on Android. `README.md` describes the features from a
user's point of view; this file is what you need to change the code safely.

## Workflow (do this every time)
- Push every finished change straight to `main`: no pull request, no need to ask first. If you work
  on another branch, fast-forward `main` to it. Never force-push `main`; if it can't be
  fast-forwarded (someone else pushed), stop and ask.
- Before pushing: `npm test` must pass, and bump `CACHE` in `sw.js` (`lift-vN` → `lift-vN+1`)
  whenever a file the app serves changes (`index.html`, `sw.js`, `manifest.webmanifest`, icons) so
  installed copies update. The number shows at the bottom of the Settings tab, and is how the owner
  checks their phone has the change. Docs and tests alone need no bump.
- Pull first (`git fetch origin main`): other sessions push to `main` too, and a stale checkout
  has already led to wrong answers about what the app does.
- Every behaviour change gets a test in `tests/run.js`. Check the new test fails without the change
  (break the code on purpose, run, restore) before trusting it.
- Keep `README.md`'s feature list in step with what you change.

## Layout
No build step, no framework, no dependencies at runtime.
- `index.html`: markup, CSS and all app code in one IIFE, in this order: helpers and `defaults()`;
  loading `S`; themes (`THEMES`, `THEME_FONT`, `applyTheme`); backup checks (`entryProblem`,
  `backupProblem`); backup file (`shareBackup`); Gist backup (`gh`, `syncGist`, `restoreGist`);
  progression (`nextTarget`, `trendText`); plates (`sideStock`, `sideExact`, `perSide`) and swaps
  (`swapOptions`); warm-ups (`warmups`); rest timer (`startRest`, `beep`, `wake`, `tick`); rest
  notifications (`restNote`, `setDone`, `syncRest`); views (`vToday`/`vActive`, `vHist`, `vProg`,
  `vPlan`, `vData`, `render`); then the three document listeners (`click`, `input`, `change`).
- `sw.js`: offline cache (network-first for app files, with `cache: 'no-cache'` and installs with
  `cache: 'reload'`, because GitHub Pages' `max-age` otherwise served stale pages after updates),
  the page's version label, and notification taps (`noteClick`).
- `tests/run.js`: the test suite (below).

## How the app works
- **State**: one object `S`, saved whole to `localStorage['lift.v1']` by `save()` after every action.
  UI-only state (open tab, confirms, open panels) lives in `ui` and is never saved.
- **Rendering**: `render()` rebuilds `#view` with `innerHTML` from the `v*()` view function for
  `ui.tab`. Views return HTML strings; always pass user text through `esc()`.
- **Actions**: elements carry `data-a="name"` (plus `data-*` arguments); the single `click`
  listener switches on it, then calls `save(); render();`. Form fields carry `data-f="name"` and
  are handled in the `change` listener (or `input` for live typing).
- **Progression is never stored.** `nextTarget(ex)` replays the whole history every time, so
  editing or deleting a past workout fixes future targets automatically.
- **Tabs**: Today (`today`), History (`hist`), Progress (`prog`), Plan (`plan`), Settings (`data`).

## Data model (`S`)
- `ex[]`: exercises `{id, name, rule: 'linear'|'double'|'hold', sets, reps, steps[] (double),
  inc, start, bar (0 = no plates), stage0, override? (next weight set by hand), warm?
  ('auto'|'light'|'off'), goal?}`.
- `templates[]`: `{id, name, ex: [exercise ids]}`. "Up next" alternates the ids `A` and `B` only.
- `sessions[]`: finished workouts `{id, date (finish time), start, dur, tid, name, note?, entries[]}`.
- Entry (in a session or the active workout): `{exId, name, weight, nSets, reps, stage, sets[]
  (reps done per set, null = not done), at[]? (when each set was done), swap? {w, n, r} (the plan a
  swap stood in for), wd[]? (warm-ups ticked; active workout only, dropped on finish)}`.
- `active`: the workout in progress `{tid, start, entries[], note?, rest? (the rest timer)}`, or
  null. It is left out of the Gist backup.
- `settings`: `rest`, `restFail`, `plates[]` (sizes), `plateCount?` ({size: count owned; pairs go
  on each side; missing = plenty}), `wake`, `theme`, `notify`, `sound`.
- Elsewhere: `localStorage['lift.gist']` holds the Gist token and status; never put it in `S`.

**Adding or changing a field** means: update `entryProblem`/`backupProblem` (a backup with a bad
field is rejected with a reason, and one with an unknown-to-old-code field must still load), give
old data a sensible default, and if you remove a setting, clean it up on load (see `applyTheme`
deleting old keys and old themes falling back to "Match device").

## Rules learned the hard way
- **File inputs live outside `#view`** (`#restorefile`). A render while the system picker is open
  replaces the input and the chosen file is silently lost.
- **Inputs that save on `change` must not re-render** if the next tap could land on a button (e.g.
  History edit fields, the workout note): the blur re-renders, the button is replaced mid-tap and
  the tap is swallowed. Save without `render()` there.
- **Never fail silently.** Show what happened (share refused → saved to Downloads, with a message;
  bad backup → the reason; Gist errors → status line).
- **Swaps are one-offs**: progression treats a swapped entry as its planned weight (`swap.w`).
- **Notifications must work with the page asleep.** Android freezes the page with the screen off;
  the service worker posts the next rest notification itself from the data the tapped one carried.
- **The Today screen stays uncluttered.** Analysis goes in Progress; things that need data
  (insights) stay hidden until there is enough to mean something.
- **Respect `prefers-reduced-motion`** for animations; animate only `transform`/`opacity`.

## Style
- Match the existing code: compact, dense lines, short names, comments only for the non-obvious why.
- Colours come from theme variables (`--bg`, `--surface`, `--ink`, `--muted`, `--line`, `--accent`,
  `--ok`, `--miss`, ...); never hard-code a colour outside a theme block. Check new UI in light and
  in the Gojo theme.
- Weights are in pounds; format with `fw()`, dates with `fmtDate()`.

## Tests
`npm install`, `npx playwright install chromium` (first time), then `npm test`.
- One file, a tiny harness: `test(name, fn)`, `eq`, `ok`; each test opens the real `index.html`
  in headless Chromium and returns the page's errors (any error fails the test).
- Uses the full Chromium build (`channel: 'chromium'`), because the slimmer headless shell has no
  notifications.
- Helpers: `open()`, `state(p)`, `withState(p, fn)` (start from the app's defaults, change them,
  reload), `session()`/`entry()` to build history, `serve()` for an HTTP server that caches like
  GitHub Pages (service-worker tests), `siteCopy()` for a modified copy of the app.
- GitHub is mocked with `ctx.route`; dates are fixed with `ctx.clock.setFixedTime`.
- Things the headless browser can't do (a frozen page, Android's share sheet, real audio) are
  stood in for with stubs; say so in the test.
- Use made-up data in tests, never the owner's real backup.
