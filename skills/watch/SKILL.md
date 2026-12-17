---
name: coach-watch
description: This skill should be used when the athlete wants today's plan on their watch or the watch's sessions in the log — "send the plan to my watch", "push to the watch", "đẩy plan lên đồng hồ", "sync the watch", "lấy kết quả từ đồng hồ", "отправь план на часы" — when /coach:plan hands a confirmed plan over, when the daily schedule runs it, or when the user runs /coach:watch. It turns a written plan into the gym-watch plan JSON and pushes it through the gym-watch MCP server, and turns the watch's results into log files.
argument-hint: "[athlete] push [date] | sync"
---

# Coach Watch

gym-watch is a watch app that runs the planned session on the wrist: sets,
reps, RPE, rest timer, heart rate. It talks to a small gym-watch server,
which the coach reaches through the plugin's MCP server `gym-watch` (four
tools: `plan_push`, `plan_show`, `results_pull`, `results_ack`; Claude Code
shows them with a prefix, such as `mcp__plugin_coach_gym-watch__plan_push`).
This skill is the coach's side of it:

- **push** — the plan `/coach:plan` wrote for a date becomes
  `athletes/<id>/watch/plans/<date>.json` (gym-watch/plan@1) and goes to
  the server, so the watch loads it.
- **sync** — every result the watch posted becomes a log file, exactly as
  if the athlete had dictated it to `/coach:log`, and is then acknowledged
  on the server. The daily schedule runs this at 23:30 and again at 09:30
  the next morning, unattended.

This document is written in English, for the model. Everything the coach
says to the athlete, and every line written into their files, is in the
athlete's own language.

Plugin files — the statistics script, anything under `knowledge/` — are
addressed by their full path, which Claude Code fills in before this text
is read. The athlete's own files (`.coach.json`, `exercises.md`,
`athletes/<id>/...`) are relative to the working directory, the athlete's
data folder.

Take today's date from `node "${CLAUDE_PLUGIN_ROOT}/scripts/stats.mjs" today`.
Never state a date from memory.

## 1. Guard

1. `.coach.json` must exist with `schema: 1`, as every skill checks.
2. Resolve the athlete by the athlete-resolution rule (first argument, else
   `default_athlete`). Name them in the first line of the reply.
3. The athlete's entry in `.coach.json` must have `"gym_watch": true`.
   Without it, say that gym-watch is off for this athlete and that adding
   `"gym_watch": true` to their entry turns it on; stop.
4. The gym-watch tools must be available. If no `plan_push` /
   `results_pull` tool of the `gym-watch` server is in your tool list, the
   server is not connected: say so, and that Claude Code reaches it with
   two environment variables where it runs, `GYM_WATCH_URL` (the server's
   address, with its base path) and `GYM_WATCH_ADMIN_KEY`, then a restart;
   `/mcp` shows whether `gym-watch` is connected. **Never ask for the key in
   chat, never print it, never write it into a file.** Stop.

A tool call that fails at the transport level (no answer, 401/403, a
connection error) means the server is unreachable or the key is wrong: say
so and stop; nothing is lost, the next run retries. A tool result with
`isError: true` is the server's answer — its JSON (`{error, detail}`) says
what to fix.

The next word decides the mode: `push` (the default), or `sync`.

## 2. push — a written plan to the watch

### 2.1 Find the plan

The date is the argument after `push`, or today. The plan is
`athletes/<id>/log/<date>.md` with `status: planned` and a `## Plan`/
`## План` section. No such file — say to run `/coach:plan` first, and stop.
This skill never writes a plan of its own.

### 2.2 Write the plan JSON

Write `athletes/<id>/watch/plans/<date>.json`, replacing any earlier one
for that date. Read the `## Plan` section, the athlete's inventory
(`gym.md`, or `athletes/<id>/gym.md` for `gym: own`) and
`athletes/<id>/profile.md`:

```json
{
  "schema": "gym-watch/plan@1",
  "athlete": "<id>",
  "date": "<date>",
  "session": "<frontmatter session>",
  "source": "athletes/<id>/log/<date>.md",
  "createdAt": "<now, ISO 8601 with the local offset>",
  "profile": { "sex": "m", "age": 24, "heightCm": 168, "weightKg": 70 },
  "exercises": [
    { "name": "Bench Press", "sets": 3, "repsMin": 6, "repsMax": 10, "repsTarget": 8,
      "rpeTarget": "7-8", "load": 50, "perHand": false, "loadStep": 5,
      "restSec": 180, "restMaxSec": 240 }
  ]
}
```

Get `createdAt` from
`node -e "const d=new Date(),o=-d.getTimezoneOffset(),p=n=>String(Math.floor(Math.abs(n))).padStart(2,'0');console.log(new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,19)+(o<0?'-':'+')+p(o/60)+':'+p(o%60))"`.

One entry per exercise line of `## Plan`, in the plan's order, at most 12:

| In the plan line | Field |
|---|---|
| The exercise name | `name`, exactly as `exercises.md` spells it, without remarks such as "(incline 30°)" |
| `3 x 6–10` | `sets: 3`, `repsMin: 6`, `repsMax: 10`; a fixed `3 x 8` is `repsMin` = `repsMax` = 8 |
| "target 8 reps" | `repsTarget: 8`; a target range "9–10" takes the lower end; none stated — leave it out |
| `@ RPE 7–8` | `rpeTarget: "7-8"`; `@ RPE 8` is `"8"`; none — `""`; a cap such as "(max 8)" stays in the log only |
| `**50 kg**` / `**20 kg/hand**` | `load: 50` / `load: 20, perHand: true`; a decimal comma becomes a point (`22,5` → `22.5`); bodyweight is `load: 0` |
| The equipment, from the inventory | `loadStep`, the step the watch's ± buttons move by: the plate pair for a barbell or Smith machine (5 with 2.5 kg plates), the dumbbell rack's step (2.5 usually), the stack step for a machine or cable (1 when unknown) |
| "rest 3–4 min" | `restSec: 180`, `restMaxSec: 240`; a single "rest 2 min" is `restSec: 120` alone |

Warm-up ramps, superset suggestions, technique cues and health notes stay in
the log; none of them goes into the JSON.

**`profile`** is for the watch's calorie estimate. Take `sex` (`m`/`f`),
height in whole centimetres and the latest bodyweight the folder has (the
newest `bodyweight` in a log's frontmatter, else `profile.md`). `age` must
be an exact whole number: from a year or date of birth in `profile.md`, or
a stated age. If `profile.md` gives only an age band ("18–29"), use the
middle of the band and tell the athlete that a year of birth in
`profile.md` makes the estimate right. If sex, height, weight or any age
is missing, leave `profile` out — the watch then shows no calories. Never
guess one.

### 2.3 Check, confirm, push

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/stats.mjs" watch check athletes/<id>/watch/plans/<date>.json --athlete <id>`.
   Fix every error in the JSON (a name not spelled as `exercises.md` has
   it, a session that differs from the log's) and run it again until `ok`
   is true. Pass its warnings on.
2. Show the athlete what goes to the watch — one line per exercise
   (`Bench Press 3×6–10 @7-8 · 50 kg · rest 3:00`) and whether calories
   will be estimated — and ask for a yes before pushing. When `/coach:plan`
   has just asked this and the athlete said yes, that answer stands; do not
   ask twice.
3. Call `plan_push` with `plan` set to the JSON object of
   `athletes/<id>/watch/plans/<date>.json`, exactly as the file has it:
   - success — the result has `rev`; say it (`rev 3`). The watch loads it
     when the app opens or the athlete presses Sync, unless a workout is
     already running;
   - `isError` with `invalid` — the server's schema refused the plan; its
     `detail` names each field (up to 20). Fix the JSON file, run the check
     of step 1 again and push again;
   - `isError` with `bad_param` — `plan.athlete` is not this server's
     athlete; say so and stop;
   - the server is unreachable — the file stays on disk; say that
     `/coach:watch push <date>` sends it later. Pushing again is always
     safe — each push is a new revision.
   `plan_show {date}` returns what the server holds for a date, if the
   athlete asks.
4. If the data folder is a git repository, commit the log file and the plan
   JSON together (`plan: <date> <session> (gym-watch rev <n>)`), and push
   if the branch has an upstream.

A plan changed later — an in-gym substitution from `/coach:plan` step 9 —
goes through this section again, so the watch gets the new revision.

## 3. sync — the watch's results into the log

Unattended (the daily schedule): **no question is ever asked** — there is
no one to answer it. Whatever needs the athlete's decision is left undone
and goes into the report (3.4).

### 3.1 Pull

Call `results_pull` with `onlyNew: true` (every day, not only today, so a
missed run catches up). Each item has `id`, `trainedOn`, `sha256` and
`result`, oldest session first. While `next` is not null, call it again
with `after: next`. Handle the items in that order, one at a time to the
end — a second session on the same day depends on the first being written
already. No items at all — report that there was nothing new, and stop.

Make one empty scratch folder **outside** the data folder for the copies:
`node -e "console.log(require('fs').mkdtempSync(require('path').join(require('os').tmpdir(),'gym-watch-')))"`.

### 3.2 Save the copy, decide

For each item:

1. Write the item's `result` object — only that object, every key and value
   exactly as the tool returned it, nothing added, dropped or retyped — to
   `<scratch>/<trainedOn>_<id>.json`. Spacing does not matter.
2. Run:
   ```
   node "${CLAUDE_PLUGIN_ROOT}/scripts/stats.mjs" watch import <scratch>/<trainedOn>_<id>.json --sha256 <item sha256> --athlete <id>
   ```
The script decides; never second-guess it:

- `"action": "mismatch"` — the copy is not what the server holds. Write
  the file once more from the tool result and run the import again. Still
  `mismatch`: delete the scratch file, write nothing, do not ack, and put
  it in the report.
- `"action": "ack-only"` — imported and committed in an earlier run whose
  ack failed. Call `results_ack` with `ids: [<id>]` and go on.
- `"action": "uncommitted"` — an earlier run wrote this result's files but
  stopped before its commit. Put the data folder's files of that run back:
  `git status --porcelain athletes/<id>` lists them; restore each changed
  tracked file with `git restore --staged --worktree <file>` and delete
  each untracked one the earlier run created (the copy it names, a new log
  file). Then run the import again; it now decides from a clean folder.
- `"action": "invalid"` — an unknown exercise name, a set line the log
  grammar can't read, a field out of range. Delete the scratch file, write
  nothing, do not ack, and put its `errors` in the report. It stays on the
  server for the next run, after the athlete fixes `exercises.md`
  (`/coach:exercise`) or the cause.
- `"action": "conflict"` — the athlete already logged that day by hand.
  Delete the scratch file, write nothing, do not ack, and report the file
  it names so the athlete decides.
- `"action": "write"` — go on to 3.3.

### 3.3 Write, validate, commit, ack

1. **The log file `target`.**
   - `targetExists` false — create it: the `frontmatter` keys in that
     order, then `## Actual`, then `## Notes` (`## Факт` and `## Заметки`
     in a Russian folder, as `/coach:log` writes them).
   - `keepPlan` true — the day's plan: keep `## Plan` exactly as written
     and every other frontmatter key; set `status`, `duration_min` and
     `feel` from `frontmatter`, and fill `## Actual`.
   - `## Actual` gets the `actual` lines verbatim, nothing added or
     reworded.
   - `## Notes` keeps every line already there and adds, in the athlete's
     language, one line for each that applies:
     - `notes.skipped` — the planned exercises not done ("Skipped: Triceps Pushdown");
     - `notes.pain` above 0 — "Pain: 2/10";
     - `notes.hr` — "HR avg 121 / max 158";
     - `notes.kcal` — "kcal ~707 (active ~623), estimated from heart rate",
       with "(little heart-rate data)" when `lowHrData` is true;
     - `notes.plannedFor` — "Per the plan of 2026-12-13";
     - always last — "Logged automatically from gym-watch (result <id>)".
2. **`supersede`**, when not null — the plan of another day that this
   session replaced and that was never trained: set its `status: skipped`
   and add to its Notes "Skipped — replaced by the <session> session
   trained on <trainedOn> (gym-watch); nothing is logged on this day."
3. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/stats.mjs" validate <every log file written>`.
   An `ERROR` you cannot fix by correcting what you wrote means something
   is wrong with the result: restore those files to what they were, delete
   the scratch file, do not ack, and report it.
4. **The copy** — only now, with the checks passed: copy the scratch file
   to `copy` (`athletes/<id>/watch/results/<trainedOn>_<id>.json`)
   unchanged.
5. **Records and deviations** — the same checks `/coach:log` step 9 makes:
   run `stats.mjs exercises "<name>" ... --athlete <id> --n 1 --json` for
   every exercise done and take `newLoadRecord`, `newE1rmRecord` and
   `newRepRecords` when `latest.date` is `trainedOn`; flag
   `loadChangePct` beyond ±25 as a possibly mistyped load (in the report,
   not as a question); when the file had a plan, compare it with what was
   done.
6. If the data folder is a git repository, commit the log file, the
   superseded plan if any, and the copy together
   (`log: <trainedOn> <session> from gym-watch`), and push if the branch
   has an upstream.
7. Only once the commit succeeded (or, outside git, the files are written):
   call `results_ack` with `ids: [<id>]` and read its lists — the id should
   be in `acked`. An ack that fails is harmless — the next run sees the
   committed copy and only acks (3.2).

### 3.4 Report

Open with the athlete's name. Then, short:
- each session logged: date, session, the file, duration and feel;
- new records, with both numbers, and deviations from the plan;
- **pain above 3** (`notes.painAlert`) first and plainly, with the
  traffic-light rule of `${CLAUDE_PLUGIN_ROOT}/knowledge/safety.md`;
- each result left on the server (invalid, conflict, a failed validate) and
  what the athlete needs to do about it;
- a load flagged as possibly mistyped;
- a copy that did not match the server (`mismatch`), and that the next
  run pulls it again;
- a network or auth failure reaching the gym-watch server, and that the
  next run retries.

## Rules that apply throughout

- **The script picks the log file** (`watch import`); a log the athlete
  wrote by hand is never overwritten, and a plan for another session is
  never filled with this one.
- **Ack only after the result is safely in the folder** — committed, in a
  git folder.
- **The result is copied, never retyped** — the script's sha256 check
  decides whether the copy is the server's; a copy that fails it never
  reaches the log.
- **Nothing goes to the watch without the athlete's yes** (2.3).
- **The gym-watch key is never asked for, printed or written** anywhere in
  the data folder.
- Dates come from `stats.mjs today` and the result itself, never memory.
