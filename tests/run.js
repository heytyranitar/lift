// Browser tests for Lift. Run with `npm test`.
// First time on a new machine: `npm install && npx playwright install chromium`.
// Each test drives the real index.html in headless Chromium; GitHub is mocked, fonts are blocked.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');

const ROOT = path.join(__dirname, '..');
const APP_FILES = ['index.html', 'sw.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'];
const FILE_URL = 'file://' + path.join(ROOT, 'index.html');

/* ---- tiny harness ---- */
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
function eq(got, want, msg) {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) throw new Error(`${msg || 'not equal'}\n      got:  ${a}\n      want: ${b}`);
}
function ok(v, msg) { if (!v) throw new Error(msg || 'expected a truthy value'); }

/* ---- static server that caches like GitHub Pages (max-age=600); the served folder can be swapped ---- */
function serve() {
  let dir = ROOT;
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
  const srv = http.createServer((req, res) => {
    const f = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
    fs.readFile(f, (err, buf) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'max-age=600' });
      res.end(buf);
    });
  });
  return new Promise(r => srv.listen(0, () => r({ url: `http://localhost:${srv.address().port}/`, setDir: d => { dir = d; }, close: () => srv.close() })));
}
// copy of the app into a temp folder, with text replacements applied per file
function siteCopy(edits = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lift-site-'));
  for (const f of APP_FILES) {
    let buf = fs.readFileSync(path.join(ROOT, f));
    if (edits[f]) { let t = buf.toString(); for (const [a, b] of edits[f]) { ok(t.includes(a), `${f} has no "${a}"`); t = t.replace(a, b); } buf = Buffer.from(t); }
    fs.writeFileSync(path.join(d, f), buf);
  }
  return d;
}

/* ---- page helpers ---- */
let browser;
async function open(url = FILE_URL, ctxOpts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, ...ctxOpts });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  const p = await ctx.newPage(), errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(url);
  return { p, ctx, errs };
}
const state = p => p.evaluate(() => JSON.parse(localStorage.getItem('lift.v1')));
// start from the app's own defaults, change them, reload
async function withState(p, fn) {
  await p.click('[data-tab=data]'); // any click saves the defaults
  const s = await state(p); fn(s);
  await p.evaluate(s => localStorage.setItem('lift.v1', JSON.stringify(s)), s);
  await p.reload();
}
const session = (daysAgo, entries, extra = {}) => ({ id: 's' + daysAgo, date: Date.now() - daysAgo * 864e5, tid: 'A', name: 'Workout A', entries, ...extra });
const entry = (exId, name, weight, sets, reps = 5) => ({ exId, name, weight, nSets: sets.length, reps, stage: 0, sets });
const texts = (p, sel) => p.$$eval(sel, els => els.map(e => e.textContent.trim()));

/* ---- tests ---- */
test('single rep: independent starts, miss, reload, backup and full progression', async () => {
  const { p, errs } = await open();
  await withState(p, s => {
    s.sessions = [session(1, [entry('curl', 'Curl', 35, [10,10,10], 10), entry('hammer', 'Hammer', 35, [12,8,7], 12)])];
  });
  const before = await state(p);
  const ids = before.templates.find(t=>t.id==='C').ex;
  await p.click('[data-tab=plan]');
  for (const [i,id] of ids.entries()) {
    await p.click('[data-a=exopen][data-id="'+id+'"]');
    ok(await p.$('[data-k=rule] option[value=single]'), 'single-rep mode available');
    await p.selectOption('[data-k=rule]', 'single');
    if (i) await p.selectOption('[data-k=runStage]', '1');
  }
  await p.click('[data-tab=today]');
  await p.click('[data-a=start][data-t=C]');
  eq(await texts(p,'[data-a=set]'), ['8','8','8','9','8','8']);
  await p.reload();
  for (const b of await p.locator('[data-a=set]').all()) await b.click();
  await p.click('[data-a=set][data-e="1"][data-s="2"]');
  await p.click('[data-a=finish]');
  const saved = await state(p);
  eq(saved.sessions.slice(0,-1), before.sessions);
  eq(saved.sessions.at(-1).entries.map(e=>e.sets), [[8,8,8],[9,8,7]]);
  await pickBackup(p, saved);
  await p.click('[data-a=frestore]');
  await p.click('[data-tab=today]');
  await p.click('[data-a=start][data-t=C]');
  eq(await texts(p,'[data-a=set]'), ['9','8','8','9','8','8']);
  const results = await p.evaluate(()=>{
    const rows=[];
    for(let i=0;i<13;i++){
      const e=JSON.parse(localStorage.getItem('lift.v1')).active.entries[0];
      rows.push([e.weight,e.targets.join('/')]);
      for(let j=0;j<3;j++) document.querySelector('[data-a=set][data-e="0"][data-s="'+j+'"]').click();
      document.querySelector('[data-a=finish]').click();
      document.querySelector('[data-a=start][data-t=C]').click();
    }
    return rows;
  });
  eq(results, [...['9/8/8','9/9/8','9/9/9','10/9/9','10/10/9','10/10/10','11/10/10',
    '11/11/10','11/11/11','12/11/11','12/12/11','12/12/12'].map(t=>[35,t]),[40,'8/8/8']]);
  return errs;
});

// pick a file with "Restore from file": returns the error message, or the confirm panel's text
async function pickBackup(p, content, name = 'lift-backup.json') {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lift-bk-')), name);
  fs.writeFileSync(f, typeof content === 'string' ? content : JSON.stringify(content));
  await p.click('[data-tab=data]');
  await p.setInputFiles('#restorefile', f);
  await p.waitForSelector('.impmsg, [data-a=frestore]');
  return (await p.$('.impmsg')) ? p.textContent('.impmsg') : p.$eval('[data-a=frestore]', b => b.closest('.toast').textContent);
}

test('backup file: save, then restore that file after confirming; Cancel changes nothing', async () => {
  const { p, errs } = await open();
  await p.click('[data-a=start][data-t=C]'); await p.click('[data-a=set][data-e="0"][data-s="0"]'); await p.click('[data-a=finish]');
  await p.click('[data-tab=data]');
  ok(!(await p.$('textarea')), 'no backup text boxes any more');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-a=share]')]);
  ok(/^lift-backup-\d{4}-\d\d-\d\d\.json$/.test(dl.suggestedFilename()), 'dated file name: ' + dl.suggestedFilename());
  const saved = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  eq(saved, await state(p), 'the file holds everything');

  await withState(p, s => { s.sessions = []; s.settings.rest = 99; }); // the phone has moved on since
  const panel = await pickBackup(p, fs.readFileSync(await dl.path(), 'utf8'), dl.suggestedFilename());
  ok(panel.includes(dl.suggestedFilename()) && panel.includes('1 workout, the latest on'), 'confirm shows what is in the file: ' + panel);
  await p.click('[data-a=fcancel]');
  eq((await state(p)).sessions.length, 0, 'Cancel: nothing restored');
  await pickBackup(p, saved);
  await p.click('[data-a=frestore]');
  eq(await p.textContent('.toast'), 'Backup restored from lift-backup.json.');
  eq(await state(p), saved, 'restored exactly');
  await pickBackup(p, 'not json');
  eq(await p.textContent('.impmsg'), 'That file is not a valid backup: it isn’t a backup file. Nothing was changed.');
  return errs;
});

test('save backup file: shares when the phone allows it, otherwise saves to Downloads, and always says so', async () => {
  // stand in for Android's share sheet: refuse the file, the person closes the sheet, or it works
  const phone = async how => {
    const o = await open();
    await o.ctx.addInitScript(how => {
      navigator.canShare = () => true;
      navigator.share = () => how === 'ok' ? Promise.resolve() : Promise.reject(new DOMException('no', how === 'closed' ? 'AbortError' : 'NotAllowedError'));
    }, how);
    await o.p.reload(); await o.p.click('[data-tab=data]');
    return o;
  };
  let { p, errs } = await phone('refused');
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 3000 }), p.click('[data-a=share]')]);
  ok(/^lift-backup-.*\.json$/.test(dl.suggestedFilename()), 'falls back to a download when sharing is refused');
  eq(await p.textContent('.bkmsg'), 'Saved ' + dl.suggestedFilename() + ' to your Downloads.');
  const all = [...errs];
  ({ p, errs } = await phone('closed'));
  let downloaded = false; p.on('download', () => { downloaded = true; });
  await p.click('[data-a=share]'); await p.waitForTimeout(300);
  ok(!downloaded && !(await p.$('.bkmsg')), 'closing the share sheet does nothing');
  all.push(...errs);
  ({ p, errs } = await phone('ok'));
  await p.click('[data-a=share]'); await p.waitForSelector('.bkmsg');
  eq(await p.textContent('.bkmsg'), 'Backup shared.');
  return [...all, ...errs];
});

test('restore rejects a malformed backup file with the reason, and restores a workout in progress', async () => {
  const { p, errs } = await open();
  // a real backup: one finished workout, one in progress with the rest timer running
  await p.click('[data-a=start][data-t=C]'); await p.click('[data-a=set][data-e="0"][data-s="0"]'); await p.click('[data-a=finish]');
  await p.click('[data-a=start][data-t=A]'); await p.click('[data-a=set][data-e="0"][data-s="0"]');
  await p.fill('#note', 'felt good');
  const good = await state(p);
  ok(good.sessions.length === 1 && good.active && good.active.rest, 'backup has a workout and one in progress');

  const broken = [
    [s => { delete s.sessions[0].entries; }, 'workout 1 (Workout C) has no exercises'],
    [s => { s.sessions[0].entries[0].sets = ['12']; }, 'workout 1 (Workout C): EZ-bar curl has invalid set results'],
    [s => { s.ex[1].sets = '5'; }, 'exercise 2 (Bench press) needs a whole number of sets'],
    [s => { s.templates[0].ex = 'squat'; }, 'workout template 1 (Workout A) is invalid'],
    [s => { s.active.entries[0].weight = null; }, 'the workout in progress: Squat has an invalid weight'],
    [s => { s.settings.plates = '45,25'; }, 'its plate list is invalid'],
    [s => { s.settings.plateCount = { 45: 'four' }; }, 'its plate counts are invalid'],
    [s => { s.ex = null; }, 'it has no exercises, templates or workouts'],
  ];
  for (const [breakIt, reason] of broken) {
    const bad = JSON.parse(JSON.stringify(good)); bad.sessions[0].note = 'from the bad backup'; breakIt(bad);
    eq(await pickBackup(p, bad), 'That file is not a valid backup: ' + reason + '. Nothing was changed.');
    eq(await state(p), good, 'nothing changed after: ' + reason);
  }
  await p.click('[data-tab=hist]');
  ok((await texts(p, '.name')).includes('Workout C'), 'History still renders');

  good.sessions[0].note = 'restored';
  await pickBackup(p, good); await p.click('[data-a=frestore]');
  eq(await state(p), good, 'restored as is');
  ok(await p.isVisible('#note'), 'back on the workout in progress');
  await p.click('[data-tab=hist]');
  ok((await p.textContent('.snote')) === 'restored', 'restored workout shows in History');
  return errs;
});

test('warm-ups: one empty-bar set, none for deadlifts, off without a bar', async () => {
  const { p, errs } = await open();
  await withState(p, s => { for (const [id, w] of [['squat', 185], ['ohp', 95], ['dl', 225]]) s.ex.find(e => e.id === id).override = w; });
  await p.click('[data-a=start][data-t=B]');
  const chips = i => p.$$eval('.card', (cards, i) => [...cards[i - 1].querySelectorAll('.wset')].map(x => x.firstChild.textContent), i);
  eq(await chips(1), ['45×5', '75×5', '110×3', '150×2'], 'squat 185');
  eq(await chips(2), ['45×5', '55×3', '75×2'], 'press 95');
  eq(await chips(3), ['90×5', '135×3', '180×2'], 'deadlift 225');
  await p.click('[data-a=wset][data-e="0"][data-k="3"]'); // last chip first: the rest waits until every warm-up is done
  for (const k of [0, 1]) await p.click(`[data-a=wset][data-e="0"][data-k="${k}"]`);
  ok(!(await p.isVisible('#rest')), 'no rest timer until the last warm-up is done');
  await p.click('[data-a=wset][data-e="0"][data-k="2"]');
  ok(await p.isVisible('#rest'), 'finishing the warm-ups starts the rest timer');
  await p.click('[data-a=discard]'); await p.click('[data-a=discard]');
  await p.click('[data-a=start][data-t=C]');
  eq(await p.$$eval('.wset', w => w.length), 0, 'curls have no bar weight, so no warm-ups');
  return errs;
});

test('one light warm-up set: 60% for 5, starts the rest when ticked', async () => {
  const { p, errs } = await open();
  await withState(p, s => {
    Object.assign(s.ex.find(e => e.id === 'hammer'), { warm: 'light', override: 35 });
    Object.assign(s.ex.find(e => e.id === 'curl'), { warm: 'light', override: 5 }); // 60% rounds up to the work weight: no warm-up
    Object.assign(s.ex.find(e => e.id === 'ohp'), { warm: 'light', override: 65 }); // 60% is under the bar: the empty bar instead
  });
  await p.click('[data-tab=plan]'); await p.click('[data-a=exopen][data-id=hammer]');
  eq(await p.$eval('[data-k=warm]', s => s.selectedOptions[0].textContent), 'One light set (60% ×5)');
  await p.click('[data-tab=today]'); await p.click('[data-a=start][data-t=C]');
  eq(await texts(p, '.wset'), ['20×5'], 'hammer curl 35: one set, none for the 5 lb curl');
  await p.click('[data-a=wset]');
  ok(await p.isVisible('#rest'), 'ticking the warm-up starts the rest timer');
  await p.click('[data-a=discard]'); await p.click('[data-a=discard]');
  await p.click('[data-a=start][data-t=B]');
  eq(await p.$$eval('.card', c => [...c[1].querySelectorAll('.wset')].map(x => x.firstChild.textContent)), ['45×5'], 'press 65: empty bar');
  return errs;
});

test('rest timer: normal rest, longer after a miss, survives a reload', async () => {
  const { p, errs } = await open();
  await withState(p, s => { s.settings.rest = 180; s.settings.restFail = 300; });
  await p.click('[data-a=start][data-t=A]');
  await p.click('[data-a=set][data-e="0"][data-s="0"]');
  eq(await p.textContent('#rt'), '3:00');
  await p.click('[data-a=set][data-e="0"][data-s="0"]'); // 5 -> 4 reps: now a miss
  eq(await p.textContent('#rt'), '5:00');
  await p.reload(); await p.waitForTimeout(600);
  ok(await p.isVisible('#rest'), 'rest bar should come back after reload');
  ok(/^(4:5\d|5:00)$/.test(await p.textContent('#rt')), 'remaining time kept');
  return errs;
});

test('timer sounds are soft sine bells, quiet, and can be turned off', async () => {
  const stub = () => {
    window.__osc = []; window.__peak = 0;
    window.AudioContext = class {
      constructor() { this.currentTime = 0; this.state = 'running'; this.destination = {}; }
      createOscillator() { const o = { type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {} }; window.__osc.push(o); return o; }
      createGain() { const r = v => { window.__peak = Math.max(window.__peak, v); }; return { connect() {}, gain: { setValueAtTime: r, linearRampToValueAtTime: r, exponentialRampToValueAtTime: r } }; }
      resume() {}
    };
  };
  const run = async sound => {
    const { p, ctx, errs } = await open();
    await ctx.addInitScript(stub); await p.reload();
    await withState(p, s => { s.settings.rest = 2; if (sound) s.settings.sound = sound; });
    await p.click('[data-a=start][data-t=A]'); await p.click('[data-a=set][data-e="0"][data-s="0"]');
    await p.waitForTimeout(2800); // the 10-second warning fires straight away on a 2 s rest, then the end-of-rest chime
    return { errs, osc: await p.evaluate(() => window.__osc.map(o => [o.type, Math.round(o.frequency.value)])), peak: await p.evaluate(() => window.__peak) };
  };
  const on = await run('');
  eq(on.osc, [['sine', 660], ['sine', 659], ['sine', 880]], 'one quiet warning note, then a two-note chime');
  ok(on.peak > 0 && on.peak <= 0.2, 'quiet: peak gain ' + on.peak);
  const off = await run('off');
  eq(off.osc, [], 'Off makes no sound');
  return [...on.errs, ...off.errs];
});

test('progress chart: ranges, weight / est. 1RM, tap to select a workout', async () => {
  const { p, errs } = await open();
  const weights = [[400, 135], [200, 145], [120, 155], [70, 165], [20, 175], [5, 185]];
  await withState(p, s => { s.sessions = weights.map(([d, w]) => session(d, [entry('squat', 'Squat', w, [5, 5, 5])])); });
  await p.click('[data-tab=prog]'); await p.click('[data-a=lift][data-id=squat]'); // the chart is under the lift's row in Progress
  const dots = () => p.$$eval('svg.chart circle.pt', c => c.length);
  const head = () => p.textContent('.chead');
  eq(await p.$$eval('.rng button', b => b.map(x => x.textContent)), ['1M', '3M', '6M', '1Y', 'All']);
  eq(await p.$eval('.rng .on', b => b.textContent), '3M', 'defaults to 3 months');
  const counts = {};
  for (const r of ['1M', '3M', '6M', '1Y', 'All']) { await p.click(`[data-a=crange][data-r="${r}"]`); counts[r] = await dots(); }
  eq(counts, { '1M': 2, '3M': 3, '6M': 4, '1Y': 5, 'All': 6 }, 'workouts per range');
  ok((await head()).startsWith('185 lb'), 'headline starts on the latest workout, got ' + await head());
  ok((await head()).includes('+50 lb since the first workout'), 'All: change since the first workout, got ' + await head());
  await p.click('[data-a=crange][data-r="3M"]');
  ok((await head()).includes('+20 lb over 3M'), 'change over the range, got ' + await head());
  // tap the left end of the chart: the oldest workout in range is selected
  const box = await p.locator('svg.chart').boundingBox(), xs = (await p.getAttribute('svg.chart', 'data-xs')).split(',').map(Number);
  await p.click('svg.chart', { position: { x: xs[0] / 320 * box.width, y: 60 } });
  eq((await head()).startsWith('165 lb'), true, 'selected the first workout, got ' + await head());
  await p.click('[data-a=cmetric][data-m=e1]');
  eq((await head()).startsWith(Math.round(185 * (1 + 5 / 30)) + ' lb'), true, 'est. 1RM of the latest, got ' + await head());
  eq(await p.$eval('.chip.on', b => b.textContent), 'Est. 1RM');
  // a single workout in range gives a message, not a chart
  await withState(p, s => { s.sessions = [session(5, [entry('squat', 'Squat', 185, [5, 5, 5])])]; });
  await p.click('[data-tab=prog]'); await p.click('[data-a=lift][data-id=squat]'); // the chart is under the lift's row in Progress
  ok((await p.textContent('.rng + .muted')).includes('Only one workout in this range'), 'one workout: message instead of a chart');
  ok((await p.textContent('.stats')).startsWith('Heaviest: '), 'best-lifts line still shown');
  return errs;
});

test('volume chart totals actual load and logged reps per workout, including partial sets', async () => {
  const { p, errs } = await open();
  await withState(p, s => {
    s.settings.theme = 'light';
    s.sessions = [
      session(50, [entry('curl', 'Curl', 20, [8, 8, 8], 8)]),
      session(10, [entry('curl', 'Curl', 20, [0, null, null], 8)]),
      session(5, [{ ...entry('curl', 'Curl', 25, [8, 3, null], 8), swap: { w: 20, n: 3, r: 10 } },
        entry('curl', 'Curl', 20, [2, null, null], 8), entry('bench', 'Bench', 100, [5])]),
      session(1, [entry('curl', 'Curl', 30, [null, null, null], 8)])
    ];
  });
  await p.click('[data-tab=prog]'); await p.click('[data-a=lift][data-id=curl]');
  const volume = p.getByRole('button', { name: 'Volume', exact: true });
  eq(await volume.count(), 1);
  await volume.click(); await p.click('[data-a=crange][data-r="1M"]');
  eq(await volume.getAttribute('aria-pressed'), 'true');
  eq(await p.locator('svg.chart circle.pt').count(), 2);
  eq(await p.textContent('.chead b'), '315 lb');
  await p.click('svg.chart', { position: { x: 6, y: 60 } });
  eq(await p.textContent('.chead b'), '0 lb');
  return errs;
});

test('double progression dates completed rep and weight milestones across history changes', async () => {
  const { ctx, p, errs } = await open();
  const day = 864e5, start = Date.UTC(2026, 0, 1);
  const at = (d, w, reps, sets) => session(d, [entry('curl', 'Curl', w, sets, reps)], { date: start + d * day });
  const log = [at(0, 20, 8, [8,8,8]), at(7, 20, 10, [10,10,10]),
    at(14, 20, 12, [12,12,12]), at(21, 25, 8, [8,8,8]), at(28, 25, 10, [12,10,9])];
  const check = async (d, sessions, message) => {
    await ctx.clock.setFixedTime(new Date(start + d * day));
    await withState(p, s => { s.settings.theme = 'gojo'; s.sessions = [...sessions].reverse(); });
    await p.click('[data-tab=prog]');
    eq(await texts(p, '[data-id=curl] .stall'), message ? [message] : []);
  };
  await check(48, log);
  await check(49, log, 'Last gain 4 weeks ago');
  await check(63, log, 'Last gain 6 weeks ago');
  log[3].entries[0].sets[2] = null;
  await check(63, log, 'Last gain 7 weeks ago');
  log.splice(2, 1);
  await check(63, log, 'Last gain 8 weeks ago');
  await check(63, [log[2], log[3]]);
  return errs;
});

test('plate counts: only the plates you own, and an exact combination even when biggest-first misses it', async () => {
  const { p, errs } = await open();
  const plates = async (txt, w) => {
    await p.click('[data-tab=data]'); await p.fill('[data-f=plates]', txt); await p.press('[data-f=plates]', 'Tab');
    await withState(p, s => { s.ex.find(e => e.id === 'squat').override = w; });
    await p.click('[data-a=start][data-t=A]');
    const out = await p.textContent('.plates'); await p.click('[data-a=discard]'); await p.click('[data-a=discard]'); return out;
  };
  eq(await plates('45x4, 25x2, 10x2, 5x2, 2.5x2', 185), 'Per side: 45 + 25');
  eq(await plates('45x4, 25x2, 10x2, 5x2, 2.5x2', 315), 'Per side: 45 + 45 + 25 + 10 + 5 + 2.5 (short 2.5)', 'only two 45s a side');
  eq(await plates('45x2, 35x2, 25x2', 165), 'Per side: 35 + 25', 'biggest-first (45, then stuck) would miss this');
  eq(await plates('45, 25, 10, 5, 2.5', 315), 'Per side: 45 + 45 + 45', 'sizes without counts: plenty of each');
  await p.click('[data-tab=data]');
  eq(await p.inputValue('[data-f=plates]'), '45, 25, 10, 5, 2.5');
  await p.fill('[data-f=plates]', '45x6, 10x2, 2.5'); await p.press('[data-f=plates]', 'Tab');
  eq(await p.inputValue('[data-f=plates]'), '45x6, 10x2, 2.5', 'counts kept as typed');
  return errs;
});

test('swap when a weight can\'t be loaded: options keep the volume close, and progression continues from the planned weight', async () => {
  const { p, errs } = await open();
  await withState(p, s => { s.settings.plates = [45, 25, 10, 5]; s.ex.find(e => e.id === 'bench').override = 190; }); // no 2.5s: 190 needs 72.5 a side
  await p.click('[data-a=start][data-t=A]');
  const bench = () => p.locator('.card').nth(1);
  const chips = () => bench().locator('[data-a=swap]').allTextContents();
  const opts = await chips();
  eq(opts.slice(0, 2), ['185 · 5×5−3% vol', '195 · 5×5+3% vol'], 'nearest loadable below and above');
  ok(opts.length === 3 && /^\d+ · [56]×\d+[+−]\d% vol$/.test(opts[2]), 'a lighter, more-reps option within 5%: ' + opts[2]);
  ok((await bench().textContent()).includes("Can't load 190"));
  ok(!(await p.locator('.card').nth(0).locator('[data-a=swap]').count()), 'squat 185 loads fine: no swap offered');
  await bench().locator('[data-a=swap]').nth(2).click();
  ok((await bench().textContent()).includes('Swapped from 190 · 5×5'), 'swap shown');
  await bench().locator('[data-a=unswap]').click();
  eq(await bench().locator('[data-f=w]').inputValue(), '190', 'Undo puts the plan back');
  await bench().locator('[data-a=swap]').first().click();
  eq(await bench().locator('[data-f=w]').inputValue(), '185');
  for (let j = 0; j < 5; j++) await p.click(`[data-a=set][data-e="1"][data-s="${j}"]`);
  ok(!(await bench().locator('[data-a=unswap]').count()), 'no Undo once sets are logged');
  await p.click('[data-a=finish]');
  ok((await texts(p, '.line')).includes('Bench press195 · 5×5'), 'next target builds on 190 (the plan), not 185');
  await p.click('[data-tab=hist]');
  ok((await texts(p, '.line')).some(x => x.startsWith('Bench press 185 (for 190 5×5)')), 'history notes the swap');
  // a backup with the swap and plate settings restores cleanly
  await pickBackup(p, await state(p)); await p.click('[data-a=frestore]');
  eq(await p.textContent('.toast'), 'Backup restored from lift-backup.json.');
  return errs;
});

test('Progress tab: a row per lift with pace, goal date and stalls; History is just the log', async () => {
  const { p, errs } = await open();
  await withState(p, s => {
    s.sessions = [];
    for (let k = 7; k >= 0; k--) s.sessions.push(session(k * 7 + 1, [entry('bench', 'Bench press', 185 - k * 5, [5, 5, 5, 5, 5])])); // +5 lb a week
    for (const d of [40, 20, 12, 3]) s.sessions.push(session(d, [entry('ohp', 'Overhead press', 95, [5, 5, 4, 4, 3])])); // stuck at 95
    s.sessions.push(session(2, [entry('squat', 'Squat', 185, [5, 5, 5])])); // squat holds its weight
    s.sessions.sort((x, y) => x.date - y.date);
  });
  await p.click('[data-tab=plan]'); await p.click('[data-a=exopen][data-id=bench]');
  await p.fill('[data-id=bench][data-k=goal]', '225'); await p.press('[data-id=bench][data-k=goal]', 'Tab');
  await p.click('[data-tab=hist]');
  ok(!(await p.$('svg.chart')) && !(await p.$('.stats')), 'History no longer has the chart');
  await p.click('[data-tab=prog]');
  const rows = await p.$$eval('.lrow', r => r.map(x => [...x.children].map(c => c.textContent.trim())));
  eq(rows.map(r => r[0].replace(/Goal.*/, '')), ['Squat 185', 'Bench press 185', 'Overhead press 95']);
  eq(rows[0][1], '', 'hold: no pace');
  eq(rows[1][1], '+5.0 lb/wk', 'pace');
  ok(/^Goal 225 by \w+/.test(await p.textContent('[data-id=bench] .goal')), 'goal date: ' + await p.textContent('[data-id=bench] .goal'));
  eq(rows[2][1], 'Last gain 5 weeks ago');
  ok(!(await p.$('svg.chart')), 'rows start collapsed');
  await p.click('[data-a=lift][data-id=bench]');
  ok(await p.isVisible('svg.chart') && (await p.textContent('.stats')).startsWith('Heaviest: 185 lb'), 'tap opens its chart');
  await p.click('[data-a=lift][data-id=ohp]');
  eq(await p.$$eval('svg.chart', c => c.length), 1, 'one lift open at a time');
  return errs;
});

test('insights: locked until 30 workouts, then the clearest patterns, and the save message says when one appears', async () => {
  const { p, errs } = await open();
  const plant = n => withState(p, s => {
    s.sessions = [];
    for (let k = n; k >= 1; k--) {
      const evening = k % 2 === 0, start = new Date(Date.now() - k * 3 * 864e5); start.setHours(evening ? 19 : 8, 0, 0, 0);
      const t0 = start.getTime(), gap = evening ? 90e3 : 300e3, at = m => Array.from({ length: m }, (_, j) => t0 + j * gap);
      const bench = entry('bench', 'Bench press', 150, evening ? [5, 5, 5, 3, 2] : [5, 5, 5, 5, 5]); bench.at = at(5);
      const squat = entry('squat', 'Squat', 185, [5, 5, 5]); squat.at = at(3).map(x => x + 30 * 60e3);
      s.sessions.push(session(k * 3, [squat, bench], { id: 'p' + k, start: t0, date: t0 + 50 * 60e3, dur: 50 * 60e3 }));
    }
  });
  await plant(29);
  await p.click('[data-tab=prog]');
  eq(await p.textContent('.card:last-child p'), 'Insights unlock after 30 workouts (29 so far).');
  // the 30th workout, logged in the app: insights unlock and the save message says so
  await p.click('[data-tab=today]'); await p.click('[data-a=start][data-t=C]'); await p.click('[data-a=set][data-e="0"][data-s="0"]'); await p.click('[data-a=finish]');
  ok((await p.textContent('.toast')).includes('New insight in Progress.'), 'save message mentions it');
  await plant(40);
  await p.click('[data-tab=prog]');
  const ins = await texts(p, '.ins');
  eq(ins.length, 3, 'at most three');
  ok(ins.includes('Bench press: 40 of 40 missed sets are the last two (sets 4–5). A longer rest before them may help.'), ins.join(' | '));
  ok(ins.includes('Morning workouts: 100% of sets made. Evening: 75%.'), ins.join(' | '));
  ok(ins.includes('With 4+ minutes between work sets you make 100% of them; under 2½ minutes, 67%.'), ins.join(' | '));
  return errs;
});

test('set times: recorded when a set is done, cleared when it is undone, kept with the workout', async () => {
  const { p, errs } = await open();
  await p.click('[data-a=start][data-t=A]');
  const before = Date.now();
  await p.click('[data-a=set][data-e="0"][data-s="0"]');
  const at = () => state(p).then(s => s.active.entries[0].at || []);
  ok((await at())[0] >= before, 'time recorded');
  for (let i = 0; i < 6; i++) await p.click('[data-a=set][data-e="0"][data-s="0"]'); // 5 → 4 … → 0 → empty
  eq((await state(p)).active.entries[0].sets[0], null);
  eq((await at())[0], null, 'cleared with the set');
  await p.click('[data-a=set][data-e="0"][data-s="1"]'); await p.click('[data-a=finish]');
  const e = (await state(p)).sessions.at(-1).entries[0];
  ok(e.at[1] >= before && e.at[0] == null, 'saved with the workout');
  return errs;
});

test('year in review: a card from mid-December to January, with the year\'s numbers', async () => {
  const { p, ctx, errs } = await open();
  const d = (y, m, day, h = 18) => new Date(y, m, day, h).getTime();
  const s = (date, w, sets = [5, 5, 5]) => ({ id: 'y' + date, date, start: date - 3600e3, dur: 3600e3, tid: 'A', name: 'Workout A', entries: [entry('bench', 'Bench press', w, sets)] });
  await withState(p, st => { st.sessions = [s(d(2025, 11, 1), 150), s(d(2026, 2, 2), 155), s(d(2026, 2, 9), 160), s(d(2026, 2, 16), 165), s(d(2026, 5, 1), 160, [5, 5, 4])]; });
  await ctx.clock.setFixedTime(new Date(2026, 9, 20, 12)); await p.reload(); await p.click('[data-tab=prog]');
  ok(!(await p.$('.review')), 'no card in October');
  await ctx.clock.setFixedTime(new Date(2026, 11, 20, 12)); await p.reload(); await p.click('[data-tab=prog]');
  eq(await p.textContent('.review .name'), 'Your 2026 in lifting');
  await p.click('.review');
  const tiles = await p.$$eval('.tile', t => t.map(x => x.textContent));
  ok(tiles.includes('4workouts') && tiles.includes('3PRs') && tiles.includes('3 wkslongest streak') && tiles.includes('March3 workouts, your busiest month'), tiles.join(' | '));
  ok(tiles.includes('Bench pressbiggest gain: 155 → 160 lb'), 'gain from the first to the last workout of the year: ' + tiles.join(' | '));
  await p.click('[data-a=review]');
  ok(await p.isVisible('.lrow'), 'back to Progress');
  await ctx.clock.setFixedTime(new Date(2027, 0, 10, 12)); await p.reload(); await p.click('[data-tab=prog]');
  eq(await p.textContent('.review .name'), 'Your 2026 in lifting', 'still there in January');
  return errs;
});

test('workout note: saved as you type, Finish works in one tap, shown in History', async () => {
  const { p, errs } = await open();
  await p.click('[data-a=start][data-t=A]');
  await p.click('[data-a=set][data-e="0"][data-s="0"]');
  await p.fill('#note', 'Knee <b>ok</b>');
  await p.click('[data-a=finish]');
  ok(await p.$('.toast'), 'one tap on Finish should finish');
  eq((await state(p)).sessions.at(-1).note, 'Knee <b>ok</b>');
  await p.click('[data-tab=hist]');
  eq(await p.innerHTML('.snote'), 'Knee &lt;b&gt;ok&lt;/b&gt;', 'note is shown as text');
  return errs;
});

test('deload notice and new-PR message', async () => {
  const { p, errs } = await open();
  await withState(p, s => {
    s.sessions = [session(5, [entry('squat', 'Squat', 175, [5, 5, 5])]),
      session(4, [entry('bench', 'Bench press', 180, [5, 5, 4, 3, 3])]),
      session(3, [entry('bench', 'Bench press', 180, [5, 5, 5, 4, 4])])];
  });
  eq(await texts(p, '.trend'), ['Last try before a 10% deload']);
  await p.click('[data-a=start][data-t=A]');
  await p.click('[data-a=w][data-e="0"][data-d="1"]'); // squat 175 -> 180
  for (let j = 0; j < 3; j++) await p.click(`[data-a=set][data-e="0"][data-s="${j}"]`);
  await p.click('[data-a=finish]');
  eq(await p.textContent('.toast .pr'), 'New PR: Squat 180 lb');
  await p.click('[data-tab=prog]'); await p.click('[data-a=lift][data-id=squat]'); // the chart is under the lift's row in Progress
  ok((await p.textContent('.stats')).startsWith('Heaviest: '), 'Progress shows best lifts');
  return errs;
});

test('editing a past workout recalculates progression', async () => {
  const { p, errs } = await open();
  await withState(p, s => { s.sessions = [session(1, [entry('bench', 'Bench press', 180, [5, 5, 5, 5, 4])])]; });
  ok((await texts(p, '.line')).includes('Bench press180 · 5×5'), 'missed rep: stays at 180');
  await p.click('[data-tab=hist]'); await p.click('[data-a=hedit]');
  await p.fill('[data-f=hset][data-e="0"][data-s="4"]', '5');
  await p.click('[data-a=hdone]'); // one tap, straight from the input
  ok(!(await p.$('[data-a=hdone]')), 'edit mode closed');
  await p.click('[data-tab=today]');
  ok((await texts(p, '.line')).includes('Bench press185 · 5×5'), 'all reps now: moves to 185');
  return errs;
});

test('gist backup: connect, back up after a workout, a new phone restores without overwriting', async () => {
  const srv = await serve();
  const gists = {}, calls = [];
  const mockGitHub = async ctx => ctx.route('https://api.github.com/**', async r => {
    const req = r.request(), u = new URL(req.url()), m = req.method();
    calls.push(m + ' ' + u.pathname);
    const H = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
    if (req.headers().authorization !== 'Bearer good') return r.fulfill({ status: 401, headers: H, body: '{}' });
    if (m === 'GET' && u.pathname === '/gists') return r.fulfill({ status: 200, headers: H, body: JSON.stringify(Object.values(gists)) });
    if (m === 'POST') {
      const b = JSON.parse(req.postData());
      gists.g1 = { id: 'g1', public: b.public, updated_at: new Date().toISOString(), files: { 'lift-backup.json': { content: b.files['lift-backup.json'].content, truncated: false } } };
      return r.fulfill({ status: 201, headers: H, body: JSON.stringify(gists.g1) });
    }
    const g = gists[u.pathname.split('/')[2]]; if (!g) return r.fulfill({ status: 404, headers: H, body: '{}' });
    if (m === 'PATCH') { g.files['lift-backup.json'].content = JSON.parse(req.postData()).files['lift-backup.json'].content; g.updated_at = new Date().toISOString(); }
    return r.fulfill({ status: 200, headers: H, body: JSON.stringify(g) });
  });
  const phone = async () => { const o = await open(srv.url); await mockGitHub(o.ctx); await o.p.click('[data-tab=data]'); return o; };
  const connect = async (p, token) => { await p.fill('[data-f=gtoken]', token); await p.press('[data-f=gtoken]', 'Tab'); await p.waitForTimeout(500); };
  const gistSessions = () => JSON.parse(gists.g1.files['lift-backup.json'].content).sessions.length;
  const workout = async p => { await p.click('[data-tab=today]'); await p.click('[data-a=start][data-t=C]'); await p.click('[data-a=set][data-e="0"][data-s="0"]'); await p.click('[data-a=finish]'); await p.waitForTimeout(500); };
  try {
    const a = await phone();
    await connect(a.p, 'bad');
    ok((await a.p.textContent('.gstat')).includes('rejected the token'), 'bad token is reported');
    await a.p.click('[data-a=gdisc]'); await a.p.click('[data-a=gdisc]');
    await connect(a.p, 'good');
    eq(gists.g1 && gists.g1.public, false, 'gist created as secret');
    await workout(a.p);
    eq(gistSessions(), 1, 'workout backed up');
    ok((await a.p.textContent('.toast .gstat')).startsWith('Backed up'));
    calls.length = 0;
    await a.p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await a.p.waitForTimeout(300);
    eq(calls, [], 'nothing changed, nothing uploaded');

    const b = await phone();
    await connect(b.p, 'good');
    ok((await b.p.textContent('.gstat')).startsWith('Found an existing backup'));
    await workout(b.p);
    eq(gistSessions(), 1, 'a new phone must not overwrite the backup before restoring');
    await b.p.click('[data-tab=data]'); await b.p.click('[data-a=grestore]'); await b.p.click('[data-a=grestore]'); await b.p.waitForTimeout(500);
    ok((await b.p.textContent('.toast')).startsWith('Restored your backup'));
    eq((await state(b.p)).sessions.length, 1);
    ok(!JSON.stringify(await state(b.p)).includes('good'), 'token never stored in the backup data');
    return [...a.errs, ...b.errs];
  } finally { srv.close(); }
});

test('an update replaces the offline copy despite HTTP caching, and the version label follows', async () => {
  const srv = await serve();
  const v1 = siteCopy({ 'sw.js': [[/const CACHE = '[^']+'/.exec(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'))[0], "const CACHE = 'lift-test-1'"]] });
  const v2 = siteCopy({ 'sw.js': [[/const CACHE = '[^']+'/.exec(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'))[0], "const CACHE = 'lift-test-2'"]], 'index.html': [['<title>Lift</title>', '<title>Lift 2</title>']] });
  try {
    srv.setDir(v1);
    const { p, ctx, errs } = await open(srv.url);
    await p.click('[data-tab=data]');
    await p.waitForFunction(() => document.querySelector('#ver').textContent === 'lift-test-1', null, { timeout: 5000 });
    const again = await ctx.newPage(); await again.goto(srv.url); await again.waitForTimeout(500); // open it again while v1 is in charge
    srv.setDir(v2);
    const q = await ctx.newPage(); q.on('pageerror', e => errs.push(e.message));
    await q.goto(srv.url); await q.waitForTimeout(3000); await q.click('[data-tab=data]');
    eq(await q.title(), 'Lift 2', 'new page on the first open after the update');
    eq(await q.textContent('#ver'), 'lift-test-2');
    const offline = await q.evaluate(async () => {
      const c = await caches.open('lift-test-2'), out = [];
      for (const u of ['./', './index.html']) { const r = await c.match(u); out.push(!!r && (await r.text()).includes('<title>Lift 2</title>')); }
      return out;
    });
    eq(offline, [true, true], 'offline copy of the page is the new version');
    return errs;
  } finally { srv.close(); }
});

test('rest notifications: "next set at" while resting, "Rest over" if it ends while away', async () => {
  const srv = await serve();
  try {
    const { p, ctx, errs } = await open(srv.url);
    await ctx.grantPermissions(['notifications'], { origin: srv.url });
    await p.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 5000 });
    await withState(p, s => { s.settings.rest = 2; });
    await p.click('[data-tab=data]'); await p.selectOption('[data-f=notify]', '1'); await p.waitForTimeout(300);
    const notes = () => p.evaluate(async () => (await (await navigator.serviceWorker.getRegistration()).getNotifications({ tag: 'lift-rest' })).map(n => n.title + ' | ' + n.body));
    await p.click('[data-tab=today]'); await p.click('[data-a=start][data-t=A]');
    await p.click('[data-a=set][data-e="0"][data-s="0"]'); await p.waitForTimeout(300);
    const [n] = await notes();
    ok(/^Resting · next set at .+ \| Next: Squat · set 2$/.test(n || ''), 'resting notification, got: ' + n);
    await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); });
    await p.waitForTimeout(2500);
    eq(await notes(), ['Rest over | Next: Squat · set 2']);
    await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); });
    await p.click('[data-a=set][data-e="0"][data-s="1"]'); await p.waitForTimeout(300);
    await p.click('[data-a=rskip]'); await p.waitForTimeout(300);
    eq(await notes(), [], 'dismissing the rest clears the notification');
    return errs;
  } finally { srv.close(); }
});

test('Done on a rest notification logs the next set and restarts the rest', async () => {
  const srv = await serve();
  try {
    const { p, ctx, errs } = await open(srv.url);
    await ctx.grantPermissions(['notifications'], { origin: srv.url });
    await p.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 5000 });
    await p.click('[data-tab=data]'); await p.selectOption('[data-f=notify]', '1'); await p.waitForTimeout(300);
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
    const note = () => p.evaluate(async () => (await (await navigator.serviceWorker.getRegistration()).getNotifications({ tag: 'lift-rest' }))
      .map(n => ({ body: n.body, buttons: n.actions.map(a => a.title), data: n.data }))[0]);
    // what tapping Done does in the service worker, on the notification as it was when tapped
    const tapDone = data => sw.evaluate(data => self.noteClick({ data }, 'done'), data);
    const squat = async () => (await state(p)).active.entries[0].sets;

    await p.click('[data-tab=today]'); await p.click('[data-a=start][data-t=A]');
    await p.click('[data-a=set][data-e="0"][data-s="0"]'); await p.waitForTimeout(300);
    const first = await note();
    eq([first.body, first.buttons], ['Next: Squat · set 2', ['Done']]);
    await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); });
    const before = Date.now();
    await tapDone(first.data); await p.waitForTimeout(300);
    eq(await squat(), [5, 5, null], 'set 2 logged at full reps');
    ok((await state(p)).active.rest.start >= before, 'rest restarted from the tap');
    eq((await note()).body, 'Next: Squat · set 3', 'notification moved on to the next set');

    await tapDone(first.data); await p.waitForTimeout(300);
    eq(await squat(), [5, 5, null], 'tapping an old notification again changes nothing');

    // the app was closed: the service worker opens it with the set in the URL
    const third = (await note()).data;
    await p.goto(srv.url + '?done=' + encodeURIComponent(JSON.stringify({ ...third, at: Date.now() })));
    eq(await squat(), [5, 5, 5], 'set 3 logged on opening');
    eq(p.url(), srv.url, 'URL cleaned up');
    eq((await note()).body, 'Next: Bench press · set 1');
    return errs;
  } finally { srv.close(); }
});

test('Done still works when the phone has put the app to sleep: the service worker posts the next notification itself', async () => {
  const srv = await serve();
  try {
    const { p, ctx, errs } = await open(srv.url);
    await ctx.grantPermissions(['notifications'], { origin: srv.url });
    await p.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 5000 });
    await p.click('[data-tab=data]'); await p.selectOption('[data-f=notify]', '1'); await p.waitForTimeout(300);
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
    await p.click('[data-tab=today]'); await p.click('[data-a=start][data-t=A]');
    await p.click('[data-a=set][data-e="0"][data-s="0"]'); await p.waitForTimeout(300);
    // tap Done the way the phone does: close the notification, then run the handler, with a page that never answers
    const tapDone = () => sw.evaluate(async () => {
      const [n] = await self.registration.getNotifications({ tag: 'lift-rest' });
      n.close();
      const real = self.clients.matchAll; self.clients.matchAll = async () => [{ postMessage() {}, focus() {} }];
      try { await self.noteClick(n, 'done'); } finally { self.clients.matchAll = real; }
    });
    const note = () => sw.evaluate(async () => (await self.registration.getNotifications({ tag: 'lift-rest' }))
      .map(n => ({ title: n.title, body: n.body, buttons: n.actions.map(a => a.title) }))[0]);
    await tapDone();
    const second = await note();
    ok(/^Resting · next set at .+/.test(second.title), 'a Resting notification is still there, got: ' + JSON.stringify(second));
    eq([second.body, second.buttons], ['Next: Squat · set 3', ['Done']]);
    // and it keeps chaining, set by set, through to the end of the workout (12 sets after the first)
    for (let i = 0; i < 10; i++) await tapDone(); // 11 taps so far; the 13th and last set of the workout is next
    eq(await note().then(n => [n.body, n.buttons]), ['Next: Pendlay row · set 5', ['Done']]);
    await tapDone();
    eq(await note().then(n => [n.body, n.buttons]), ['All sets logged', []], 'last set: nothing left to tap');
    eq((await state(p)).active.entries[0].sets, [5, null, null], 'the page never got to run, so nothing is logged yet');
    return errs;
  } finally { srv.close(); }
});

test('calendar: workout days marked by template, months step back, a tapped day is found in the list', async () => {
  const { p, errs } = await open();
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  const at = (mo, d) => new Date(y, mo, d, 12).getTime();
  const sess = (id, date, tid) => ({ id, date, tid, name: 'Workout ' + tid, entries: [entry('squat', 'Squat', 185, [5, 5, 5])] });
  await withState(p, s => {
    for (let i = 0; i < 12; i++) s.sessions.push(sess('old' + i, at(m - 3, 1 + i), 'A')); // pushes the list down so the target needs a scroll
    s.sessions.push(sess('prev', at(m - 1, 15), 'B'), sess('d1', at(m, 1), 'A'), sess('d2b', at(m, 2), 'B'), sess('d2c', at(m, 2), 'C'));
  });
  await p.click('[data-tab=hist]');
  const title = () => p.textContent('.card .name');
  const marked = () => p.$$eval('button.cal-d', b => b.map(x => x.querySelector('span').textContent + ':' + x.querySelector('b').textContent));
  eq(await title(), now.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }));
  eq(await marked(), ['1:A', '2:BC'], 'two workouts on one day show both letters');
  eq(await p.textContent('.cal-d.today span'), String(now.getDate()));
  ok(await p.isDisabled('[data-a=cal][data-d="1"]'), 'no stepping into future months');

  await p.click('[data-a=cal][data-d="-1"]');
  eq(await title(), new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }));
  eq(await marked(), ['15:B']);
  eq(await p.$$eval('.cal-d.today', t => t.length), 0, 'today only outlined in its own month');
  await p.click('button.cal-d');
  await p.waitForTimeout(800); // smooth scroll
  eq(await texts(p, '.sess.flash .name'), ['Workout B']);
  ok(await p.$eval('.sess.flash', el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), 'scrolled into view');

  await p.click('[data-tab=today]'); await p.click('[data-tab=hist]');
  eq(await marked(), ['1:A', '2:BC'], 'back on the current month after leaving History');
  return errs;
});

test('themes load cleanly; a removed theme falls back to the device setting', async () => {
  const { p, errs } = await open();
  await p.click('[data-tab=data]');
  const themes = await p.$$eval('[data-f=theme] option', o => o.map(x => x.value));
  eq(themes, ['', 'light', 'dark', 'gojo']);
  eq(await p.$$eval('[data-f=theme] optgroup', g => g.map(x => x.label)), ['Standard', 'Character']);
  for (const t of themes.filter(Boolean)) {
    await p.selectOption('[data-f=theme]', t);
    eq(await p.evaluate(() => document.documentElement.getAttribute('data-theme')), t);
  }
  eq(await p.evaluate(() => document.getAnimations().length), 0, 'no ambient animation');
  ok(!(await p.$('[data-a=bgpick]')), 'no background image setting');
  for (const gone of ['prometheus', 'sukuna', 'itachi', 'ultra', 'todoroki']) { // themes that were removed
    await withState(p, s => { s.settings.theme = gone; s.settings.bgDim = { [gone]: 0.3 }; });
    eq(await p.evaluate(() => document.documentElement.getAttribute('data-theme')), null, gone + ' falls back');
  }
  await p.click('[data-tab=today]'); // any tap saves
  eq(Object.keys((await state(p)).settings).includes('bgDim'), false, 'old background setting dropped');
  return errs;
});

test('weight sits on the card, not in an input box', async () => {
  const { p, errs } = await open();
  await p.click('[data-a=start][data-t=A]');
  eq(await p.$eval('.wrow input', el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
  return errs;
});

/* ---- run ---- */
(async () => {
  browser = await chromium.launch({ channel: 'chromium' }); // full Chromium: the slimmer headless shell has no notifications
  let failed = 0;
  for (const t of tests) {
    try {
      const errs = await t.fn();
      if (errs && errs.length) throw new Error('page errors: ' + errs.join('; '));
      console.log('  ✓ ' + t.name);
    } catch (e) { failed++; console.log('  ✗ ' + t.name + '\n      ' + e.message); }
  }
  await browser.close();
  console.log(`\n${tests.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
