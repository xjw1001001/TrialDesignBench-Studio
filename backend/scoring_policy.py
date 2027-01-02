"""Resolve only installed and verified scoring engines. Archive reads bypass this module."""
from __future__ import annotations

from collections.abc import Mapping
from functools import lru_cache
from importlib import metadata
import json
from math import isfinite
import os
from pathlib import Path
import sys

V1_VERSION = "1.7.3"
V1_REVISION = "9363ac36aadb6b91d6eecedf87c7194797f3c4e2"
V2_VERSION = "1.8.0"
V2_REVISION = "1e44f0a024c29d842b143dec7ae5442df983d52f"
# Studio caps a score request at 500 rows. Leave room for floating-point summation.
MAX_WEIGHT = sys.float_info.max / 501
_LEVELS = ("High", "Medium", "Low")
_UNSUPPORTED = "Unverified TrialDesignBench scorer. Use the pinned environment to calculate new scores."


@lru_cache(maxsize=4)
def _installed(module_file, version, revision):
    """Check PEP 610 provenance once per imported package, never cache weights or opt-in."""
    try:
        dist = metadata.distribution("trialdesignbench")
        source = json.loads(dist.read_text("direct_url.json") or "{}")
        vcs = source.get("vcs_info", {})
        if (version == dist.version and Path(module_file).resolve() ==
                Path(dist.locate_file("trialdesignbench/__init__.py")).resolve()
                and source.get("url") == "https://github.com/BBSW-org/TrialDesignBench.git"
                and vcs.get("vcs") == "git" and vcs.get("commit_id") == revision):
            return
    except (metadata.PackageNotFoundError, OSError, ValueError, AttributeError, TypeError):
        pass
    raise ValueError(_UNSUPPORTED)


def channel():
    flag = os.environ.get("STUDIO_SCORING_V2", "0")
    if flag not in ("0", "1"):
        raise ValueError("STUDIO_SCORING_V2 must be 0 or 1.")
    return "2" if flag == "1" else "1"


def resolve(config=None):
    """Return one native policy for this process. Never select a scorer from a request."""
    try:
        import trialdesignbench as tdb
        from trialdesignbench.schema import SCHEMA_VERSION
        from trialdesignbench.scoring import SCORING_VERSION, ScoringConfig
    except ImportError as exc:
        raise RuntimeError("Install the pinned TrialDesignBench package and check PYTHONPATH.") from exc

    target = channel()
    package = getattr(tdb, "__version__", None)
    expected, revision = (V2_VERSION, V2_REVISION) if target == "2" else (V1_VERSION, V1_REVISION)
    config = ScoringConfig() if config is None else config
    if (package != expected or not isinstance(config, ScoringConfig)
            or not (target == config.version == SCORING_VERSION == SCHEMA_VERSION)):
        raise ValueError(_UNSUPPORTED)
    _installed(getattr(tdb, "__file__", None), package, revision)
    raw = config.weights
    if (not isinstance(raw, Mapping) or set(raw) != set(_LEVELS)
            or any(type(w) not in (int, float) or not 0 < w <= MAX_WEIGHT or not isfinite(w)
                   for w in raw.values())):
        raise ValueError("Invalid criterion weights.")
    weights = {level: float(raw[level]) for level in _LEVELS}
    # Snapshot caller-supplied mappings before any totals are calculated.
    return ScoringConfig(weights=dict(weights)), dict(
        scoringVersion=target, schemaVersion=SCHEMA_VERSION, packageVersion=package,
        revision=revision, weights=weights,
    )
