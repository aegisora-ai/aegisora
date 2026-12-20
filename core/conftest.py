"""Make `pytest core/` work from the repository root.

`core/` is a package, so pytest puts the repository root on sys.path and
`from core.main import app` resolves. Tests that import the modules
directly (`from interceptor import ...`) also need `core/` itself.
"""

import sys
from pathlib import Path

CORE_DIR = str(Path(__file__).resolve().parent)

if CORE_DIR not in sys.path:
    sys.path.insert(0, CORE_DIR)
