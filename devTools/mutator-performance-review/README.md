# Mutator performance review

A review UI for classifying mutations from the append-only mutator-performance
JSONL report.

```bash
make mutator-performance-review
```

Open <http://localhost:8000>. Docker Compose starts Vite and the Hono API on
Node.js 26. Docker is the only local prerequisite. The API uses two files under
`var/`.

- `var/mutator-performance.jsonl` — the report, produced by Infection's
  `logs.mutatorPerformance` (read-only from this tool's perspective).
  Append-only: one line per observation, because repeated runs of the same
  mutation are legitimate distinct evidence.
- `var/mutator-performance-reviews.json` — a single JSON object keyed by
  mutation ID, holding the current classification for each reviewed mutation.
  Unlike the report, there is no value in keeping a history of past
  classifications, so this file is rewritten (atomically — via a temp file plus
  rename, so a crash mid-write can't corrupt it) on every change rather than
  appended to.

Both paths can be overridden with the `REPORT_PATH`/`REVIEWS_PATH` environment
variables in `docker-compose.yml`, for example to point at a different corpus
run.

## Using it

A progress bar above the sidebar ("N / M reviewed") tracks how much of the
review is done — that's the point of this tab, so it's visible there rather than
tucked away in Metrics.

1. The report loads automatically. Pick a mutation from the sidebar — search by
   mutator, file, or mutation ID (shown in the detail header, for
   cross-referencing against the raw report), or filter to
   unreviewed/reviewed/unstable. The source location in the detail header is a
   `phpstorm://` link that jumps straight to that file and line, if PhpStorm's
   protocol handler is set up on the machine the browser is running on.
2. Read the diff and the recorded observations (status, selected tests, process
   output per run, collapsed by default), then record a classification,
   rationale, proposed improvement, and uncertainty. Each option includes a
   definition.
3. Every change is saved to `var/mutator-performance-reviews.json` as soon as
   you make it (selecting a classification saves immediately; text fields save
   shortly after you stop typing). A toast in the corner shows "Saving…" while
   the request is in flight and "Saved" once it lands (fading out after a couple
   of seconds; a failed save stays up until the next attempt), so it's clear
   when it's safe to move on — there is no separate export step, and no session
   to lose by closing the tab.
4. The Metrics tab has a **Scope** selector at the top: "All mutators", or one
   mutator at a time. It re-scopes the whole tab — chips, status donut, review
   progress, and every card — so the same, single set of formulas is applied to
   a smaller population rather than computed a second way. Each option shows
   that mutator's mutation count, because that count is the sample size behind
   every rate on the page: 100% validity over 3 mutations and over 300 look
   identical on a card otherwise.
5. The Compare tab charts the same metrics one bar per mutator, so mutators can
   be read against each other rather than one at a time. Each chart is ranked by
   its own value, largest first, with ties falling back to the mutator name.
   Behind the bars, a band marks where the middle half of the mutators sit
   (P25–P75) and a line marks the median, so a bar can be read as typical or not
   rather than only as higher or lower than its neighbour. "Minimum mutations"
   drops the long tail of mutators with too little evidence to compare.
   Syntactic validity, Instability, and the three non-actionable subcategories
   chart only the mutators away from target — below 100% for the first, above 0%
   for the rest — because a wall of identical bars is not a comparison; each
   says so in its heading as well as in the count of the rest.
6. After appending a new Infection run, a plain browser reload picks it up —
   tab, search, status filter, metrics scope, and the Compare tab's minimum all
   survive it (they live in the URL query string, restored on load). There's no
   export step — no separate "reload" button either, both would just duplicate
   what a reload already does — `var/mutator-performance-reviews.json` is
   already the file to read, share, or join with the raw observations; open it
   directly.

## Development

Vite serves `index.html` and `src/client/app.ts`. It updates the browser when
you edit the HTML, CSS or client modules, including imports from `src/shared/`.
Hono handles the API routes in `src/server.ts`. Vite loads server edits on the
next request. Restart with `make mutator-performance-review` after changing
dependencies, Vite configuration, the Makefile or the Dockerfile.

The browser parses and indexes observations and computes metrics. Vitest tests
those functions directly and exercises the Hono routes against temporary files.

From the repository root, run the checks in Docker.

```bash
docker compose run --rm --build mutator-performance-review make check
```

For local development in `devTools/mutator-performance-review/`, use GNU Make,
Node.js 26.15.1 and npm 11.21.3 to match the Docker image. npm enforces engine
requirements, checks peer dependencies and blocks Git dependencies. A seven-day
cooldown applies when npm resolves new versions.

Targets that use local tools run `npm clean-install` automatically when
`node_modules` is missing or when `package.json`, `package-lock.json` or
`.npmrc` is newer than npm's installed lockfile. Use `make install` to run this
check separately.

```bash
make check
make serve
```

Run `make help` to list the main targets. Use `make cs` locally to apply
formatting. `make cs-check` checks formatting without writing files.

`make check` runs `make autoreview` followed by `make test-unit` (Vitest). The
autoreview target checks formatting, TypeScript types and Biome lint rules, then
runs `make audit`. The audit uses `npm audit --omit=dev` to check Hono, Chart.js
and their dependencies. Run `npm audit` separately to include development tools
such as Vite and its Hono plugin.

Both modes resolve relative report and review paths from the repository root.
Compose mounts `var/` for data. Mount any additional data directories you use in
`docker-compose.yml`.
