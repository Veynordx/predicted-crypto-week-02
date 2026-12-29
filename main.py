"""Sandbox entrypoint for predicted-crypto-week-02.

This is the entry's single root entrypoint (main.py, run by python3.13;
there is deliberately no main.ts alongside it). It copies PREDICTED.json
-- the bind-by-receipt file linking this entry to the fresh predicted.gg
agent -- to /output/PREDICTED.json, and does nothing else.

Contract:
- Offline and secret-free: no network, no environment lookups, no keys.
  The live bot is bot.mjs, executed outside the sandbox on the entrant's
  own machine; this file never trades and never tags an order.
- Fail closed: a missing, unreadable, or malformed PREDICTED.json aborts
  with a clear message and a non-zero exit instead of copying a partial
  or empty bind file into /output for the grader to misread.
- Byte-preserving: the receipt is copied verbatim, never re-serialised,
  so any signature over its exact bytes stays valid.
"""

import json
import shutil
import sys
from pathlib import Path


def validate_bind_file(source: Path) -> None:
    """Refuse to publish anything but a well-formed bind receipt.

    Only the shape is checked (a non-empty JSON object); the receipt's
    contents are not interpreted here, because binding semantics belong
    to predicted.gg and make.fun, not to this sandbox shim.
    """
    if not source.is_file():
        raise SystemExit(f"main.py: bind file not found: {source}")
    try:
        parsed = json.loads(source.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise SystemExit(f"main.py: PREDICTED.json is not valid JSON: {exc}") from exc
    if not isinstance(parsed, dict) or not parsed:
        raise SystemExit("main.py: PREDICTED.json must be a non-empty JSON object")


def main() -> int:
    source = Path(__file__).resolve().parent / "PREDICTED.json"
    target = Path("/output/PREDICTED.json")
    validate_bind_file(source)
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)
    if target.stat().st_size != source.stat().st_size:
        raise SystemExit("main.py: copied PREDICTED.json size mismatch")
    return 0


if __name__ == "__main__":
    sys.exit(main())
