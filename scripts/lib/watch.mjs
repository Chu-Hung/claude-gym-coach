// gym-watch: the watch app runs the planned session on the wrist and posts
// a result (gym-watch/result@1); `gw` moves plans and results between this
// folder and the gym-watch server. This module holds the two decisions a
// script must make rather than the model, because each is a rule, not a
// judgement:
//
// - watchImport: which log file a result goes into, whether it was already
//   imported, and whether an older plan it replaced must be closed. The
//   skill writes the file from this decision in the athlete's language.
// - watchCheckPlan: whether a plan JSON names exercises exactly as this
//   folder's exercises.md does and matches its log file, before `gw plan
//   push` checks the schema itself.

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadDb, CoachError, LOG_FILE_RE, compareLogFiles, isRealDate } from './data.mjs';
import { parseLogFile } from './parse-log.mjs';
import { resolveExercise } from './exercises.mjs';

const RESULT_SCHEMA = 'gym-watch/result@1';
const PLAN_SCHEMA = 'gym-watch/plan@1';
const ID_RE = /^[0-9a-z-]{1,40}$/;

function readJson(path, what) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new CoachError(`${what} ${path} is not readable JSON: ${e.message}`);
  }
}

function sameSession(a, b) {
  return String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
}

// The watch writes a bodyweight set as load 0 ("0x8"); the log grammar's
// bodyweight load is BW.
export function toLogLine(line) {
  return line.replace(/(: |, )0x/g, '$1BWx');
}

// The fields the import reads, checked the way the server already did —
// a hand-edited or truncated file still must not reach a log.
function resultErrors(r) {
  const errors = [];
  if (!r || typeof r !== 'object' || Array.isArray(r)) return ['not a JSON object'];
  if (r.schema !== RESULT_SCHEMA) errors.push(`schema is "${r.schema}", expected ${RESULT_SCHEMA}`);
  if (typeof r.id !== 'string' || !ID_RE.test(r.id)) errors.push('id is missing or not [0-9a-z-]{1,40}');
  for (const key of ['date', 'trainedOn']) {
    if (typeof r[key] !== 'string' || !isRealDate(r[key])) errors.push(`${key} is not a real YYYY-MM-DD date`);
  }
  if (typeof r.session !== 'string' || !r.session.trim()) errors.push('session is missing');
  if (!Number.isInteger(r.feel) || r.feel < 1 || r.feel > 5) errors.push('feel is not 1–5');
  if (!Number.isInteger(r.pain) || r.pain < 0 || r.pain > 10) errors.push('pain is not 0–10');
  if (!Array.isArray(r.logLines) || r.logLines.some((l) => typeof l !== 'string')) errors.push('logLines is not a list of lines');
  if (!Array.isArray(r.exercises)) errors.push('exercises is not a list');
  if (r.skipped !== undefined && !Array.isArray(r.skipped)) errors.push('skipped is not a list');
  return errors;
}

function logFilesOn(logDir, date) {
  if (!existsSync(logDir)) return [];
  return readdirSync(logDir)
    .filter((f) => LOG_FILE_RE.exec(f)?.[1] === date)
    .sort(compareLogFiles);
}

function readLog(logDir, file) {
  return parseLogFile(readFileSync(join(logDir, file), 'utf8'), file);
}

// A plan written by /coach:plan has an empty Actual section; that is not data.
function hasData(day) {
  return day.status === 'done' || day.actual.length > 0;
}

function nextFreeSession(files, date) {
  const taken = new Set(files);
  for (let n = 2; ; n += 1) {
    const name = `${date}-${n}.md`;
    if (!taken.has(name)) return name;
  }
}

export function watchImport(dir, config, id, resultPath) {
  const result = readJson(resultPath, 'result');
  const errors = resultErrors(result);
  if (errors.length) return { action: 'invalid', errors };

  const athleteDir = join(dir, 'athletes', id);
  const logDir = join(athleteDir, 'log');
  const rel = (file) => `athletes/${id}/log/${file}`;
  const copy = `athletes/${id}/watch/results/${result.trainedOn}_${result.id}.json`;

  // Imported before and committed, but the ack never reached the server.
  if (existsSync(join(dir, copy))) {
    return { action: 'ack-only', id: result.id, copy };
  }

  // Every set line must parse in the log grammar, and every exercise must be
  // one this folder knows — the same checks /coach:log makes.
  const actual = result.logLines.map(toLogLine);
  const probe = parseLogFile(
    `---\ndate: ${result.trainedOn}\nsession: ${result.session}\nstatus: done\n---\n\n## Actual\n${actual.join('\n')}\n`,
    `${result.trainedOn}.md`,
  );
  const db = loadDb(dir);
  const unknown = db.missing
    ? []
    : probe.actual.map((e) => e.name).filter((name) => !resolveExercise(name, db));
  if (probe.errors.length || unknown.length) {
    return {
      action: 'invalid',
      id: result.id,
      errors: [...probe.errors, ...unknown.map((name) => `unknown exercise "${name}" — not in exercises.md`)],
    };
  }

  // Which file of the training day gets the session.
  const files = logFilesOn(logDir, result.trainedOn);
  const base = `${result.trainedOn}.md`;
  const otherResults = existsSync(join(athleteDir, 'watch', 'results'))
    ? readdirSync(join(athleteDir, 'watch', 'results')).filter((f) => f.startsWith(`${result.trainedOn}_`))
    : [];
  let target;
  let keepPlan = false;
  let reason;
  if (!files.includes(base)) {
    target = base;
    reason = 'no log for the training day yet';
  } else {
    const day = readLog(logDir, base);
    if (!hasData(day) && day.status === 'planned' && sameSession(day.session, result.session)) {
      target = base;
      keepPlan = true;
      reason = 'the planned session of the training day';
    } else if (!hasData(day) && day.status === 'planned') {
      target = nextFreeSession(files, result.trainedOn);
      reason = `the day's log is a plan for ${day.session}; it stays open`;
    } else if (hasData(day) && otherResults.length === 0) {
      return {
        action: 'conflict',
        id: result.id,
        file: rel(base),
        errors: [`${rel(base)} already holds a session the athlete logged; nothing is overwritten`],
      };
    } else {
      target = nextFreeSession(files, result.trainedOn);
      reason = day.status === 'skipped'
        ? 'the day\'s log is closed as skipped'
        : 'another gym-watch session is already logged that day';
    }
  }

  // Trained on another day than planned: close the plan it replaced, if it
  // is still an empty plan.
  let supersede = null;
  if (result.date !== result.trainedOn) {
    const planFile = `${result.date}.md`;
    if (existsSync(join(logDir, planFile))) {
      const planned = readLog(logDir, planFile);
      if (planned.status === 'planned' && !hasData(planned)) supersede = rel(planFile);
    }
  }

  const frontmatter = { date: result.trainedOn, session: result.session, status: 'done' };
  if (Number.isInteger(result.durationMin) && result.durationMin > 0) frontmatter.duration_min = result.durationMin;
  frontmatter.feel = result.feel;

  const kcal = result.kcal && typeof result.kcal.total === 'number'
    ? {
        total: result.kcal.total,
        active: result.kcal.active,
        lowHrData: typeof result.kcal.hrSec === 'number' && typeof result.activeSec === 'number' && result.kcal.hrSec < result.activeSec / 2,
      }
    : null;

  return {
    action: 'write',
    id: result.id,
    target: rel(target),
    targetExists: files.includes(target),
    keepPlan,
    reason,
    supersede,
    copy,
    frontmatter,
    actual,
    notes: {
      skipped: result.skipped ?? [],
      pain: result.pain,
      painAlert: result.pain > 3,
      hr: result.hr && typeof result.hr.avg === 'number' ? { avg: result.hr.avg, max: result.hr.max } : null,
      kcal,
      plannedFor: result.date !== result.trainedOn ? result.date : null,
    },
  };
}

export function watchCheckPlan(dir, config, id, planPath) {
  const plan = readJson(planPath, 'plan');
  const errors = [];
  const warnings = [];
  if (plan?.schema !== PLAN_SCHEMA) errors.push(`schema is "${plan?.schema}", expected ${PLAN_SCHEMA}`);
  if (plan?.athlete !== id) errors.push(`athlete is "${plan?.athlete}", expected "${id}"`);
  if (typeof plan?.date !== 'string' || !isRealDate(plan.date)) {
    errors.push('date is not a real YYYY-MM-DD date');
  } else {
    const logFile = join(dir, 'athletes', id, 'log', `${plan.date}.md`);
    if (!existsSync(logFile)) {
      errors.push(`athletes/${id}/log/${plan.date}.md does not exist — the plan JSON goes with a written plan`);
    } else {
      const day = parseLogFile(readFileSync(logFile, 'utf8'), `${plan.date}.md`);
      if (!sameSession(day.session, plan.session)) {
        errors.push(`session is "${plan.session}", the log says "${day.session}"`);
      }
      if (day.status !== 'planned') warnings.push(`the log's status is ${day.status}, not planned`);
    }
  }
  const db = loadDb(dir);
  for (const ex of Array.isArray(plan?.exercises) ? plan.exercises : []) {
    if (db.missing) break;
    const resolved = resolveExercise(String(ex?.name ?? ''), db);
    if (!resolved) errors.push(`"${ex?.name}" is not in exercises.md`);
    else if (resolved.canonical !== ex.name) errors.push(`"${ex.name}" must be written as "${resolved.canonical}", the name in exercises.md`);
  }
  if (!plan?.profile) warnings.push('no profile — the watch shows no calorie estimate');
  return { ok: errors.length === 0, file: planPath, errors, warnings };
}
