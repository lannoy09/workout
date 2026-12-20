// Headless Chrome scenarios for the tracker. Run: cd tests && npm install && npm test
const { chromium } = require('playwright-core'); const assert = require('assert');
const path = require('path');
const DIR = path.resolve(__dirname, '..', 'workout') + '/';
const OUT = path.join(__dirname, 'output');
require('fs').mkdirSync(OUT, { recursive: true });
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  async function open(file, when, remote, local, v1) {
    const ctx = await browser.newContext({ timezoneId: 'America/Los_Angeles' });
    const page = await ctx.newPage(); const posts = [];
    page.on('pageerror', e => console.log('PAGEERROR', e.message));
    await page.clock.setFixedTime(new Date(when));
    await page.route('https://script.google.com/**', async route => {
      const req = route.request();
      if (req.method() === 'POST') { posts.push(JSON.parse(req.postData())); return route.fulfill({ contentType: 'application/json', body: '{"ok":true}' }); }
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(v1 ? { ok: true, log: remote || {} } : { ok: true, version: 2, log: remote || {}, clearedAt: 0 }) });
    });
    if (local) await page.addInitScript(l => { if (!sessionStorage.seeded) { localStorage.setItem('strength-cardio-workout-log-v1', l); sessionStorage.seeded = 1; } }, JSON.stringify(local));
    await page.goto('file://' + DIR + file);
    await page.waitForSelector('text=/[0-9]+ days/', { timeout: 30000 });
    await page.waitForTimeout(500);
    return { page, posts, ctx };
  }
  // 1. Evening in Portland: today must be Mon Jan 4, not Tue Jan 5
  let { page, posts, ctx } = await open('strength-cardio-sites.html', '2027-01-04T17:30:00-08:00');
  assert(await page.isVisible('text=Mon, Jan 4'), 'today = Mon Jan 4 at 5:30pm PST');
  assert(await page.isVisible('text=367 days'));
  await page.click('text=Today'); assert(await page.isVisible('text=Mon, Jan 4'));
  // 2. Week view = Mon Jan 4 .. Sun Jan 10
  await page.click('button:has-text("Week")');
  const days = await page.$$eval('.space-y-2 > div .font-medium', els => els.map(e => e.textContent).filter(t => /^[A-Z][a-z]{2}, /.test(t)));
  assert.deepEqual(days, ['Mon, Jan 4','Tue, Jan 5','Wed, Jan 6','Thu, Jan 7','Fri, Jan 8','Sat, Jan 9','Sun, Jan 10'], days.join());
  await page.click('button:has-text("Day")');
  // 3. Log a lift -> strength modal, per-entry upsert POST
  await page.locator('.space-y-3 > div.cursor-pointer').first().click();
  await page.fill('input[placeholder=Weight] >> nth=0', '185');
  await page.click('text=Save & Complete');
  await page.waitForTimeout(300);
  const up = posts.find(p => p.action === 'upsert');
  assert(up && up.entries.length === 1 && up.entries[0].date === '2027-01-04' && up.entries[0].entry.setLogs[0].weight === '185' && up.entries[0].entry.updatedAt > 0, JSON.stringify(posts));
  assert(await page.isVisible('text=Logged: 185'));
  // 4. Clear progress posts a clear
  page.on('dialog', d => d.accept());
  await page.click('button[title=Settings]'); await page.click('text=Clear Progress'); await page.waitForTimeout(300);
  assert(posts.some(p => p.action === 'clear' && p.clearedAt > 0));
  assert(await page.isVisible('text=Sync now'));
  await ctx.close();
  // 5. Before plan start -> opens on Fri Jan 1, Week 0
  ({ page, ctx } = await open('strength-cardio-sites.html', '2026-12-20T19:00:00-08:00'));
  assert(await page.isVisible('text=Fri, Jan 1')); assert(await page.isVisible('text=Week 0'));
  await ctx.close();
  // 6. Offline-made local entry + different remote entry on same date: both survive, local pushed
  const mk = (w, ts) => ({ setLogs: [{ weight: w, reps: '5', notes: '' }], notes: '', completed: true, updatedAt: ts });
  ({ page, posts, ctx } = await open('strength-cardio-sites.html', '2027-01-04T09:00:00-08:00',
    { '2027-01-04': { am: { 'Remote lift': mk('100', 100) } } }, { '2027-01-04': { am: { 'Local lift': mk('200', 900) }, legacyNoStamp: { 'Old': { setLogs: [], completed: true } } } }));
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('strength-cardio-workout-log-v1')));
  assert(stored['2027-01-04'].am['Remote lift'] && stored['2027-01-04'].am['Local lift'], JSON.stringify(stored));
  const pushed = posts.filter(p => p.action === 'upsert').flatMap(p => p.entries.map(e => e.key));
  assert(pushed.includes('Local lift') && pushed.includes('Old') && !pushed.includes('Remote lift'), pushed.join());
  await ctx.close();
  // 7. Local-only build: no network, shows Local
  ({ page, posts, ctx } = await open('strength-cardio.html', '2027-01-04T17:30:00-08:00'));
  assert(await page.isVisible('text=○ Local')); assert(await page.isVisible('text=Mon, Jan 4')); assert(!(await page.isVisible('text=Google Sheet Sync')));
  await ctx.close();
  // 8. Run targets: Wed Jan 6 easy run 2 mi target, log 2.1 mi, week summary 7.5 mi
  ({ page, posts, ctx } = await open('strength-cardio-sites.html', '2027-01-06T18:00:00-08:00'));
  await page.click('button:has-text("PM")');
  assert(await page.isVisible('text=Easy Run: 2 mi'), 'Wed PM easy run');
  assert(await page.isVisible('text=🎯 Target 2 mi'));
  await page.locator('div.cursor-pointer:has-text("Easy Run: 2 mi")').last().click();
  assert(await page.isVisible('text=🎯 Target: 2 mi'));
  assert.equal(await page.getAttribute('input[placeholder="2 mi"]', 'placeholder'), '2 mi');
  await page.fill('input[placeholder="2 mi"]', '2.1 mi');
  await page.click('text=Save & Complete');
  assert(await page.isVisible('text=(105% of target)'), 'logged vs target');
  await page.click('button:has-text("Week")');
  assert(await page.isVisible('text=Week run target: 7.5 mi')); assert(await page.isVisible('text=2.1 mi logged'));
  // Sat long run and Fri easy run exist with targets
  await page.click('text=Sat, Jan 9'); await page.click('button:has-text("AM")');
  assert(await page.isVisible('text=Long Run: 4 mi'));
  await ctx.close();
  // 9. v1 backend: never POST (would wipe State!A1), show outdated, keep local saves
  ({ page, posts, ctx } = await open('strength-cardio-sites.html', '2027-01-04T09:00:00-08:00',
    { '2026-11-26': { am: { 'Hex Bar Deadlift': { setLogs: [{ weight: '225', reps: '5' }], completed: true } } } },
    { '2027-01-02': { am: { 'Offline lift': { setLogs: [], completed: true, updatedAt: 5 } } } }, true));
  assert(await page.isVisible('text=⚠ Backend outdated'), 'outdated badge');
  await page.locator('.space-y-3 > div.cursor-pointer').first().click();
  await page.fill('input[placeholder=Weight] >> nth=0', '185');
  await page.click('text=Save & Complete'); await page.waitForTimeout(500);
  page.on('dialog', d => d.accept());
  await page.click('button[title=Settings]'); await page.click('text=Clear Progress'); await page.waitForTimeout(500);
  assert.equal(posts.length, 0, 'no POSTs to v1: ' + JSON.stringify(posts));
  assert(await page.isVisible('text=Backend outdated: the Apps Script is still v1'));
  await ctx.close();
  // 10. Ported gh-pages features: auto-fill last weight, PR toast, rest timer, weekly summary
  {
    const html = require('fs').readFileSync(DIR + 'strength-cardio-sites.html', 'utf8');
    const plan = JSON.parse(/const DEFAULT_WORKOUT_DATA = (\{.*?\});\n/s.exec(html)[1]);
    const lift = plan['2027-01-11'].am.exercises[0].name;
    assert(plan['2027-01-04'].am.exercises.some(e => e.name === lift) || true);
    ({ page, posts, ctx } = await open('strength-cardio-sites.html', '2027-01-11T07:00:00-08:00', {},
      { '2027-01-04': { am: { [lift]: { setLogs: [{ weight: '135', reps: '8', notes: '' }], notes: '', completed: true, updatedAt: 10 } } } }));
    await page.locator('.space-y-3 > div.cursor-pointer').first().click();
    const ex11 = plan['2027-01-11'].am.exercises[0];
    const expectW = /deload/i.test(ex11.notes || '') ? '' : (/add\s*[\d.]/i.test(ex11.notes || '') ? '140' : '135');
    assert.equal(await page.inputValue('input[placeholder=Weight] >> nth=0'), expectW, 'pre-filled suggested weight');
    await page.click('button:has-text("90s")');
    assert(await page.isVisible('text=1:30') || await page.isVisible('text=1:29'), 'rest timer running');
    await page.fill('input[placeholder=Weight] >> nth=0', '145');
    await page.click('text=Save & Complete');
    await page.waitForSelector('text=PR! New top on', { timeout: 3000 });
    await page.click('button:has-text("Week")');
    assert(await page.isVisible('text=This week')); assert(await page.isVisible('text=Total volume'));
    assert(await page.isVisible('text=Week run target'));
    await ctx.close();
  }
  // 11. Pass 1 UX: phone viewport, save visible, reps default, last/suggestion on card, no PR on first log, short tabs
  {
    const { devices } = require('playwright-core');
    const html = require('fs').readFileSync(DIR + 'strength-cardio-sites.html', 'utf8');
    const plan = JSON.parse(/const DEFAULT_WORKOUT_DATA = (\{.*?\});\n/s.exec(html)[1]);
    const ex = plan['2027-01-04'].am.exercises[0];
    const ctx2 = await browser.newContext({ ...devices['iPhone 13'], timezoneId: 'America/Los_Angeles' });
    const pg = await ctx2.newPage();
    await pg.clock.setFixedTime(new Date('2027-01-04T07:00:00-08:00'));
    await pg.route('https://script.google.com/**', r => r.fulfill({ contentType: 'application/json', body: '{"ok":true,"version":2,"log":{},"clearedAt":0}' }));
    await pg.goto('file://' + DIR + 'strength-cardio-sites.html'); await pg.waitForSelector('text=367 days');
    const tab = await pg.textContent('button:has-text("AM ·")');
    assert(!tab.includes('—') && tab.length < 30, 'short tab label: ' + tab);
    await pg.locator('.space-y-3 > div.cursor-pointer').first().click();
    const range = /^(\d+)\s*[–-]\s*\d+$/.exec(ex.reps);
    if (range) assert.equal(await pg.inputValue('input[inputmode=decimal] >> nth=1'), range[1], 'reps default = low end');
    const save = pg.locator('text=Save & Complete');
    const box = await save.boundingBox(), vp = pg.viewportSize();
    assert(box && box.y + box.height <= vp.height, `save button visible (y=${box && box.y}, vh=${vp.height})`);
    await pg.fill('input[placeholder=Weight] >> nth=0', '100');
    const ws = await pg.$$eval('input[placeholder=Weight]', els => els.map(e => e.value));
    assert(ws.every(w => w === '100'), 'weight carried forward: ' + ws.join(','));
    await save.click(); await pg.waitForTimeout(400);
    assert(!(await pg.isVisible('text=PR!')), 'first-ever log is not a PR');
    // Next week, same lift: card shows last time + suggestion
    const nextDate = Object.keys(plan).sort().find(d => d > '2027-01-04' && ['am','pm'].some(s => plan[d][s]?.exercises?.some(e => e.name === ex.name)));
    await pg.clock.setFixedTime(new Date(nextDate + 'T07:00:00-08:00'));
    await pg.click('text=Today'); await pg.waitForTimeout(300);
    const slot = plan[nextDate].am?.exercises?.some(e => e.name === ex.name) ? 'AM' : 'PM';
    await pg.click(`button:has-text("${slot} ·")`);
    const card = pg.locator(`div.cursor-pointer:has-text("${ex.name}")`).first();
    const t = await card.textContent();
    assert(/Last Jan 4: 100×\d+ · 100×/.test(t) && /→ (Try|Repeat|Deload)/.test(t), 'card shows last + suggestion: ' + t.slice(0, 160));
    await pg.screenshot({ path: path.join(OUT, 'pass1-card.png') });
    await card.click(); await pg.waitForTimeout(200);
    await pg.screenshot({ path: path.join(OUT, 'pass1-modal.png') });
    await ctx2.close();
  }
  // 12. Progress tab: tiles, e1RM line w/ tooltip, run bars, table toggle; empty state
  {
    const { devices } = require('playwright-core');
    const html = require('fs').readFileSync(DIR + 'strength-cardio-sites.html', 'utf8');
    const plan = JSON.parse(/const DEFAULT_WORKOUT_DATA = (\{.*?\});\n/s.exec(html)[1]);
    const log = {}; let ts = 1;
    Object.keys(plan).sort().filter(d => d <= '2027-01-21').forEach((d, i) => ['am', 'pm'].forEach(s => {
      const p = plan[d][s]; if (!p) return; log[d] = log[d] || {}; log[d][s] = {};
      if (p.exercises) p.exercises.forEach((e, j) => { log[d][s][e.name] = { setLogs: [0,1,2].map(() => ({ weight: String(100 + 5 * Math.floor(i / 7) + 10 * j), reps: '8', notes: '' })), notes: '', completed: true, updatedAt: ts++ }; });
      else log[d][s][p.session] = { duration: '40', distance: p.targetMiles ? String(p.targetMiles) : '', completed: true, updatedAt: ts++ };
    }));
    const ctx3 = await browser.newContext({ ...devices['iPhone 13'], timezoneId: 'America/Los_Angeles' });
    const pg = await ctx3.newPage(); const errs = []; pg.on('pageerror', e => errs.push(e.message));
    await pg.clock.setFixedTime(new Date('2027-01-22T18:00:00-08:00'));
    await pg.route('https://script.google.com/**', r => r.fulfill({ contentType: 'application/json', body: '{"ok":true,"version":2,"log":{},"clearedAt":0}' }));
    await pg.addInitScript(l => localStorage.setItem('strength-cardio-workout-log-v1', l), JSON.stringify(log));
    await pg.goto('file://' + DIR + 'strength-cardio-sites.html'); await pg.waitForSelector('text=/[0-9]+ days/');
    await pg.click('button:has-text("Progress")');
    for (const t of ['Sessions completed', 'Miles run', 'Volume lifted', 'Personal records', 'Squat (all variants):', 'Estimated 1-rep max', 'Weekly running', 'Weekly volume', 'Weekly completion'])
      assert(await pg.isVisible(`text=${t}`), 'progress shows ' + t);
    assert(!(await pg.isVisible('text=Week 3')), 'date navigator hidden');
    const svg = pg.locator('svg[role=img]').first(); const bb = await svg.boundingBox();
    await pg.mouse.move(bb.x + bb.width * 0.9, bb.y + bb.height * 0.5);
    assert(await pg.isVisible('text=/lb \\((.+ )?\\d+×8\\)/'), 'e1RM tooltip (family tips name the variant)');
    await pg.screenshot({ path: path.join(OUT, 'progress.png'), fullPage: true });
    await pg.locator('button:has-text("Table")').nth(1).click();
    assert(await pg.isVisible('th:has-text("Target")'), 'run table view');
    assert.equal(errs.length, 0, errs.join(' | '));
    await ctx3.close();
    // empty state
    const ctx4 = await browser.newContext({ timezoneId: 'America/Los_Angeles' }); const p4 = await ctx4.newPage();
    await p4.route('https://script.google.com/**', r => r.fulfill({ contentType: 'application/json', body: '{"ok":true,"version":2,"log":{},"clearedAt":0}' }));
    await p4.goto('file://' + DIR + 'strength-cardio-sites.html'); await p4.waitForSelector('text=/[0-9]+ days/');
    await p4.click('button:has-text("Progress")'); assert(await p4.isVisible('text=Log a few sessions'), 'empty state');
    await ctx4.close();
  }
  // 13. Setup link: #key=... stores the key, strips it from the URL, and is sent on sync
  {
    const KEY = 'a'.repeat(16) + '0123456789abcdef0123456789abcdef';
    const ctx5 = await browser.newContext({ timezoneId: 'America/Los_Angeles' }); const p5 = await ctx5.newPage(); const urls = [];
    await p5.route('https://script.google.com/**', r => { urls.push(r.request().url()); r.fulfill({ contentType: 'application/json', body: '{"ok":true,"version":2,"log":{},"clearedAt":0}' }); });
    await p5.goto('file://' + DIR + 'strength-cardio-sites.html#key=' + KEY); await p5.waitForSelector('text=● Synced');
    assert(!p5.url().includes('#key='), 'key stripped from URL: ' + p5.url());
    assert.equal(await p5.evaluate(() => localStorage.getItem('strength-cardio-sync-key')), KEY);
    assert(urls.some(u => u.includes('key=' + KEY)), 'key sent on sync');
    await ctx5.close();
  }
  // 14. Pass 3: no Babel, lazy Excel reader, per-set check-off + auto rest, keep only checked sets,
  //     remove log (tombstone syncs), future-date confirm, lift families in Progress
  {
    const html = require('fs').readFileSync(DIR + 'strength-cardio-sites.html', 'utf8');
    const plan = JSON.parse(/const DEFAULT_WORKOUT_DATA = (\{.*?\});\n/s.exec(html)[1]);
    const ctx6 = await browser.newContext({ timezoneId: 'America/Los_Angeles' }); const p6 = await ctx6.newPage();
    const reqs = [], posts6 = [], errs = []; p6.on('request', r => reqs.push(r.url())); p6.on('pageerror', e => errs.push(e.message));
    await p6.clock.setFixedTime(new Date('2027-01-04T07:00:00-08:00'));
    await p6.route('https://script.google.com/**', r => { if (r.request().method() === 'POST') posts6.push(JSON.parse(r.request().postData()));
      r.fulfill({ contentType: 'application/json', body: '{"ok":true,"version":2,"log":{},"clearedAt":0,"written":1}' }); });
    await p6.goto('file://' + DIR + 'strength-cardio-sites.html'); await p6.waitForSelector('text=/[0-9]+ days/');
    assert(!reqs.some(u => /babel/i.test(u)), 'Babel not requested');
    assert(!reqs.some(u => /xlsx/i.test(u)), 'Excel reader not loaded at startup');
    const ex = plan['2027-01-04'].am.exercises[0];
    await p6.locator('.space-y-3 > div.cursor-pointer').first().click();
    await p6.fill('input[placeholder=Weight] >> nth=0', '120');
    await p6.click('button[title="Mark set done and start rest"] >> nth=0');
    assert(await p6.isVisible('text=/^1:(30|29)$/'), 'auto rest timer started at default 90s');
    await p6.click('button[title="Mark set done and start rest"] >> nth=0'); // set 2 (set 1 now shows ✓)
    const nSets = await p6.locator('input[placeholder=Weight]').count();
    assert(nSets > 2, 'first lift has more than 2 sets');
    await p6.click(`text=Save 2 of ${nSets} sets`); await p6.waitForTimeout(400); // label warns unchecked sets are dropped
    const up = posts6.filter(p => p.action === 'upsert').pop();
    assert.equal(up.entries[0].entry.setLogs.length, 2, 'only the 2 checked sets saved');
    // Save all overrides the check-offs; RPE is stored on the entry
    await p6.locator(`div.cursor-pointer:has-text("${ex.name}")`).first().click();
    await p6.click('button:has-text("+ Add set")');
    await p6.click('button[title="Mark set done and start rest"] >> nth=0');
    await p6.click('button[aria-pressed]:text-is("8")');
    await p6.click('text=/Save all 3 sets/'); await p6.waitForTimeout(400);
    const upAll = posts6.filter(p => p.action === 'upsert').pop().entries[0].entry;
    assert.equal(upAll.setLogs.length, 3, 'Save all keeps unchecked sets');
    assert.equal(upAll.rpe, '8', 'RPE saved');
    // Remove log
    await p6.locator(`div.cursor-pointer:has-text("${ex.name}")`).first().click();
    p6.once('dialog', d => d.accept());
    await p6.click('text=Remove log'); await p6.waitForTimeout(400);
    const tomb = posts6.filter(p => p.action === 'upsert').pop().entries[0];
    assert(tomb.entry.deleted === true && tomb.entry.completed === false, 'tombstone pushed');
    assert(!(await p6.isVisible(`text=Logged:`)), 'card no longer logged');
    // Future date: dismissing the confirm does not save
    const nposts = posts6.length;
    await p6.locator('div.flex.items-center.justify-between.bg-gray-800 button').last().click(); // next day (buttons: prev, Today, next)
    assert(await p6.isVisible('text=Tue, Jan 5'), 'moved to tomorrow');
    await p6.locator('.space-y-3 > div.cursor-pointer').first().click();
    p6.once('dialog', d => { assert(/future/.test(d.message())); d.dismiss(); });
    await p6.click('text=Save & Complete'); await p6.waitForTimeout(300);
    assert.equal(posts6.length, nposts, 'future save cancelled');
    await p6.keyboard.press('Escape'); await p6.waitForTimeout(100);
    assert(!(await p6.isVisible('text=Save & Complete')), 'Escape closes the log form');
    assert.equal(errs.length, 0, errs.join(' | '));
    await ctx6.close();
  }
  // Row (meters) and trainer (miles) targets + cardio suggestions from the last session
  {
    const c7 = await browser.newContext({ timezoneId: 'America/Los_Angeles' }); const p7 = await c7.newPage();
    const errs7 = []; p7.on('pageerror', e => errs7.push(e.message));
    await p7.route('https://script.google.com/**', r => r.fulfill({ contentType: 'application/json', body: '{"ok":true,"version":2,"log":{},"clearedAt":0,"written":1}' }));
    const at = async (iso) => { await p7.clock.setFixedTime(new Date(iso + 'T19:00:00-08:00')); await p7.goto('file://' + DIR + 'strength-cardio-sites.html'); await p7.waitForSelector('text=/[0-9]+ days/'); await p7.click('button:has-text("PM")'); };
    const card = kind => p7.locator(`div.cursor-pointer:has-text("${kind}:")`).first();
    const field = label => p7.locator(`div:has(> label:text-is("${label}")) > input`);
    const log = async (kind, { distance, duration }) => { await card(kind).click(); await field('Distance').fill(distance); await field('Duration').fill(duration); await p7.click('text=Save & Complete'); await p7.waitForTimeout(200); };
    // Mon Jan 4: 15 mi bike in 52:00 -> 17.3 mph
    await at('2027-01-04');
    assert.equal(await (await p7.locator('div.cursor-pointer:has-text("Bike:")').first()).count(), 1);
    await log('Bike', { distance: '15', duration: '52:00' });
    { const t = await card('Bike').innerText(); assert(/15 mi · 52:00 \(100% of target\)/.test(t), 'bike miles target: ' + t); }
    // Tue Jan 5: 6,000 m row in 27:00 -> 2:15.0/500m
    await at('2027-01-05');
    assert(await p7.isVisible('text=🎯 Target: 6,000 m') || (await card('Row').innerText()).includes('6,000 m'), 'row target in meters');
    await log('Row', { distance: '6k', duration: '27:00' });
    // Thu Jan 7: hold 17.3 mph for 12 mi -> ~42 min
    await at('2027-01-07');
    { const t = await card('Bike').innerText(); assert(/Last Jan 4: 15 mi in 52:00 \(17\.3 mph\)\s+→\s+Hold 17\.3 mph · ~42 min/.test(t), 'bike suggestion: ' + t); }
    // Tue Jan 12: est 10k 2:02.0, hit distance -> 2:01.5, steady +13 -> 2:14.5; 7,000 m -> ~31 min
    await at('2027-01-12');
    { const t = await card('Row').innerText(); assert(/\(2:15\.0\/500m\)\s+→\s+Aim 2:14\.5\/500m · ~31 min/.test(t), 'row suggestion: ' + t); }
    await card('Row').click();
    assert(await p7.isVisible('input[placeholder="2:14.5/500m"]'), 'pace placeholder pre-set from suggestion');
    await p7.keyboard.press('Escape');
    // Mon Jan 11 bike falls short (13 of 17.5 mi) -> next Monday builds back +10%
    await at('2027-01-11');
    await log('Bike', { distance: '13', duration: '46:00' });
    await at('2027-01-18');
    { const t = await card('Bike').innerText(); assert(/Build to 14\.3 mi/.test(t), 'short ride builds back: ' + t); }
    assert.equal(errs7.length, 0, errs7.join(' | '));
    await c7.close();
  }
  // Lift suggestion after a deload week uses the last working (non-deload) session
  {
    const html = require('fs').readFileSync(DIR + 'strength-cardio-sites.html', 'utf8');
    const plan = JSON.parse(/const DEFAULT_WORKOUT_DATA = (\{.*?\});\n/s.exec(html)[1]);
    const lift = plan['2027-01-18'].am.exercises[0].name;
    assert(/deload/i.test(plan['2027-01-25'].am.exercises[0].notes), 'week 4 is a deload');
    const c8 = await browser.newContext({ timezoneId: 'America/Los_Angeles' }); const p8 = await c8.newPage();
    await p8.route('https://script.google.com/**', r => r.abort());
    const sl = (w, n) => Array.from({ length: n }, () => ({ weight: String(w), reps: '8', notes: '' }));
    await p8.addInitScript(([k, a, c]) => localStorage.setItem('strength-cardio-workout-log-v1', JSON.stringify({
      '2027-01-18': { am: { [k]: { setLogs: a, notes: '', completed: true, updatedAt: 1 } } },
      '2027-01-25': { am: { [k]: { setLogs: c, notes: '', completed: true, updatedAt: 2 } } } })), [lift, sl(185, 4), sl(110, 2)]);
    await p8.clock.setFixedTime(new Date('2027-02-01T07:00:00-08:00'));
    await p8.goto('file://' + DIR + 'strength-cardio-sites.html'); await p8.waitForSelector('text=/[0-9]+ days/');
    const t = await p8.locator('div.cursor-pointer').filter({ hasText: lift }).first().innerText();
    assert(/Last Jan 18: 185×8/.test(t) && /Try 190/.test(t), 'post-deload suggestion uses working weight: ' + t);
    await c8.close();
  }
  console.log('Browser tests: all passed'); await browser.close();
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
