# Tests

```
cd tests && npm install && npm test
```

- `apps-script.test.js`: runs `workout/strength-cardio-sites-apps-script.gs` against a mock Sheets API that converts `YYYY-MM-DD` strings to dates the way Sheets does. Covers v1 migration, newest-wins upserts, clear, stale re-sends, and the `SYNC_KEY` check.
- `browser.test.js`: drives the tracker in headless Google Chrome (installed Chrome, `channel: 'chrome'`), Pacific time, with the Apps Script backend mocked. Covers dates, week view, logging, sync merge, the v1 guard, run targets, suggestions, the Progress tab, and the mobile layout. Screenshots go to `tests/output/` (gitignored).
