// gym-watch: a result from the watch goes into exactly one log file, picked
// by rule (watchImport), and a second session on the same day lives in
// YYYY-MM-DD-2.md, which history, records and validate must all read.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, loadAthlete, compareLogFiles } from '../scripts/lib/data.mjs';
import { parseLogFile } from '../scripts/lib/parse-log.mjs';
import { watchImport, watchCheckPlan, toLogLine, sha256Of } from '../scripts/lib/watch.mjs';

const CLI = fileURLToPath(new URL('../scripts/stats.mjs', import.meta.url));
const EXERCISES = fileURLToPath(new URL('../templates/en/exercises.md', import.meta.url));

function folder(logs = {}, results = []) {
  const dir = mkdtempSync(join(tmpdir(), 'coach-watch-'));
  writeFileSync(join(dir, '.coach.json'), JSON.stringify({
    schema: 1, units: 'kg', language: 'en', default_athlete: 'rin',
    athletes: { rin: { name: 'Rin', gym: 'shared', gym_watch: true } },
  }));
  copyFileSync(EXERCISES, join(dir, 'exercises.md'));
  mkdirSync(join(dir, 'athletes', 'rin', 'log'), { recursive: true });
  mkdirSync(join(dir, 'athletes', 'rin', 'watch', 'results'), { recursive: true });
  for (const [file, text] of Object.entries(logs)) writeFileSync(join(dir, 'athletes', 'rin', 'log', file), text);
  for (const file of results) writeFileSync(join(dir, 'athletes', 'rin', 'watch', 'results', file), '{}');
  return dir;
}

const planned = (date, session) => `---\ndate: ${date}\nsession: ${session}\nstatus: planned\n---\n\n## Plan\n- Bench Press: 3 x 8 — 60 kg\n\n## Actual\n\n## Notes\n`;
const done = (date, session, line = '- Bench Press: 60x8x3 @8') => `---\ndate: ${date}\nsession: ${session}\nstatus: done\n---\n\n## Actual\n${line}\n\n## Notes\n`;

function result(dir, over = {}) {
  const r = {
    schema: 'gym-watch/result@1', id: '2026-12-14-mj3k2a-7f', athlete: 'rin',
    date: '2026-12-14', session: 'Push', trainedOn: '2026-12-14', plan: { date: '2026-12-14', rev: 1 },
    app: '0.1.0', startedAt: 1797238800000, endedAt: 1797243240000, tzOffsetMin: 420,
    durationMin: 74, activeSec: 4440, feel: 4, pain: 0,
    exercises: [{ name: 'Bench Press', sets: [] }], skipped: ['Triceps Pushdown'],
    hr: { avg: 121, max: 158 }, kcal: { total: 707, active: 623, method: 'hr-keytel2005', hrSec: 4200 },
    logLines: ['- Bench Press: 60x8 @7.5, 60x8x2 @8'],
    ...over,
  };
  const path = join(dir, `r-${r.id}.json`);
  writeFileSync(path, JSON.stringify(r));
  return path;
}

const imp = (dir, over) => watchImport(dir, loadConfig(dir), 'rin', result(dir, over));

test('a numbered log file is the same day, sorted after the day\'s first session', () => {
  assert.deepEqual(parseLogFile(done('2026-12-14', 'Pull'), '2026-12-14-2.md').errors, []);
  assert.match(parseLogFile(done('2026-12-13', 'Pull'), '2026-12-14-2.md').errors.join(), /does not match the filename/);
  const files = ['2026-12-14-2.md', '2026-12-15.md', '2026-12-14-10.md', '2026-12-14.md', '2026-12-14-3.md'];
  assert.deepEqual(files.sort(compareLogFiles), ['2026-12-14.md', '2026-12-14-2.md', '2026-12-14-3.md', '2026-12-14-10.md', '2026-12-15.md']);
});

test('history reads the second session of a day, and ignores other names', () => {
  const dir = folder({
    '2026-12-14.md': done('2026-12-14', 'Push'),
    '2026-12-14-2.md': done('2026-12-14', 'Pull', '- Bench Press: 70x5 @9'),
    '2026-12-14-1.md': done('2026-12-14', 'Bad'),
    '2026-12-14 copy.md': done('2026-12-14', 'Bad'),
  });
  const a = loadAthlete(dir, 'rin', loadConfig(dir));
  assert.deepEqual(a.days.map((d) => d.file), ['2026-12-14.md', '2026-12-14-2.md']);
  const out = JSON.parse(execFileSync('node', [CLI, 'exercises', 'Bench Press', '--dir', dir, '--json'], { encoding: 'utf8' }));
  assert.equal(out.items[0].totalPerformances, 2);
});

test('no log for the training day: the result creates it', () => {
  const d = imp(folder());
  assert.equal(d.action, 'write');
  assert.equal(d.target, 'athletes/rin/log/2026-12-14.md');
  assert.equal(d.targetExists, false);
  assert.deepEqual(d.frontmatter, { date: '2026-12-14', session: 'Push', status: 'done', duration_min: 74, feel: 4 });
  assert.deepEqual(d.actual, ['- Bench Press: 60x8 @7.5, 60x8x2 @8']);
  assert.equal(d.copy, 'athletes/rin/watch/results/2026-12-14_2026-12-14-mj3k2a-7f.json');
  assert.deepEqual(d.notes.kcal, { total: 707, active: 623, lowHrData: false });
  assert.deepEqual(d.notes.skipped, ['Triceps Pushdown']);
  assert.equal(d.supersede, null);
});

test('the day\'s empty plan of the same session takes the result and keeps its plan', () => {
  const d = imp(folder({ '2026-12-14.md': planned('2026-12-14', 'push') }));
  assert.equal(d.target, 'athletes/rin/log/2026-12-14.md');
  assert.equal(d.keepPlan, true);
});

test('the day\'s plan for another session stays open; the result goes to -2 (C-24a)', () => {
  const d = imp(folder({ '2026-12-14.md': planned('2026-12-14', 'Legs') }));
  assert.equal(d.target, 'athletes/rin/log/2026-12-14-2.md');
  assert.equal(d.keepPlan, false);
});

test('a day already logged by another watch result: next numbered file (C-23a)', () => {
  const d = imp(folder(
    { '2026-12-14.md': done('2026-12-14', 'Push'), '2026-12-14-2.md': done('2026-12-14', 'Arms') },
    ['2026-12-14_2026-12-14-aaaaaa-01.json'],
  ));
  assert.equal(d.target, 'athletes/rin/log/2026-12-14-3.md');
});

test('a day the athlete logged by hand is never overwritten (C-24)', () => {
  const d = imp(folder({ '2026-12-14.md': done('2026-12-14', 'Push') }));
  assert.equal(d.action, 'conflict');
});

test('already imported: ack only (C-26a)', () => {
  const d = imp(folder({}, ['2026-12-14_2026-12-14-mj3k2a-7f.json']));
  assert.deepEqual(d, { action: 'ack-only', id: '2026-12-14-mj3k2a-7f', copy: 'athletes/rin/watch/results/2026-12-14_2026-12-14-mj3k2a-7f.json' });
});

test('trained a day late: the old empty plan is closed, the new day gets the log (C-23b)', () => {
  const d = imp(folder({ '2026-12-13.md': planned('2026-12-13', 'Push') }), { date: '2026-12-13', trainedOn: '2026-12-14' });
  assert.equal(d.target, 'athletes/rin/log/2026-12-14.md');
  assert.equal(d.supersede, 'athletes/rin/log/2026-12-13.md');
  assert.equal(d.notes.plannedFor, '2026-12-13');
  const kept = imp(folder({ '2026-12-13.md': done('2026-12-13', 'Push') }), { date: '2026-12-13', trainedOn: '2026-12-14' });
  assert.equal(kept.supersede, null);
});

test('unknown exercise, bad line or bad field: invalid, nothing to write (C-25)', () => {
  assert.equal(imp(folder(), { logLines: ['- Moon Press: 60x8'] }).action, 'invalid');
  assert.equal(imp(folder(), { logLines: ['- Bench Press: sixty'] }).action, 'invalid');
  assert.equal(imp(folder(), { feel: 0 }).action, 'invalid');
  assert.equal(imp(folder(), { schema: 'gym-watch/result@2' }).action, 'invalid');
});

test('bodyweight sets become BW, little heart-rate data is flagged, pain over 3 alerts', () => {
  assert.equal(toLogLine('- Pull-Up: 0x8, 0x6x2 @9'), '- Pull-Up: BWx8, BWx6x2 @9');
  assert.equal(toLogLine('- Bench Press: 100x5'), '- Bench Press: 100x5');
  const d = imp(folder(), { pain: 5, kcal: { total: 300, active: 250, method: 'hr-keytel2005', hrSec: 100 }, hr: null, durationMin: 0 });
  assert.equal(d.notes.painAlert, true);
  assert.equal(d.notes.kcal.lowHrData, true);
  assert.equal(d.notes.hr, null);
  assert.equal(d.frontmatter.duration_min, undefined);
  assert.equal(imp(folder(), { kcal: null }).notes.kcal, null);
});

test('watch check: names exactly as exercises.md, matching log and session', () => {
  const dir = folder({ '2026-12-14.md': planned('2026-12-14', 'Push') });
  const plan = (over) => {
    const p = join(dir, 'plan.json');
    writeFileSync(p, JSON.stringify({ schema: 'gym-watch/plan@1', athlete: 'rin', date: '2026-12-14', session: 'Push', exercises: [{ name: 'Bench Press' }], ...over }));
    return watchCheckPlan(dir, loadConfig(dir), 'rin', p);
  };
  assert.equal(plan({}).ok, true);
  assert.match(plan({}).warnings.join(), /no profile/);
  assert.match(plan({ exercises: [{ name: 'flat bench press' }] }).errors.join(), /must be written as "Bench Press"/);
  assert.match(plan({ session: 'Legs' }).errors.join(), /the log says "Push"/);
  assert.match(plan({ date: '2026-12-15' }).errors.join(), /does not exist/);
});

test('the CLI exits 1 on a result it will not write', () => {
  const dir = folder({ '2026-12-14.md': done('2026-12-14', 'Push') });
  const path = result(dir);
  let code = 0;
  let out = '';
  const sha = sha256Of(JSON.parse(readFileSync(path, 'utf8')));
  try { execFileSync('node', [CLI, 'watch', 'import', path, '--dir', dir, '--sha256', sha], { encoding: 'utf8' }); } catch (e) { code = e.status; out = e.stdout; }
  assert.equal(code, 1);
  assert.equal(JSON.parse(out).action, 'conflict');
  assert.ok(readFileSync(join(dir, 'athletes', 'rin', 'log', '2026-12-14.md'), 'utf8').includes('60x8x3'));
});

test('the copy must match the server\'s sha256, whatever its spacing (C-22a)', () => {
  const dir = folder();
  const path = result(dir);
  const r = JSON.parse(readFileSync(path, 'utf8'));
  const server = createHash('sha256').update(JSON.stringify(r)).digest('hex');
  assert.equal(sha256Of(r), server);
  writeFileSync(path, JSON.stringify(r, null, 2)); // pretty-printed copy: same values
  assert.equal(watchImport(dir, loadConfig(dir), 'rin', path, { sha256: server.toUpperCase() }).action, 'write');
  writeFileSync(path, JSON.stringify({ ...r, logLines: ['- Bench Press: 60x8 @7.5, 60x8x2 @9'] }));
  const bad = watchImport(dir, loadConfig(dir), 'rin', path, { sha256: server });
  assert.equal(bad.action, 'mismatch');
  assert.equal(bad.id, r.id);
});

test('in a git folder, ack only when the copy is committed; an uncommitted copy is a run to redo (C-26a)', () => {
  const dir = folder({}, ['2026-12-14_2026-12-14-mj3k2a-7f.json']);
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { stdio: 'ignore' });
  git('init', '-q');
  assert.equal(imp(dir).action, 'uncommitted');
  git('add', '-A');
  assert.equal(imp(dir).action, 'uncommitted'); // staged is not committed
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x');
  assert.equal(imp(dir).action, 'ack-only');
});

test('the CLI needs --sha256 and exits 1 on a mismatch', () => {
  const dir = folder();
  const path = result(dir);
  let code = 0;
  let err = '';
  try { execFileSync('node', [CLI, 'watch', 'import', path, '--dir', dir], { encoding: 'utf8', stdio: 'pipe' }); } catch (e) { code = e.status; err = e.stderr; }
  assert.notEqual(code, 0);
  assert.match(err, /--sha256/);
  code = 0;
  let out = '';
  try { execFileSync('node', [CLI, 'watch', 'import', path, '--dir', dir, '--sha256', '0'.repeat(64)], { encoding: 'utf8' }); } catch (e) { code = e.status; out = e.stdout; }
  assert.equal(code, 1);
  assert.equal(JSON.parse(out).action, 'mismatch');
});
