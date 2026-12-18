"""Rebuild the static dashboard into site/ (served by GitHub Pages)."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
from powermon.site import build  # noqa: E402

if __name__ == "__main__":
    for page in build():
        print("wrote site/" + page)
