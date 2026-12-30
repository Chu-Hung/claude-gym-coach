# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A Claude Code plugin (`coach`), a strength coach that keeps an athlete's data as markdown in a folder the user owns, separate from this repo. This copy is a fork of `nikitavovch/claude-gym-coach` that adds the gym-watch integration with `Chu-Hung/gym-watch`.

## Commands

No dependencies, no build, no `package.json`. Node 20 or newer.

```bash
node --test                                                   # whole suite
node --test tests/calc.test.mjs                               # one file
node --test --test-name-pattern="<name>" tests/cli.test.mjs   # one test
node scripts/stats.mjs help                                   # the CLI the skills drive
node scripts/stats.mjs brief --dir tests/fixtures/gym
node scripts/dev/build-exercise-tables.mjs                    # after editing knowledge/exercises.md
```

CI runs `node --test` on Linux, macOS and Windows with Node 20 and 24, and checks that `plugin.json` and `marketplace.json` agree on the version.

## Architecture

- `skills/*/SKILL.md` are the `/coach:*` commands, written as step-by-step procedures. `agents/*.md` are specialists (planner, analyst, four programme designers, technique, nutrition). `hooks/session-start.mjs` injects the persona, gym and roster when a session starts inside a coach data folder.
- `scripts/stats.mjs` is the only entry point to the code in `scripts/lib/`: `parse-sets` / `parse-log` (the log format), `data` (folder loading), `calc`, `gym` (plate rounding), `commands`, `format` (text output), `watch` (gym-watch).
- `knowledge/exercises.md` is the single source of exercises; `templates/*/exercises.md` are generated from it, never edited by hand.
- gym-watch: `.mcp.json` declares the MCP server (`GYM_WATCH_URL`, `GYM_WATCH_ADMIN_KEY`), `skills/watch` is the procedure, `scripts/lib/watch.mjs` picks the log file a result goes into and checks plan JSON. The plan and result formats are defined in the gym-watch repo (`contract/`, SDD §11), so a format change spans both repos.

## Rules (from CONTRIBUTING.md)

- **Numbers in code, judgement in prompts.** A skill or agent never derives a figure an athlete sees; add it to the CLI with a test first.
- Changes to `scripts/`, `hooks/` or a skill's rules start with a failing test.
- Dates come from `stats.mjs today`, never from memory or `date`.
- The session hook must exit 0 whatever happens and stay silent outside a coach folder.
- Worked examples in skills must parse (`tests/skill-examples.test.mjs`); change them with the format.
- Safety boundaries (`hooks/persona.md`, `knowledge/safety.md`, `agents/nutrition.md`) are deliberate: changing one is a decision to argue in the PR.
- Coaching claims in `agents/` and `knowledge/` carry a marker: sourced, expert default or contested.
- Fixtures and examples use the invented athletes Danila and Vera; never commit real training data.
- Add a line to `CHANGELOG.md` under `## [Unreleased]`.
- Skills, agents and comments are in English; anything said to an athlete is in their language.
