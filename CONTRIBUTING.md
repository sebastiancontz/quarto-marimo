# Contributing to quarto-marimo

The repository contains an installable Quarto extension, its TypeScript build
sources, and a standalone documentation site that consumes the local extension.

## Setup

Install [Pixi](https://pixi.sh) 0.68 or newer, then create the development
environment:

```bash
pixi install --locked
pixi run setup
```

The setup task installs the repository's pinned Quarto release. Pixi provides
Python, marimo, Deno, Pandoc, Ruff, mypy, and pytest.

## Commands

| Command | Result |
| --- | --- |
| `pixi run build` | Build and stage the versioned engine, browser, and style artifacts |
| `pixi run test` | Run the TypeScript and Python test suites |
| `pixi run test-browser` | Render the Reveal.js presentation and exercise the demos in Chromium |
| `pixi run lint` | Run Python and TypeScript linting and type checks |
| `pixi run render` | Install the local extension into `docs` and render the site |
| `pixi run serve` | Install the local extension into `docs` and start Quarto preview |
| `make clean` | Delete generated artifacts, caches, and rendered documentation |

Format Python and TypeScript source with:

```bash
pixi run ruff format
pixi run deno fmt deno.json src tests
```

## Repository structure

```text
quarto-marimo/
├── _extensions/marimo/          # Installable Quarto extension
│   ├── _extension.yml
│   ├── marimo-engine.js          # Stable release loader
│   └── python/                   # Shipped Python runtime
│       ├── command.py            # Resolve dependencies into uv arguments
│       ├── extract.py            # Compiler subprocess entry point
│       └── quarto_marimo/
│           ├── authoring.py      # Normalize Quarto cells and options
│           ├── cli.py            # Parse and compile one document
│           ├── compiler.py       # Vendored marimo page compiler
│           ├── document.py       # Collect one page compilation request
│           ├── protocol.py       # Page protocol models and validation
│           └── static.py         # Project output into Quarto records
├── src/
│   ├── engine/                   # Quarto engine source
│   ├── browser/                  # Quarto browser adapter
│   └── island-element.ts         # Shared element-name contract
├── docs/                         # Quarto documentation project
├── tests/
│   ├── engine/
│   ├── browser/
│   ├── e2e/                      # Playwright tests for cuadrados.qmd
│   └── python/
├── types/quarto-types.d.ts       # Vendored Quarto engine types
├── scripts/                      # Build and release automation
└── dist/                         # Generated release artifacts
```

`_extensions/marimo/python/quarto_marimo/compiler.py` matches mdx-marimo's
[`packages/islands-compiler/compiler.py`](https://github.com/marimo-team/mdx-marimo/blob/main/packages/islands-compiler/compiler.py).
Quarto-specific collection, process execution, Pandoc projection, and browser
registration surround that compiler.

The stable loader resolves the version from `_extension.yml`. `make build`
writes versioned artifacts to `dist` and stages an ignored local cache under
`_extensions/marimo`. Tagged builds publish the same three artifacts to the
matching GitHub release.

## Browser tests

Run `pixi run test-browser` for the full Chromium suite. It installs Chromium,
builds the extension, renders `cuadrados.qmd` and serves a local copy of the
site on a free loopback port. Initial loading needs network access for marimo,
Python packages and chart libraries. On Linux, install missing system libraries
with `pixi run python -m playwright install-deps chromium`.

To reuse one build across computers, run `pixi run render-demo` on macOS.
Copy the entire `_site/demo-site/` tree into the same path in the test
checkout. Run `pixi run test-site` with `DEMO_BROWSER=chrome` or
`DEMO_BROWSER=msedge`. Install the named browser first. Windows only needs
the generated files to present a class. The test runner needs Pixi as well.

The local site follows the course path
`/quarto-marimo/ediciones/2026/clases/cuadrados.html`. To test an authorized
deployment of this exact deck, set `DEMO_URL` to its full HTML URL without
a slide fragment and run `pixi run test-site`. Tests control the browser
network, including simulated failures. They do not change the remote site.

The suite measures the first slider response separately from loading all
12 demos. It checks all interactions twice, with network access and with the
browser offline from the cover slide after startup. It also tests recovery
from missing Vega scripts and checks normal and expanded views at 1280×720,
1366×768 and 1920×1080.

Use `DEMO_RUNS=3` for three pairs of fresh and reused browser caches.
Inspect milliseconds, medians, worst times and target results in
`test-results/performance.json`. Set `DEMO_STRICT_PERF=1` for release checks
on a representative connection. Ordinary CI reports timing misses separately
from functional failures. A missed target needs investigation before promotion.

CI renders once on macOS and tests Chrome there and Chrome and Edge on Windows.
Screenshots, timings and failure traces are retained for seven days. For example,
open a failed offline interaction with
`pixi run python -m playwright show-trace test-results/offline/deck.zip`.

### Interaction latency

After `pixi run render-demo`, run `DEMO_BROWSER=chrome pixi run test-latency`
on macOS with Chrome installed. Use `pixi run install-browser` and omit
`DEMO_BROWSER` for bundled Chromium. The benchmark reuses the same site,
browser selection and optional `DEMO_URL` as the functional tests. It runs
separately to avoid trace overhead.

The benchmark waits on the cover until the deck reports ready. It measures
one first interaction per demo, then 20 additional samples by default
(`DEMO_SAMPLES`). In `test-results/latency.json`, all times are milliseconds.
The median, nearest-rank p95 and maximum exclude the first interaction.
The clock starts at the browser input event, after opening a menu or dragging
a zoom rectangle. The probe records the frame that detects the expected
output and the next frame after a paint opportunity. The latter is a proxy
for visual latency. The first switch sample also records time until the
square's width changes by at least one CSS pixel. No projector delay is measured.

### Motion and continuous drags

After rendering the demo, run `DEMO_BROWSER=chrome pixi run test-motion`.
Use the same browser options as for interaction latency. Leave the machine
idle during the run. The test waits for readiness on the cover and samples
one full animation cycle at 1366 × 768. In `test-results/motion.json`,
`first_pixel_ms` measures the first one-pixel width change after the click.
Frame intervals measure requestAnimationFrame cadence, including the
intentional hold at maximum scale. They cannot confirm physical display FPS.

Each slider handle travels in both directions three times per speed
(`DEMO_SWEEPS`). Playwright sends 60 or 18 mouse moves per drag with the
button held down. Compare actual durations across machines. The probe
records distinct thumb values, matches the corresponding SVG states and
uses the following frame as a proxy for visual response. Compare the
response count with the input count since intermediate values may be
skipped. The final value must match on every drag.

### Profiling slider latency

Run `DEMO_BROWSER=chrome pixi run test-pipeline` after `pixi run render-demo`.
This diagnostic assumes the reference marimo runtime and the example deck.
It temporarily instruments the browser's worker messages and Pyodide's
`DefaultExecutor` in a disposable page. It does not change the published app.
If marimo changes its message format or executor, review the probes before
interpreting results. The test requires one round trip per thumb change.

Each handle makes four round trips of 60 mouse moves per direction. Only
the middle two bypass Reveal readiness observer callbacks, after loading.
Compare `normal` and `bypass` in `test-results/pipeline.json`. Observer time
overlaps other stages. Disabling callbacks is a diagnostic control and
would prevent error detection in production.

The first ten stages in `mean_ms` partition the old visual latency estimate.
Worker and page clocks are aligned using their performance time origins.
Transport includes event dispatch and queueing. The cell timer covers the
executor call. Other worker activity includes scheduling and formatting.
`input_to_dom` ends when a mutation observer sees the updated SVG label.
`total` also includes waiting for the next sample and one additional frame.
Neither measures physical display latency. Compare the number of matched
states with the number of changes before interpreting averages.

### Updating the reference version

Check the [latest stable marimo release](https://github.com/marimo-team/marimo/releases/latest).
On a candidate branch, align the development and Pixi pins in `pyproject.toml`,
`cuadrados.qmd`, the CI matrix and README. Refresh `pixi.lock` and `uv.lock`.
Keep the 0.23.16 compatibility job. Run the full gate, inspect both browser
platforms and validate a published test deck before promoting the candidate.

## Pull requests

Run the full local gate before requesting review:

```bash
pixi run lint
pixi run test
pixi run test-browser
pixi run render
```

## Releases

From a clean `main` checkout, run:

```bash
./scripts/release.sh patch
# or
./scripts/release.sh minor
```

The script validates the repository, updates `_extension.yml` and the Python
package version, and creates the release commit. It prompts before pushing the
commit or creating and pushing the tag. The publish workflow builds and
attaches the versioned engine, browser, and style artifacts.
