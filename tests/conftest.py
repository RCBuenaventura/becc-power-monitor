import os
import sys
import tempfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
_tmp = tempfile.mkdtemp(prefix="powermon-test-")
os.environ["POWERMON_DATA"] = str(Path(_tmp) / "data")
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "tests"))


@pytest.fixture(scope="session")
def december_store():
    from powermon import store
    from fixture_store import load_into_store

    load_into_store(store)
    return store
