"""Sandbox entrypoint for predicted-crypto-week-02.

Copies PREDICTED.json (the bind-by-receipt file linking this entry to the
fresh predicted.gg agent) to /output/PREDICTED.json. Runs offline with no
secrets; the live bot is bot.mjs, executed outside the sandbox.
"""

import shutil
from pathlib import Path


def main() -> None:
    source = Path(__file__).resolve().parent / "PREDICTED.json"
    target = Path("/output/PREDICTED.json")
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)


if __name__ == "__main__":
    main()
