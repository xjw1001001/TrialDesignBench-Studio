"""Aggregate one offline candidate batch using a separately trusted producer manifest."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.report_validation import ReportRejected, checked_report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("source", type=Path, help="One Harbor job or standalone grades directory")
    parser.add_argument("--manifest", type=Path, required=True, help="Private producer manifest outside the job")
    parser.add_argument("--manifest-sha256", required=True,
                        help="Digest retained by the producer independently of the submission")
    args = parser.parse_args(argv)
    try:
        result = checked_report(args.source, args.manifest, args.manifest_sha256)
    except ReportRejected as exc:
        print(json.dumps({"rejected": exc.issues}), file=sys.stderr)
        return 2
    print(json.dumps(result, allow_nan=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
