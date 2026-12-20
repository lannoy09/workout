# Workout Tracker Work Notes

## Source files reviewed

- `index.html`: original marathon tracker and its workout data (plan ended 2026-11-29; still has the lift-as-cardio bug fixed below, not patched since the plan is complete).
- `index-2.html`: companion marathon plan with recovery mobility details (same status).

The new plan uses equipment mentioned in the source plans: Yukon/rotating bar, hex bar, multi-grip bench, landmine, cable row and lat pulldown stations, EZ bar, rope attachment, resistance bands, sliders/gliders, bike trainer, and rower.

## Current version

`strength-cardio-sites.html` is the source of truth. `strength-cardio.html` is generated from it with `BACKEND_URL = ''` (local-only); after editing the Sites file, regenerate the local copy rather than editing both.

The plan is 52 weeks plus a 3-day lead-in, **Fri 2027-01-01 through Sun 2028-01-02** (367 days):

- **Week 0 (Jan 1 to 3):** Week 1's Fri/Sat/Sun sessions (Upper B, easy trail run, mobility), so the plan starts on New Year's Day.
- **Week 1 onward (from Mon Jan 4):** the original plan moved forward exactly 6 weeks, so each session keeps its weekday.
- Morning strength sessions with a short bike or row warmup; longer, easy aerobic work in the evening.
- Saturday trail runs that build gradually, with deload weeks; recovery activity on Sundays.
- The saved custom-plan storage key is now `strength-cardio-custom-plan-v2`, so the new default replaces the old Nov 2026 plan saved on each device. The log key is unchanged, so progress logged earlier is kept.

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
