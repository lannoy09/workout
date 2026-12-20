# Workout Tracker Work Notes

## Layout

- `strength-cardio-sites.html`: **primary** tracker, served by GitHub Pages (https://lannoy09.github.io/workout/) with Google Sheets sync. Source of truth. Google Sites is no longer used.
- `index.html`: redirect to `strength-cardio-sites.html` (keeps the old Pages URL working; not a copy, so it never goes out of date).
- `strength-cardio.html`: local-only build, generated from the Sites file with `BACKEND_URL = ''`.
- `strength-cardio-sites-apps-script.gs`: Sheets backend.
- `generate_plan.py`: builds the plan and writes it into the Sites file, then regenerates `strength-cardio.html`. Run `python3 generate_plan.py` after any plan change; don't hand-edit `DEFAULT_WORKOUT_DATA`.
- `archive/`: the 2026 marathon trackers: `run.html` (formerly `index.html`, which was byte-identical to it; the duplicate was deleted) and `marathon-2026-mobility-plan.html` (formerly `index-2.html`). See `archive/README.md`.

The new plan uses equipment mentioned in the source plans: Yukon/rotating bar, hex bar, multi-grip bench, landmine, cable row and lat pulldown stations, EZ bar, rope attachment, resistance bands, sliders/gliders, bike trainer, and rower.

## Current version

`strength-cardio-sites.html` is the source of truth. `strength-cardio.html` is generated from it with `BACKEND_URL = ''` (local-only); after editing the Sites file, regenerate the local copy rather than editing both.

The plan is 52 weeks plus a 3-day lead-in, **Fri 2027-01-01 through Sun 2028-01-02** (367 days):

- **Week 0 (Jan 1 to 3):** Week 1's Fri/Sat/Sun sessions (Upper B, a 1.5 mi easy run, a 3 mi long run, mobility), so the plan starts on New Year's Day.
- **Week 1 onward (from Mon Jan 4):** the periodized plan from `generate_plan.py`: 4 phases x 12 weeks (Hypertrophy, Strength, Power/Hybrid, Peak Strength), each 3 build weeks + 1 deload, then weeks 49-52 Deload, Technique, Peak Prep, TEST. Primary lift variants rotate per phase with RPE/% cues.
- Morning strength sessions with a short bike or row warmup; longer, easy aerobic work in the evening.
- Recovery activity on Sundays; every 4th week is a deload.
- The saved custom-plan storage key is now `strength-cardio-custom-plan-v2`, so the new default replaces the old Nov 2026 plan saved on each device. The log key is unchanged, so progress logged earlier is kept.

## Run targets (2026-12-20)

Running uses the 2026 marathon plan's distances (`archive/run.html`) as mileage targets, 3 runs a week:

| Slot | Session | Source distance |
|---|---|---|
| Wed PM | Easy Run (was "Easy Run or Bike") | Marathon Thursday run |
| Fri PM | Easy Run (was Row Z2) | Marathon Friday run |
| Sat AM | Long Run (was time-based trail run) | Marathon Saturday long run |

- **Weeks 1 to 36:** marathon progression, weekly target from 7.5 mi to a 37.5 mi peak (week 35; 20 mi long run). Deload weeks fall on the same weeks in both plans (every 4th).
- **Weeks 37 to 52:** maintenance base, no race: 6 / 5 / 14 mi (25 mi a week); deload weeks 4.5 / 3.5 / 10 mi (18 mi). Marathon weeks 37 to 48 (peak, taper, race) were deliberately not used.
- Each run session carries `targetMiles`. Cards show the target and logged miles as a % of target; the week view shows weekly target vs logged. The distance field accepts `4.2`, `4.2 mi`, or `7 km`. Imported Excel plans fall back to parsing "X mi" from notes.

## Tracker features merged from gh-pages (2026-12-20)

The Nov 26-27 work on `gh-pages` (periodized plan, generator, features) was never merged to `main`; it is now:

- Auto-fill last session's top weight on new lift logs; select-on-focus for reps.
- PR detection on save (toast + vibrate).
- In-modal rest timer (60/90/120/180s).
- Weekly summary in Week view: sessions, sets, PRs, missed, volume (now uses local dates, not UTC).

Finale weeks 49-52 have no Wednesday run slot, so they carry 2 runs (13.5 to 19 mi).

## Pass 1-3 features (2026-12-20)

- **Logging:** last session + suggested weight on each lift (Try +5 / Repeat / Deload), reps pre-fill the low end of the range, weight carries forward across sets, tap a set to check it off (starts the rest timer at your last-chosen length; if any set is checked, only checked sets are saved), Remove log (syncs as a newer deleted entry), confirm before logging a future day, Escape closes dialogs, swipe changes day/week.
- **Progress tab:** completion, miles vs target, volume, PRs; estimated 1RM per lift family (Squat, Bench, Deadlift, Overhead Press; variants combined) or per lift; weekly running vs target, volume, completion. Every chart has a Table view.
- **Speed:** no in-browser Babel (the code has no JSX) and the Excel reader loads only on Import: first render 3.2 s -> 0.72 s, download 3.65 MB -> 0.88 MB (phone viewport, 4x CPU throttle).
- **Sync key setup:** Settings > Copy setup link gives `...#key=<SYNC_KEY>`; open it once per device. The key is stored locally and stripped from the URL; the #fragment never reaches a server. Never commit the key (the repo is public).
- **Tests:** `cd tests && npm install && npm test` (Apps Script mock + headless Chrome scenarios).

## Individual lift logging fix

Each strength exercise is displayed as its own card. The user can open a lift and enter sets, reps, weight, and notes; the saved weight and set/rep details appear on that lift's card.

A classification bug initially treated individual lift objects as cardio because they do not have a session-level `exercises` property. `isCardioEntry` now identifies cardio sessions by their explicit type or session shape, so individual lifts open the strength logger and save independently.

## Date handling fix (2026-12-20)

Dates were round-tripped through `toISOString()` (UTC). In Pacific time this opened the app on tomorrow's date after 4pm, and shifted the week view to Tue through Mon. All date math now uses local-time helpers (`toISODate`, `parseISODate`, `addDays`, `todayISO`). Before the plan starts, the app opens on its first day.

## Google Sheets sync v2 (2026-12-20)

v1 stored the whole log as one JSON blob in `State!A1`. That would have passed the Sheets 50,000-character cell limit around 2027-01-21, let one device overwrite another's entries, didn't sync Clear Progress, and kept adding duplicate History rows.

v2 (`strength-cardio-sites-apps-script.gs`):

1. **One row per exercise** in the `Log` sheet, updated in place (readable history; no cell size limit).
2. **Upsert, newest wins:** each entry carries `updatedAt`; the server ignores older writes, and the client merges entry by entry and pushes anything the Sheet is missing (covers saves made offline).
3. **Clear progress syncs** through a `CLEARED_AT` script property; devices drop older entries.
4. **SYNC_KEY** script property, entered once per device in Settings, so the URL alone no longer allows reading or writing.
5. **Automatic migration:** on first request, the v1 `State!A1` blob is imported once; the `State` sheet is left as a backup.

**Deploy step:** paste the new `.gs`, add `SYNC_KEY`, then Manage deployments > edit > New version (keeps the same URL). The tracker shows "⚠ Offline" until the key is entered on that device.

## Pass 4: dummy-data validation and fixes (2026-12-20)

`tests/fullstack.sim.js` (`npm run sim`) seeds 8 weeks of deterministic training into the real `.gs` (mock Sheets in a Node vm), routes the browser's sync calls into it, and checks Progress tiles against an independent computation, the setup link, set check-offs, offline saves, cross-device removal, and export.

1. **Sheet text safety:** Summary and Notes columns are text-formatted and formula-looking values get an apostrophe prefix. Blank weights no longer summarize as a leading `-`, which Sheets can parse as a formula. Requires an Apps Script redeploy (New version).
2. **Deload suggestion has a number:** uses the plan's percentage ("60% of W3 load"); notes without one default to 70%.
3. **Partial check-off is visible:** Save reads "Save 2 of 4 sets", with "Save all" to keep unchecked sets. The `done` flag is no longer stored.
4. **e1RM headline excludes deloads;** deload points are hollow and labeled in the tooltip and table.
5. **Export backup (JSON)** in Settings.
6. **44px set check button;** optional **RPE 6 to 10** per lift, shown in "Last", the chart tooltip, and the Sheet summary.

## Row and trainer targets (2026-12-20)

`apply_cardio_targets()` in `generate_plan.py` gives every row a meter target (`targetMeters`, plus `paceOffset`/`refSplit`) and every trainer ride a mile target (`targetBikeMiles`, converted at `BIKE_Z2_MPH` = 17 with a time cap). The app shows them like run targets (badge, % of target) and parses "6,000 m", "6k", "45", "45:30", "1:05:00".

| Phase (weeks) | Tue PM row (W1 / W2 / W3) | Mon / Thu trainer miles (W1 / W2 / W3) | Run mi/week |
|---|---|---|---|
| 1 Hypertrophy Base (1-12) | 6,000 / 7,000 / 8,000 m steady, P10k +12 to 15s | 15 / 17.5 / 20 and 12 / 13 / 14 | 7.5 to 13.75 |
| 2 Strength (13-24) | 3 / 4 / 5 × 1,500 m threshold, P10k -2 to 0s | 13 / 14 / 15 and 11 / 12 / 12 | 14.5 to 26.5 |
| 3 Power / Hybrid (25-36) | 6 / 8 / 10 × 250 m power, P10k -12s | 9 / 10 / 10 and 8 / 8 / 9 | 22 to 37.5 |
| 4 Peak Strength (37-48) | 7,000 / 7,000 / 8,000 m steady, last 1,000 m at P10k | 13 / 14 / 15 and 11 / 12 / 12 | 25 |

Deload weeks: row 5,000 m easy (4,000 m in Phase 3), trainer 7 mi. Weeks 49-52: row 4,000 to 3,000 m easy. `ROW_10K_SPLIT` = 2:00.75 (40:15 10k), so notes print absolute splits (steady 2:12.8 to 2:15.8, threshold 1:58.8 to 2:00.8, power 1:48.8).

**Cardio suggestions** (`getCardioSuggestion`, the cardio counterpart of the lift rule), from the newest earlier session of the same kind:

1. **Row:** estimated 10k pace = logged split (Pace field, or time / distance) minus that session's `paceOffset`; 0.5 s/500m faster if it hit 95% of its distance; plus today's offset. Continuous rows also get a time estimate.
2. **Bike:** hold the last Zone 2 speed (speed is not chased in Z2) and estimate time for today's miles.
3. **Run:** hold the last easy pace and estimate time.
4. **Fell short** (under 90% of its target): build back with +10%, capped at today's target.

Suggestions show on the card and in the dialog, and pre-set the Pace, Duration and Distance placeholders (placeholders only, so nothing is logged unless typed).
