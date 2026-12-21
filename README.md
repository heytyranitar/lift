# Lift

Personal workout logger (replacement for StrongLifts). Installable PWA, works offline, data stays on the device.
Everything is in `index.html` (markup, styles, app code) plus `sw.js` (offline support). There is no build step.

## Features
- **Workouts** from templates (A/B alternate as "Up next"), with a weight stepper, per-side plate list and tappable sets.
- **Plates** (Settings): plate sizes, optionally with how many of each you own (`45x4, 25x2, 10x2`; they go on in pairs, a size without a count means plenty). The per-side list uses the fewest plates that make the weight exactly, or says how much is short. When a weight can't be loaded, the exercise offers swaps: the nearest loadable weights above and below at the same sets × reps, and a lighter weight with more reps, all within about 5% of the planned volume. A swap is a one-off: progression treats it as the planned weight, so it doesn't pull your targets down. Undo works until a set is logged; History shows what a swap stood in for.
- **Progression** recalculated from history every time: linear (add weight on success, 10% deload after 3 missed sessions at the same weight), double progression (climb rep steps, then add weight), or hold. Today shows when a deload is coming.
- **Single rep** in Plan → Exercises adds one rep to one set per successful workout (8/8/8 → 9/8/8 → 9/9/8 → … → 12/12/12). A miss repeats the target. Completing all 12s adds the configured weight increment and resets to 8s. Select **Next reps** to choose a starting point for each lift. Switching into this mode or changing the set count starts at 8s and keeps your history.
- **Warm-ups** generated from the work weight: empty bar ×5, then about 40/60/80% for 5/3/2 reps. Exercises with "deadlift" in the name skip the empty bar. Per exercise: Auto, One light set (about 60% ×5, e.g. for curls) or Off (default Auto when the exercise has a bar weight).
- **Rest timer** that starts after each work set and after the last warm-up, chimes softly 10 s before and at the end (a quiet note, then a two-note chime; Settings can turn the sound off, leaving vibration), keeps the screen on, survives the app being closed, and switches to a longer rest after a missed set. Optional rest notifications (Settings) show "next set at …" while resting and alert you if the rest ends while you're out of the app. Their Done button logs the next set at full reps and starts the next rest without opening the app (a missed set still needs the app); the service worker posts the next notification itself, so it keeps going even when Android has put the app to sleep. Notifications are reliable on Android; on iPhone they are limited because iOS pauses web apps in the background, and there is no Done button.
- **History**: a month calendar (workout days marked with the template letter; tap one to jump to it) and the workout log: editable past workouts and a note per workout. New PRs are called out when a workout is saved.
- **Progress**: one row per lift with its current weight, pace (lb/week over the last 8 weeks) and, with a goal weight set in Plan, a projected date. After four full weeks, “Last gain N weeks ago” shows the elapsed weeks since the last milestone in workout history. Linear lifts track weight highs. Double-progression lifts count the first completed prescription, then a higher completed rep step at the same weight or a completed prescription at a new weight high. Hold lifts show neither pace nor a stall notice. Tap a row for its chart (1M / 3M / 6M / 1Y / All, Weight, Est. 1RM or Volume, tap to pick a workout) and heaviest / best estimated 1RM; one lift open at a time. Volume uses the actual weight lifted times all reps logged for that lift in the workout, including partial sets. Insights unlock after 30 workouts and show up to three patterns only when the data clearly backs them: sets made after under vs over 2 days since the same lift, by time of day, misses bunched on the last two sets, and time between work sets. The save message says when a new one appears. From mid-December through January a "Your year in lifting" card opens a year in review.
- **Set times**: each work set records when it was done (cleared if the set is undone), for the time-between-sets insight.
- **Themes**: match device, light, dark, and Gojo.

## Backup
- **Auto backup to a GitHub Gist.** Create a classic token with only the `gist` scope (GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic)) and paste it under Settings → Auto backup. The app writes a secret gist named `lift-backup.json` after each workout and when you leave the app with unsaved changes; failures retry later. Secret gists are unlisted, not private.
- **Restore** on a new phone: paste the same token, then Restore from Gist. A fresh install that finds an existing backup never overwrites it until you restore or tap Back up now.
- The token is stored on the phone under its own key (`lift.gist`) and is never included in backup files or the gist.
- **Backup file** (Settings): Save backup file (the share sheet when the phone allows sharing the file, otherwise a download to Downloads; it always says which happened) and Restore from file, which checks the file, shows how many workouts it holds and asks before replacing everything.

Data lives in `localStorage` under `lift.v1`. The in-progress workout (`active`) is left out of backups.

## Updating
After changing any file, bump `CACHE` in `sw.js` (e.g. `lift-v21`) so installed copies refresh. The number is shown at the bottom of the Settings tab. Open pages reload themselves when the new version takes over, unless a workout is in progress.

## Adding a theme
1. Add a `:root[data-theme="name"]{...}` block in `index.html` that sets every colour variable (`--bg`, `--surface`, `--ink`, `--muted`, `--line`, `--accent`, `--accent-ink`, `--ok`, `--ok-ink`, `--miss`, `--soft`, `color-scheme`) and optionally `--head` for the heading font.
2. If it uses a Google Font, add it to `THEME_FONT` (loaded only when the theme is picked), and add the name to `THEMES`.
3. Add an `<option>` to the Theme select in `vData()`.
4. Optional: a `.set.fresh::after` animation inside the `prefers-reduced-motion:no-preference` block plays on the set just completed (see Gojo).

## Tests
```
npm install
npx playwright install chromium   # first time only
npm test
```
`tests/run.js` drives the real app in headless Chromium: backup files, the Progress tab (pace, goals, stalls, insights, year in review), warm-ups, rest timer, notes, deloads and PRs, history editing, Gist backup and restore (GitHub mocked), service-worker updates under HTTP caching, and themes.
