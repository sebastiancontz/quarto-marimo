"""Timing hooks injected only into the disposable Pyodide worker by Playwright."""

from js import performance
from marimo._runtime.executor.executor import DefaultExecutor

_sync = DefaultExecutor.execute_cell
_async = DefaultExecutor.execute_cell_async


def _timed_sync(*args: object, **kwargs: object):
    performance.mark("cell-start")
    try:
        return _sync(*args, **kwargs)
    finally:
        performance.mark("cell-end")


async def _timed_async(*args: object, **kwargs: object):
    performance.mark("cell-start")
    try:
        return await _async(*args, **kwargs)
    finally:
        performance.mark("cell-end")


DefaultExecutor.execute_cell = _timed_sync
DefaultExecutor.execute_cell_async = _timed_async
