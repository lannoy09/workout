// Full-stack simulation: real client (headless Chrome) <-> real Apps Script code (Node vm, mock Sheets).
// Seeds 8 weeks of deterministic dummy training into the backend, then checks that what the app shows
// matches an independent computation, and exercises multi-device sync, set check-offs, Remove log,
// offline saves and the #key setup link. Never touches the live Sheet.
// Run: cd tests && node fullstack.sim.js
const { chromium, devices } = require('playwright-core');
const assert = require('assert');
const fs = require('fs'), path = require('path');
const { makeEnv } = require('./lib/mock-sheets');

const DIR = path.resolve(__dirname, '..', 'workout') + '/';
const OUT = path.join(__dirname, 'output'); fs.mkdirSync(OUT, { recursive: true });
const html = fs.readFileSync(DIR + 'strength-cardio-sites.html', 'utf8');
const plan = JSON.parse(/const DEFAULT_WORKOUT_DATA = (\{.*?\});\n/s.exec(html)[1]);
const KEY = 'simkey0123456789abcdef0123456789abcdef01234567';
const TODAY = '2027-02-26';                       // Fri, week 8
const NOW = new Date(TODAY + 'T18:00:00-08:00');

// ---------- deterministic dummy history (Jan 1 .. Feb 25) ----------
let seed = 42; const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const base = n => /squat/i.test(n) ? 135 : /deadlift|rack pull/i.test(n) ? 185 : /bench/i.test(n) ? 115 : /overhead|push press/i.test(n) ? 75 : /row|pulldown|pull-up|curl/i.test(n) ? 60 : 30;
const range = r => { const m = /^(\d+)\s*(?:[–-]\s*(\d+))?$/.exec(String(r || '').trim()); return m ? [+m[1], +(m[2] || m[1])] : null; };
const isDeloadWeek = w => [4, 8].includes(w);
const history = []; let ts = Date.parse('2027-01-01T00:00:00Z');
Object.keys(plan).sort().filter(d => d < TODAY).forEach(d => {
  const day = plan[d], wk = day.week;
  ['am', 'pm'].forEach(s => {
    const p = day[s]; if (!p) return;
    if (rnd() < 0.1) return;                        // ~10% sessions skipped
    if (p.exercises) p.exercises.forEach(ex => {
      const n = Math.max(1, Math.min(6, parseInt(ex.sets, 10) || 1)), rr = range(ex.reps);
      const w = Math.round((base(ex.name) + 5 * wk) * (isDeloadWeek(wk) ? 0.6 : 1) / 5) * 5;
      const setLogs = Array.from({ length: n }, () => ({ weight: String(w), reps: rr ? String(rr[0] + (rnd() < 0.3 ? 1 : 0) - (rnd() < 0.1 ? 1 : 0)) : ex.reps, notes: '' }));
      history.push({ date: d, session: s, key: ex.name, entry: { setLogs, notes: '', completed: true, updatedAt: ts += 1000 } });
    });
    else {
      const e = { duration: `${30 + Math.round(rnd() * 20)} min`, distance: '', avgPace: '', heartRate: String(128 + Math.round(rnd() * 15)), notes: '', completed: true, updatedAt: ts += 1000 };
      if (p.targetMiles) { const mi = p.targetMiles * (0.85 + rnd() * 0.25); e.distance = rnd() < 0.2 ? `${(mi / 0.621371).toFixed(2)} km` : `${mi.toFixed(2)} mi`; }
      history.push({ date: d, session: s, key: p.session, entry: e });
    }
  });
});

// ---------- independent expectations (same definitions the UI documents) ----------
function expected(log) {
  const miles = t => { const m = /([\d.]+)\s*(km|k\b|mi|miles?)?/i.exec(t || ''); if (!m) return 0; const v = parseFloat(m[1]); return /^k/i.test(m[2] || '') ? v * 0.621371 : v; };
  const curWeek = plan[TODAY].week;
  let due = 0, done = 0, runLogged = 0, runTarget = 0, volume = 0;
  Object.keys(plan).sort().forEach(d => ['am', 'pm'].forEach(s => {
    const p = plan[d][s]; if (!p) return;
    const L = log[d]?.[s] || {};
    if (p.targetMiles && d <= TODAY) runTarget += p.targetMiles;   // "targeted so far": future runs this week excluded
    if (d > TODAY) return;
    const ok = p.exercises ? p.exercises.every(ex => L[ex.name]?.completed) : !!L[p.session]?.completed;
    due++; if (ok) done++;
    if (p.targetMiles && L[p.session]?.completed) runLogged += miles(L[p.session].distance);
    if (p.exercises) p.exercises.forEach(ex => (L[ex.name]?.setLogs || []).forEach(sl => { const w = parseFloat(sl.weight), r = parseInt(sl.reps, 10); if (w > 0 && r > 0) volume += w * r; }));
  }));
  const lifts = {};
  Object.keys(log).sort().forEach(d => ['am', 'pm'].forEach(s => Object.entries(log[d]?.[s] || {}).forEach(([n, e]) => {
    let best = 0; (e.setLogs || []).forEach(sl => { const w = parseFloat(sl.weight), r = parseInt(sl.reps, 10); const v = (w > 0 && r >= 1 && r <= 12) ? w * (1 + r / 30) : 0; if (v > best) best = v; });
    if (best) (lifts[n] = lifts[n] || []).push(Math.round(best));
  })));
  let prs = 0; Object.values(lifts).forEach(ys => { let top = 0; ys.forEach((y, i) => { if (i > 0 && y > top) prs++; top = Math.max(top, y); }); });
  return { completion: Math.round(done / due * 100), done, due, runLogged: Math.round(runLogged * 10) / 10, runTarget, volume, prs };
}
const toLog = items => { const L = {}; items.forEach(({ date, session, key, entry }) => { ((L[date] = L[date] || {})[session] = L[date][session] || {})[key] = entry; }); return L; };
const fmtNum = n => n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n * 10) / 10}`;

(async () => {
  const env = makeEnv(); env.props.SYNC_KEY = KEY;
  const r0 = env.ctx.doPost({ postData: { contents: JSON.stringify({ action: 'upsert', key: KEY, entries: history }) } });
  assert(r0.ok && r0.written === history.length, 'seeded backend: ' + JSON.stringify(r0));
  const rows = () => env.sheets.Log.getLastRow() - 1;
  console.log(`seeded ${history.length} entries into the real Apps Script code (${rows()} Sheet rows)`);

  let offline = false;
  const wire = async (ctx) => ctx.route('https://script.google.com/**', async route => {
    if (offline) return route.abort('internetdisconnected');
    const req = route.request(), url = new URL(req.url());
    const out = req.method() === 'POST'
      ? env.ctx.doPost({ postData: { contents: req.postData() } })
      : env.ctx.doGet({ parameter: Object.fromEntries(url.searchParams) });
    route.fulfill({ contentType: 'application/json', body: JSON.stringify(out) });
  });

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const phone = await browser.newContext({ ...devices['iPhone 13'], timezoneId: 'America/Los_Angeles' });
  await wire(phone);
  const p = await phone.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.clock.setFixedTime(NOW);

  // 1. Fresh phone: setup link -> pulls the whole history
  await p.goto('file://' + DIR + 'strength-cardio-sites.html#key=' + KEY);
  await p.waitForSelector('text=● Synced', { timeout: 30000 });
  const stored = await p.evaluate(() => JSON.parse(localStorage.getItem('strength-cardio-workout-log-v1')));
  const storedCount = Object.values(stored).reduce((a, d) => a + Object.values(d).reduce((b, s) => b + Object.keys(s).length, 0), 0);
  assert.equal(storedCount, history.length, 'phone pulled every entry');
  console.log('✓ setup link synced a fresh phone:', storedCount, 'entries');

  // 2. Progress tiles vs independent computation
  const exp = expected(toLog(history));
  await p.click('button:has-text("Progress")'); await p.waitForTimeout(300);
  const tile = async label => (await p.locator(`div.bg-gray-800.rounded-xl.p-3:has(div.text-xs:text-is("${label}"))`).first().innerText()).split('\n');
  const [, compV, compSub] = await tile('Sessions completed');
  const [, milesV, milesSub] = await tile('Miles run');
  const [, volV] = await tile('Volume lifted');
  const [, prV] = await tile('Personal records');
  const checks = [
    ['completion %', compV, `${exp.completion}%`], ['completion detail', compSub, `${exp.done} of ${exp.due} due so far`],
    ['miles run', milesV, String(exp.runLogged)], ['miles target', milesSub, `of ${Math.round(exp.runTarget * 100) / 100} mi targeted`],
    ['volume', volV, fmtNum(exp.volume)], ['PRs', prV, String(exp.prs)],
  ];
  checks.forEach(([n, got, want]) => assert.equal(got.trim(), want, `${n}: UI "${got}" vs expected "${want}"`));
  console.log('✓ Progress tiles match independent math:', checks.map(([n, , w]) => `${n}=${w}`).join(', '));
  const headline = await p.locator('text=/all variants\\): \\d+ → \\d+ lb/').first().innerText();
  const [, a1, b1] = /(\d+) → (\d+) lb/.exec(headline);
  assert(+b1 > +a1 && /deloads excluded/.test(headline), 'e1RM headline ignores deload dip: ' + headline);
  const hollow = await p.locator('svg circle[fill="#1f2937"]').count();
  assert(hollow > 0, 'deload points drawn hollow');
  console.log(`✓ lift headline "${headline.trim()}", ${hollow} hollow deload markers`);
  await p.screenshot({ path: path.join(OUT, 'sim-progress.png'), fullPage: true });

  // 3. Today's lift via UI with check-offs (3 of N sets) -> real backend row
  await p.click('button:has-text("Day")');
  const todayAM = plan[TODAY].am; assert(todayAM?.exercises, 'today has an AM strength session');
  const lift = todayAM.exercises[0];
  const card = p.locator(`div.cursor-pointer:has-text("${lift.name}")`).first();
  const cardText = await card.innerText();
  assert(/Last .*→ (Try|Repeat|Deload)/s.test(cardText), 'suggestion on card: ' + cardText);
  assert(/Deload: \d+ \(\d+%\)/.test(cardText), 'deload suggestion has a number: ' + cardText);
  await card.click();
  const w0 = await p.inputValue('input[placeholder=Weight] >> nth=0');
  assert(+w0 > 0, 'deload weight pre-filled, got "' + w0 + '"');
  await p.fill('textarea', '=HYPERLINK("x") felt easy');      // formula-looking note
  await p.click('button[aria-pressed]:text-is("6")');
  const doneBtns = p.locator('button[title="Mark set done and start rest"]');
  const nSets = await doneBtns.count();
  for (let i = 0; i < Math.min(3, nSets); i++) await p.locator('button[title="Mark set done and start rest"]').first().click();
  await p.click('text=Save & Complete'); await p.waitForTimeout(500);
  const row = env.sheets.Log.cells.find(r => r && r[0] === TODAY && r[1] === 'am' && r[2] === lift.name);
  assert(row, 'Sheet row written for today');
  const savedSets = JSON.parse(row[7]).setLogs.length;
  assert.equal(savedSets, Math.min(3, nSets), 'only checked sets saved');
  assert(/^\d/.test(row[4]) && / @RPE 6$/.test(row[4]), 'Sheet summary has weights + RPE: ' + row[4]);
  assert(row[5].startsWith("'="), 'formula-looking note stored as literal text: ' + row[5]);
  assert(env.sheets.Log.textCols.has(5) && env.sheets.Log.textCols.has(6), 'Summary/Notes columns text-formatted');
  console.log(`✓ logged ${lift.name} via UI: ${savedSets}/${nSets} checked sets saved, Sheet summary "${row[4]}"`);

  // 4. Offline save, then reconnect + manual sync
  offline = true;
  const second = todayAM.exercises[1];
  await p.locator(`div.cursor-pointer:has-text("${second.name}")`).first().click();
  await p.click('text=Save & Complete'); await p.waitForTimeout(500);
  assert(await p.isVisible('text=⚠ Offline'), 'shows offline');
  assert(!env.sheets.Log.cells.find(r => r && r[0] === TODAY && r[2] === second.name), 'not on server while offline');
  offline = false;
  await p.click('text=⚠ Offline'); await p.waitForSelector('text=● Synced');
  assert(env.sheets.Log.cells.find(r => r && r[0] === TODAY && r[2] === second.name), 'offline save uploaded after reconnect');
  console.log('✓ offline save stayed local, uploaded on reconnect');

  // 5. Laptop (second device) sees the phone's changes; then removes one; phone picks up the removal
  const laptop = await browser.newContext({ timezoneId: 'America/Los_Angeles' }); await wire(laptop);
  const l = await laptop.newPage(); await l.clock.setFixedTime(new Date(+NOW + 5 * 60e3)); // laptop used 5 min later
  await l.goto('file://' + DIR + 'strength-cardio-sites.html#key=' + KEY); await l.waitForSelector('text=● Synced');
  assert(await l.locator(`div.cursor-pointer:has-text("${lift.name}")`).first().innerText().then(t => t.includes('Logged:')), 'laptop shows phone log');
  await l.locator(`div.cursor-pointer:has-text("${second.name}")`).first().click();
  const dialogs = []; l.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
  await l.click('text=Remove log'); await l.waitForTimeout(600);
  const tombRow = env.sheets.Log.cells.find(r => r && r[0] === TODAY && r[2] === second.name);
  if (!JSON.parse(tombRow[7]).deleted) { await l.screenshot({ path: path.join(OUT, 'sim-fail-laptop.png') }); console.log('dialogs:', dialogs, 'row:', tombRow.slice(0, 7)); }
  const tomb = JSON.parse(tombRow[7]);
  assert(tomb.deleted === true, 'tombstone on server');
  await p.clock.setFixedTime(new Date(+NOW + 10 * 60e3)); await p.click('text=● Synced'); await p.waitForTimeout(600);
  assert(!(await p.locator(`div.cursor-pointer:has-text("${second.name}")`).first().innerText()).includes('Logged:'), 'phone applied removal');
  console.log('✓ removal on laptop reached the phone via the server');

  // 6. Export backup
  await p.click('button[title="Settings"]');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('text=⬇ Export backup (JSON)')]);
  const backup = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  const bCount = Object.values(backup.workoutLog).reduce((a, d) => a + Object.values(d).reduce((b, x) => b + Object.keys(x).length, 0), 0);
  assert(bCount >= history.length && /^workout-backup-2027-02-26\.json$/.test(dl.suggestedFilename()), 'backup has every entry');
  console.log(`✓ export backup: ${dl.suggestedFilename()} with ${bCount} entries`);
  await p.keyboard.press('Escape');

  // 7. Week view + screenshots
  await p.click('button:has-text("Week")'); await p.waitForTimeout(200);
  await p.screenshot({ path: path.join(OUT, 'sim-week.png'), fullPage: true });
  await p.click('button:has-text("Day")'); await p.screenshot({ path: path.join(OUT, 'sim-day.png'), fullPage: true });

  assert.equal(errs.length, 0, 'page errors: ' + errs.join(' | '));
  console.log(`✓ no page errors · Sheet now ${rows()} rows · screenshots in tests/output/sim-*.png`);
  await browser.close();
})().catch(e => { console.error('SIM FAIL:', e.message); process.exit(1); });
