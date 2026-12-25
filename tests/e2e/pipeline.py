"""Profile the slider pipeline on the reference marimo runtime."""

import json
import re
from itertools import pairwise
from pathlib import Path
from statistics import mean

from motion import RESULTS, drag, stats
from playwright.sync_api import expect

HERE = Path(__file__).parent


def breakdown(run, delta):
    main = run["main"]
    w = run["worker"]
    changes = run["changes"]
    sent = [t for k, t, *_ in main if k == "send"]
    returned = [t for k, t, *_ in main if k == "receive"]

    def get(key):
        return [t + delta for k, t in w if k == key]

    received, start, end, reply = map(
        get, ("receive", "cell-start", "cell-end", "send")
    )
    # Each drag is monotonic. Require a single worker round trip per
    # change so coalesced or extra messages cannot shift the attribution.
    assert all(
        len(events) == len(changes)
        for events in (sent, received, start, end, reply, returned)
    )
    dispatch = {v: t for k, t, v in (row for row in main if row[0] == "pointer")}
    observed = {}
    for row in main:
        if row[0] == "svg":
            value = float(re.findall(r"[\d.]+", row[2])[run["index"]])
            if value != run["initial"]:
                observed.setdefault(value, row[1])
    output = {o["value"]: o for o in run["outputs"]}
    rows = []
    for i, c in enumerate(changes):
        key = c["value"]
        o = output.get(key)
        if not o:
            continue
        seq = [
            c["input"],
            dispatch[c["input"]],
            sent[i],
            received[i],
            start[i],
            end[i],
            reply[i],
            returned[i],
            observed[key],
            o["detected"],
            o["frame"],
        ]
        # Separate performance origins have submillisecond rounding.
        assert min(b - a for a, b in pairwise(seq)) >= -0.25, seq
        rows.append(
            [b - a for a, b in pairwise(seq)] + [seq[8] - seq[0], seq[-1] - seq[0]]
        )
    return rows


STAGES = [
    "dispatch",
    "control",
    "to_worker",
    "runtime_before",
    "cell",
    "runtime_after",
    "to_page",
    "svg_dom",
    "wait_for_sample",
    "extra_frame",
    "input_to_dom",
    "total",
]


def report(runs, delta):
    summary = {}
    for skip in [False, True]:
        batch = [r for r in runs if r["skip"] == skip]
        rows = [row for r in batch for row in breakdown(r, delta)]
        obs = [row[2] for r in batch for row in r["main"] if row[0] == "observer"]
        assert bool(obs) != skip
        entry = {
            "changes": sum(len(r["changes"]) for r in batch),
            "matched": len(rows),
            "observer_calls": len(obs),
            "observer_ms_per_change": sum(obs) / sum(len(r["changes"]) for r in batch),
            "mean_ms": dict(
                zip(STAGES, [mean(c) for c in zip(*rows, strict=True)], strict=True)
            ),
            "total_ms": stats([row[-1] for row in rows]),
        }
        summary["bypass" if skip else "normal"] = entry
    return summary


def test_pipeline(browser, url):
    page = browser.new_page(viewport={"width": 1366, "height": 768})
    page.add_init_script(path=HERE / "profile.js")
    page.goto(url, wait_until="domcontentloaded")
    badge = page.locator(".marimo-deck-progress")
    expect(badge).to_have_attribute("data-state", "ready", timeout=90000)
    expect(badge).to_be_hidden()
    worker = next(w for w in page.workers if w.evaluate("!!globalThis.pyodide"))
    worker.evaluate((HERE / "profile.js").read_text())
    worker.evaluate(
        "code=>{pyodide.runPython(code)}", (HERE / "profile_worker.py").read_text()
    )
    delta = worker.evaluate("performance.timeOrigin") - page.evaluate(
        "performance.timeOrigin"
    )
    summary = {}
    runs = []
    RESULTS.mkdir(exist_ok=True)
    try:
        for name, index, lo, hi in [
            ("patio", 0, 3, 6),
            ("curva", 0, 1, 3),
            ("comparacion", 0, 1, 3),
            ("intervalo", 1, 4, 9),
            ("intervalo", 0, 1, 8),
        ]:
            page.goto(url + "#/" + name, wait_until="commit")
            slide = page.locator(f"#{name}.present")
            expect(slide).to_be_visible()
            thumb = slide.get_by_role("slider").nth(index)
            if float(thumb.get_attribute("aria-valuenow")) != lo:
                drag(slide, index, lo, 20)
            for skip in (False, True, True, False):
                for goal in (hi, lo):
                    worker.evaluate(
                        '()=>{pipeline.length=0;performance.clearMarks("cell-start");performance.clearMarks("cell-end")}'
                    )
                    page.evaluate(
                        "skip=>{pipeline.length=0;globalThis.profiling=true;globalThis.skipReadiness=skip}",
                        skip,
                    )
                    run = drag(slide, index, goal, 60)
                    run["main"] = page.evaluate(
                        "()=>{globalThis.profiling=false;return pipeline}"
                    )
                    run["worker"] = worker.evaluate(
                        "()=>[...pipeline,...performance.getEntriesByType('mark').map(m=>[m.name,m.startTime])]"
                    )
                    run.update(name=name, index=index, skip=skip)
                    runs.append(run)
                    print(
                        name, skip, len(run["changes"]), len(run["worker"]), flush=True
                    )
            if name == "intervalo" and index == 1:
                drag(slide, index, hi, 20)
        summary = report(runs, delta)
        print(json.dumps(summary, indent=2))
    finally:
        (RESULTS / "pipeline.json").write_text(
            json.dumps(
                {
                    "summary": summary,
                    "delta": delta,
                    "runs": runs,
                    "version": browser.version,
                }
            )
        )
        page.close()
