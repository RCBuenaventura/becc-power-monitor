"""Build the web app into site/ (served by GitHub Pages): copies web/ and writes site/data/*.json."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from powermon.webdata import build_site  # noqa: E402

if __name__ == "__main__":
    info = build_site()
    print(f"site/ built: {info['days']} days, {info['zones']} price zones, {info['pairs']} borders, "
          f"daily.json {info['bytes'] / 1e6:.2f} MB")
