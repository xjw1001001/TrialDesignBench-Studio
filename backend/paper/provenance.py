"""Private, append-only score records. Reading an edition never resolves a scorer."""
from __future__ import annotations

from importlib import metadata
import json
from math import isfinite
from pathlib import Path
import re
from uuid import uuid4

from . import screen
from .packets import check_rows, grade_summary, mark_key, public_key, reduced_marks
from .r_feedback import freeze_ratings
from .store import check, digest, encode, now

_INVALID = "Frozen scores could not be verified. Restore the original records before continuing."


def _revision(tdb):
    """Only attribute an installed Git revision when it owns the imported package."""
    try:
        dist = metadata.distribution("trialdesignbench")
        if Path(tdb.__file__).resolve() != Path(dist.locate_file("trialdesignbench/__init__.py")).resolve():
            return None
        info = json.loads(dist.read_text("direct_url.json") or "{}").get("vcs_info", {})
        sha = info.get("commit_id")
        if info.get("vcs") == "git" and isinstance(sha, str) and re.fullmatch("[a-f0-9]{40}", sha):
            return sha
    except (metadata.PackageNotFoundError, OSError, ValueError, AttributeError):
        pass
    return None


def policy():
    try:
        import trialdesignbench as tdb
        from trialdesignbench.schema import SCHEMA_VERSION
        from trialdesignbench.scoring import SCORING_VERSION, ScoringConfig
    except ImportError as exc:
        raise RuntimeError("Scorer unavailable.") from exc
    config = ScoringConfig()
    check(config.version == SCORING_VERSION == "1" and SCHEMA_VERSION == "1",
          "This paper adapter requires scoring and schema version 1.", 409)
    weights = {level: config.weight(level) for level in ("High", "Medium", "Low")}
    check(all(isfinite(w) and w > 0 for w in weights.values()), "Invalid criterion weights.", 409)
    package = getattr(tdb, "__version__", None)
    return config, dict(scoringVersion=config.version, schemaVersion=SCHEMA_VERSION,
                        packageVersion=package if package != "0.0.0" else None,
                        revision=_revision(tdb), weights=weights, adapter="paper.add.v1")


def _bound_reviews(v, event, results):
    """Resolve exact receipt IDs, including carried trials, without rebuilding a prompt."""
    index = {}
    for result in results:
        receipt = result["receipt"]
        key = receipt["id"]
        check(key and key not in index, _INVALID, 409)
        index[key] = result
    manifest = event["manifest"]
    check(len(manifest) == len(v["items"]) > 0, _INVALID, 409)
    reviews = {}
    for q, entry in zip(v["items"], manifest, strict=True):
        k = q["id"]
        check(k == entry["itemId"] and digest(q) == entry["revision"] and k not in reviews, _INVALID, 409)
        row = reviews[k] = {}
        for role, stage in (("answer", "answer"), ("grade", "judge")):
            result = index[entry[role]]
            receipt = result["receipt"]
            check(result["stage"] == receipt["operation"] == stage and receipt["status"] == "completed"
                  and result["key"].startswith(k + ":")
                  and result["key"].partition(":repeat-")[0].endswith(":" + receipt["requestHash"]),
                  _INVALID, 409)
            row[role] = result
        answers = row["answer"]["value"]["answers"]
        verdicts = row["grade"]["value"]["verdicts"]
        check(isinstance(answers, list) and len(answers) == 1
              and all(isinstance(answers[0][field], str) for field in ("answer", "code"))
              and isinstance(verdicts, list) and verdicts
              and all(isinstance(mark[field], str) for mark in verdicts for field in ("id", "verdict", "rationale")),
              _INVALID, 409)
        for r in results:
            if r["stage"] == "evidence_review" and r["key"].startswith(f"{k}:{entry['grade']}:"):
                row.update(finding=r["value"], findingId=r["receipt"]["id"])
    return reviews


def _binding(v, events, results):
    # Match the database's stable timestamp order even if the clock went backwards.
    ordered = sorted(events, key=lambda e: e["at"])
    # Exclude the pointer to the snapshot itself to avoid circular hashing.
    return digest([v, [{k: val for k, val in e.items() if k != "snapshotHash"} for e in ordered], results])


def _score_data(items, reviews, details, provenance):
    check(details.get("version") == provenance["scoringVersion"]
          and len(details["questions"]) == len(items) and details.get("mean") is not None,
          "The scorer did not return a complete paper.", 409)
    points = []
    for item, score in zip(items, details["questions"], strict=True):
        k = item["id"]
        row = reviews[k]
        weights = {c["id"]: provenance["weights"][c["importance"]] for c in item["criteria"]}
        points.append(dict(itemId=k, **score, weights=weights,
                           answerHash=digest(row["answer"]), gradeHash=digest(row["grade"])))
    return dict(policy=provenance, mean=details["mean"], dimensions=details["dimensions"], items=points)


def _legacy_marks(v, item, row):
    """Only reconstruct marks from the complete, ordered Add-only check contract."""
    try:
        answer, grade = row["answer"], row["grade"]
        k = item["id"]
        public = public_key(item, v["sources"], k in v["sapIds"])
        check(answer["key"].startswith(f"{k}:{public}:")
              and grade["key"].startswith(f"{k}:{mark_key(item, answer)}:"), _INVALID, 409)
        values = grade["value"]["verdicts"]
        expected = [row["id"] for _, row in check_rows(item)]
        check([row["id"] for row in values] == expected
              and all(row["verdict"] in ("pass", "fail", "unclear") for row in values),
              _INVALID, 409)
        return reduced_marks(item, grade["value"])
    except (KeyError, TypeError, ValueError):
        check(False, _INVALID, 409)


def seal(store, db, v, owner, manifest, view, results, details, config, provenance):
    event = dict(type="freeze", owner=owner, manifest=manifest)
    key, at = uuid4().hex, now()
    frozen = dict(id=key, at=at, **event)
    bound = _bound_reviews(v, frozen, v["carried"] + results)
    for k, row in bound.items():
        check(all(row[role] == view["reviews"][k][role] for role in ("answer", "grade")), _INVALID, 409)
    # Preserve the exact effective rubric, including order, split checks and Studio IDs.
    rubric = [{"itemId": q["id"], "kind": q["kind"], "criteria": q["criteria"]} for q in v["items"]]
    record = dict(id=key, edition=v["id"], kind="original", format=1, at=at, owner=owner,
                  binding=_binding(v, [*view["events"], frozen], results), rubric=rubric,
                  rubricHash=digest(rubric), manifestHash=digest(manifest),
                  marks={k: row["marks"] for k, row in view["reviews"].items()},
                  screens=view["screens"], rFeedback=freeze_ratings(v, results, config),
                  **_score_data(v["items"], view["reviews"], details, provenance))
    event["snapshotHash"] = digest(record)
    store.save_score(db, v["id"], record)
    db.execute("INSERT INTO paper_events VALUES (?,?,?,?)", (key, v["id"], at, encode(event)))


def _summary(record):
    return {k: record[k] for k in ("id", "at", "owner", "mean", "policy", "items", "dimensions")}


def restore(v, events, results, records):
    """Verify the archive before exposing any numeric value, even on a legacy edition."""
    try:
        freezes = [e for e in events if e["type"] == "freeze"]
        check(len(freezes) == 1, _INVALID, 409)
        event = freezes[0]
        reviews = _bound_reviews(v, event, v["carried"] + results)
        binding = _binding(v, events, results)
        archive = dict(status="legacy", sourceHash=binding, recomputations=[])
        score, screens = None, {}
        if "snapshotHash" in event:
            record = records[0]
            check(record["kind"] == "original" and record["format"] == 1
                  and record["id"] == event["id"] and record["at"] == event["at"]
                  and digest(record) == event["snapshotHash"] and record["binding"] == binding
                  and record["manifestHash"] == digest(event["manifest"])
                  and record["rubricHash"] == digest(record["rubric"]), _INVALID, 409)
            for item in record["items"]:
                k = item["itemId"]
                row = reviews[k]
                check(item["answerHash"] == digest(row["answer"]) and item["gradeHash"] == digest(row["grade"]),
                      _INVALID, 409)
                row.update(marks=record["marks"][k], score=item["score"])
            score = dict(version=record["policy"]["scoringVersion"], mean=record["mean"], graded=len(reviews))
            screens = record["screens"]
            archive.update(status="saved", sourceHash=event["snapshotHash"], rubricHash=record["rubricHash"],
                           manifestHash=record["manifestHash"], original=_summary(record))
            records = records[1:]
        else:
            screens = screen.screens(v, events, results, legacy=True)
        for record in records:
            check(record["kind"] == "recomputation" and record["format"] == 1
                  and record["sourceHash"] == archive["sourceHash"] and record["freezeId"] == event["id"],
                  _INVALID, 409)
            archive["recomputations"].append(_summary(record))
        return reviews, score, screens, archive
    except (KeyError, IndexError, ValueError, TypeError, AttributeError):
        check(False, _INVALID, 409)


def recompute(store, db, v, events, results, body):
    reviews, _, _, archive = restore(v, events, results, store.scores(v["id"]))
    check(body.sourceHash == archive["sourceHash"], "Reopen this edition before recomputing.", 409)
    config, provenance = policy()
    if archive["status"] == "legacy":
        # No historical score is inferred. Only the explicit POST may reduce old checks.
        for item in v["items"]:
            row = reviews[item["id"]]
            row["marks"] = _legacy_marks(v, item, row)
    details = {}
    grade_summary(v["items"], reviews, config=config, details=details)
    data = _score_data(v["items"], reviews, details, provenance)
    freeze = next(e for e in events if e["type"] == "freeze")
    key = digest([v["id"], freeze["id"], body.sourceHash, body.owner, data])
    for previous in archive["recomputations"]:
        if previous["id"] == key:
            return previous
    record = dict(id=key, edition=v["id"], kind="recomputation", format=1, at=now(), owner=body.owner,
                  freezeId=freeze["id"], sourceHash=body.sourceHash, **data)
    store.save_score(db, v["id"], record)
    return _summary(record)
