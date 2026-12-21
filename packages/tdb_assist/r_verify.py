"""Recompute reviewer-specified design targets with trusted R routines, never supplied code."""
from __future__ import annotations

import argparse
from hashlib import sha256
from importlib.resources import files
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

from .wire import Record
from pydantic import Field

_GS = "alpha timing spending_time spending look"
_LF = _GS + " power hr ratio median_control_months dropout_per_year accrual_months followup_months n_total"
# The second column defines the *entire* numeric interface to R. No user text,
# file paths, reference values or tolerances enter the calculation process.
_METHODS = {
    "alpha_sum": ("probability", "alphas"),
    "hsd_alpha": ("probability", "alpha fraction gamma"),
    "nominal_p": ("probability", "z"),
    "hr_bound": ("HR", "z events margin ratio"),
    "schoenfeld_events": ("events", "alpha power hr margin ratio"),
    "schoenfeld_events_ceiling": ("events", "alpha power hr margin ratio"),
    "schoenfeld_power": ("probability", "alpha events hr margin ratio"),
    "expected_events": ("events", "n_per_arm median_control_months hr dropout_per_year "
                        "accrual_months analysis_months prevalence"),
    "gs_z": ("Z", _GS),
    "gs_p": ("probability", _GS),
    "gs_alpha": ("probability", _GS),
    "gs_hr_bound": ("HR", _GS + " events margin ratio"),
    "gs_power": ("probability", _GS + " events hr margin ratio"),
    "gs_events": ("events", _GS + " power hr margin ratio"),
    "lf_events": ("events", _LF),
    "lf_subjects": ("subjects", _LF),
    "lf_months": ("months", _LF),
}
_SPENDING = ("hsd", "ldof", "ldpocock")
_TAG = re.compile(r"\d+\.\d+(?:[.-]\d+)*")


class _Check(Record):
    id: str = Field(min_length=1, max_length=160, pattern=r"\S")
    method: str
    inputs: dict
    source: str = Field(min_length=1, max_length=1024, pattern=r"\S")
    expected: float = Field(allow_inf_nan=False)
    tolerance: float = Field(ge=0, allow_inf_nan=False)
    unit: str


def _require(condition, message="Invalid R check or report."):
    if not condition:
        raise ValueError(message)


def _number(x):
    return type(x) in (int, float) and abs(x) <= 1e15


def _check(raw):
    c = _Check.model_validate(raw)
    _require(c.method in _METHODS, "Unknown verification method.")
    unit, fields = _METHODS[c.method]
    values = c.inputs
    required = set(fields.split())
    if values.get("spending") == "hsd":
        required.add("gamma")
    _require(c.unit == unit and set(values) == required, "Check the method's units and input keys.")
    _require(_number(c.expected) and _number(c.tolerance))
    if unit == "probability":
        _require(0 <= c.expected <= 1 and c.tolerance <= 1, "Use probability units from 0 to 1.")
    elif unit != "Z":
        _require(c.expected >= 0)
    if c.method == "schoenfeld_events_ceiling":
        _require(c.expected.is_integer(), "Enter a whole event count for the ceiling check.")
    for key, v in values.items():
        if key == "spending":
            _require(v in _SPENDING, "Unsupported spending family.")
        elif key in ("timing", "spending_time", "alphas"):
            _require(type(v) is list and 1 <= len(v) <= 64 and all(_number(x) and 0 <= x <= 1 for x in v))
            if key != "alphas":
                _require(2 <= len(v) <= 10 and v[-1] == 1 and v[0] > 0
                         and all(x < y for x, y in zip(v, v[1:])),
                         "Use 2–10 strictly increasing positive cumulative fractions ending in 1.")
        else:
            _require(_number(v), "Provide finite numeric inputs.")
            if key == "alpha":
                _require(0 < v < 0.5, "Use a one-sided alpha below 0.5.")
            elif key == "power":
                _require(0.5 < v < 1, "Specify power as a fraction above 0.5 and below 1.")
            elif key == "dropout_per_year":
                _require(0 <= v < 1)
            elif key in ("fraction", "prevalence"):
                _require(0 <= v <= 1)
            elif key in ("z", "gamma"):
                _require(abs(v) <= 50)
            else:
                _require(v > 0)
    if "timing" in values:
        k = len(values["timing"])
        _require(len(values["spending_time"]) == k and type(values["look"]) is int
                 and 1 <= values["look"] <= k, "Specify both clocks and a valid one-based look.")
    if "hr" in values and c.method != "expected_events":
        _require(values["hr"] < values.get("margin", 1), "Use an alternative HR below the null HR.")
    return c.model_dump()


def _checks(items):
    _require(type(items) is list and 1 <= len(items) <= 64, "Provide 1–64 R checks.")
    rows = [_check(x) for x in items]
    _require(len(set(row["id"] for row in rows)) == len(rows), "Check IDs must be distinct.")
    return rows


def _script():
    return files(__package__).joinpath("r_checks.R").read_bytes().replace(b"\r\n", b"\n")


def _line(row):
    def encode(v):
        if type(v) is list:
            return ",".join(map(str, v))
        if type(v) is str:
            return str(_SPENDING.index(v) + 1)
        return str(v)

    return "\t".join([row["method"]] + [k + "=" + encode(v) for k, v in row["inputs"].items()])


def _report(rows, values, version, gs, script):
    _require(isinstance(version, str) and _TAG.fullmatch(version))
    if any(r["method"].startswith(("gs_", "lf_")) for r in rows):
        _require(isinstance(gs, str) and _TAG.fullmatch(gs))
    else:
        _require(gs is None)
    results = []
    for row, actual in zip(rows, values, strict=True):
        _require(_number(actual) and math.isfinite(actual))
        diff = actual - row["expected"]
        results.append(dict(row, actual=actual, difference=diff, passed=abs(diff) <= row["tolerance"]))
    payload = json.dumps(rows, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    return dict(passed=all(r["passed"] for r in results), checks=results,
                r_version=version, gs_design_version=gs,
                script_sha256=sha256(script).hexdigest(), input_sha256=sha256(payload).hexdigest())


def validate_report(report: dict) -> dict:
    """Verify internal consistency and the bundled script hash. Rerun for provenance."""
    _require(type(report) is dict and type(report.get("checks")) is list)
    observed = report["checks"]
    _require(1 <= len(observed) <= 64)
    for item in observed:
        _require(type(item) is dict and type(item.get("passed")) is bool and _number(item.get("actual"))
                 and type(item.get("difference")) in (int, float))
    rows = _checks([{k: v for k, v in row.items() if k in _Check.model_fields} for row in observed])
    rebuilt = _report(rows, [x["actual"] for x in observed], report.get("r_version"),
                      report.get("gs_design_version"), _script())
    _require(type(report.get("passed")) is bool and report == rebuilt, "Inconsistent R report.")
    return rebuilt


def verify_r(checks: list[dict]) -> dict:
    """Run the package's fixed R script once on a validated batch of numerical inputs."""
    rows = _checks(checks)
    data = "\n".join(map(_line, rows)) + "\n"
    executable = shutil.which("Rscript")
    if not executable:
        raise RuntimeError("Install R and make Rscript available on PATH.")
    script = _script()
    allowed = {"PATH", "SYSTEMROOT", "WINDIR", "USERPROFILE", "HOME", "LOCALAPPDATA",
               "APPDATA", "R_LIBS", "R_LIBS_USER", "R_LIBS_SITE", "COMSPEC", "OS",
               "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "HOMEDRIVE", "HOMEPATH",
               "USERNAME", "PROGRAMFILES", "PROGRAMDATA", "COMPUTERNAME"}
    with TemporaryDirectory(prefix="tdb-r-") as folder:
        Path(folder, "checks.R").write_bytes(script)
        env = {k: v for k, v in os.environ.items() if k.upper() in allowed}
        env.update(TMP=folder, TEMP=folder, TMPDIR=folder, LC_ALL="C")
        try:
            proc = subprocess.run(
                [str(Path(executable).resolve()), "--vanilla", "checks.R"], input=data,
                cwd=folder, env=env, capture_output=True, encoding="ascii", errors="replace",
                timeout=60, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise RuntimeError("R could not finish the checks within 60 seconds.") from exc
    if proc.returncode == 42:
        raise RuntimeError("The requested sequential methods need the R package gsDesign.")
    if proc.returncode:
        raise RuntimeError("R could not reproduce these inputs. Check the method and assumptions.")
    try:
        header, *lines = proc.stdout.splitlines()
        version, gs = header.split("\t")
        return _report(rows, [float(x) for x in lines], version, None if gs == "-" else gs, script)
    except ValueError as exc:
        raise RuntimeError("Unexpected or non-finite R output. No verification was recorded.") from exc


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path, help="JSON array of private numerical checks")
    args = parser.parse_args()
    try:
        with args.file.open("rb") as handle:
            raw = handle.read(1_048_577)
        _require(len(raw) <= 1_048_576, "Input exceeds 1 MiB.")
        report = verify_r(json.loads(raw))
    except (ValueError, OSError, RuntimeError) as exc:
        parser.error(str(exc))
    print(json.dumps(report, indent=2, allow_nan=False))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
