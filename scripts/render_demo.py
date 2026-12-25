"""Build the portable Pages test tree once, without a Quarto project checkout."""

import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "_site" / "demo-site"


def main() -> None:
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        for name in ("cuadrados.qmd", "cuadrados.css"):
            shutil.copy(ROOT / name, work)
        shutil.copytree(ROOT / "_extensions", work / "_extensions")
        subprocess.run(["quarto", "render", "cuadrados.qmd"], cwd=work, check=True)
        edition = SITE / "quarto-marimo/ediciones/2026"
        slides = edition / "clases"
        slides.mkdir(parents=True, exist_ok=True)
        for name in ("cuadrados.html", "cuadrados.css", "cuadrados_files"):
            if (work / name).is_dir():
                shutil.copytree(work / name, slides / name, dirs_exist_ok=True)
            else:
                shutil.copy(work / name, slides / name)
        (edition / "index.html").write_text(
            '<!doctype html><html lang="es"><meta charset="utf-8">'
            '<link rel="icon" href="data:,"><title>Clases 2026</title>'
            '<h1>Clases 2026</h1><a href="clases/cuadrados.html">Ver</a></html>',
            encoding="utf-8",
        )


if __name__ == "__main__":
    main()
