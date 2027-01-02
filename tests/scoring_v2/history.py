"""Exercise a synthetic archive across real Studio/TDB processes without starting a server."""
from contextlib import ExitStack, closing
from copy import deepcopy
from hashlib import sha256
import json
import shutil
import sqlite3
from unittest.mock import Mock, patch

import backend_upgrade_recovery as fixture
from unittest import TestCase
from trialdesignbench import scoring

from backend.paper.execution import PaperExecution


def _db(root):
    return root / "state" / "studio.sqlite3"


def _load(root):
    return json.loads((root / "baseline.json").read_text("utf-8"))


def _hash(path):
    return sha256(path.read_bytes()).hexdigest()


def _grade(root, sample, order):
    launcher = Mock()
    runner = PaperExecution(root, launcher)
    key = sample["replay"]["id"]
    assert runner.status("version", key) == sample["replay"]
    outcome = runner.grade("version", key, sample["reply"], confirm=True)
    score = outcome["score"]
    assert score["requestHash"] == sample["reply"]["requestHash"]
    assert score["mean"] == 1 and score["version"] == "1"
    assert [c["criterionId"] for c in score["criteria"]] == order
    launcher.assert_not_called()
    return outcome


def _comparisons(work):
    """Only the 1.7.3 writer runs the mock provider and simulated R execution."""
    from backend_paper_comparison import FREEZE, ITEM, PaperComparisonAPI
    from backend_paper_feedback import PaperFeedback

    cases = PaperComparisonAPI(), PaperFeedback()
    for case, name in zip(cases, ("screen", "r-feedback"), strict=True):
        folder = work / name
        try:
            case.setUp()
            if name == "screen":
                for stage in ("answer", "judge"):
                    case.run_preview(dict(stage=stage, ids=[ITEM]))
                plan = case.lock()
                for stage in ("screen_answer", "screen_judge"):
                    case.run_preview(dict(stage=stage, ids=[ITEM], screenId=plan))
                grade = case.view()["reviews"][ITEM]["grade"]["receipt"]["id"]
                case.post("/decision", dict(itemId=ITEM, owner="Reviewer", note="Review", gradeId=grade))
                case.post("/freeze", FREEZE)
                views = {case.base: case.view()}
                entries = views[case.base]["screens"][ITEM]["entries"]
                assert [entry["score"] for entry in entries] == [.75, .25]
            else:
                case.replayed()
                for stage in ("r_feedback", "r_compare"):
                    case.send(case.url, case.preview(stage), stage=stage)
                case.freeze_paper()
                views = {path: case.get(path) for path in (case.paper, case.url)}
                before, after = views[case.url]["comparison"]["scores"]
                assert before < after == 1
            shutil.copytree(case.client.app.state.papers.db.path.parent, folder / "state")
            (folder / "expected.json").write_text(json.dumps(views), encoding="utf-8")
        finally:
            case.doCleanups()


def _read_comparisons(work):
    for name in ("screen", "r-feedback"):
        folder = work / name
        expected = json.loads((folder / "expected.json").read_text("utf-8"))
        before = _hash(_db(folder))
        api = fixture.open_paper(folder)
        try:
            with (patch("backend.paper.api.grade_summary", side_effect=AssertionError),
                  patch("backend.paper.screen.screen_models", side_effect=AssertionError),
                  patch("backend.paper.r_feedback.grade_summary", side_effect=AssertionError),
                  patch("trialdesignbench.scoring.score_question", side_effect=AssertionError)):
                for path, view in expected.items():
                    assert api.get(path) == view
                assert not api.sent
        finally:
            api.doCleanups()
        assert _hash(_db(folder)) == before


def seed(work, revision):
    root = work / "original"
    root.mkdir()
    fixture.write_baseline(root)
    sample = _load(root)
    version = sample["version"]
    api = fixture.open_paper(root)
    try:
        frozen = sample["frozen"]
        source = frozen["scoreHistory"]
        policy = source["original"]["policy"]
        assert policy["scoringVersion"] == policy["schemaVersion"] == "1"
        assert policy["packageVersion"] == "1.7.3" and policy["revision"] == revision
        assert frozen["score"]["mean"] == .875 and api.view(version) == frozen

        # Seed a separate unfrozen draft so the candidate must also guard new freezes.
        items = deepcopy(frozen["edition"]["items"])
        items[0]["criteria"][1]["importance"] = "High"
        sample["draft"] = api.revise(version, items)
        assert api.view(sample["draft"])["score"]["mean"] == .75
        for invalid in (-1, 0):
            with patch.dict(scoring.DEFAULT_WEIGHTS, High=invalid):
                rejected = api.post(f"/{version}/recompute", dict(
                    owner="Synthetic reviewer", sourceHash=source["sourceHash"], confirm=True), 409)
                assert "Invalid criterion weights" in rejected["detail"]
                assert api.view(version) == frozen
        # This change is test-only. It creates a second v1 result, never a v2 score.
        with patch.dict(scoring.DEFAULT_WEIGHTS, High=1):
            assert api.view(version) == frozen
            result = api.post(f"/{version}/recompute", dict(
                owner="Synthetic reviewer", sourceHash=source["sourceHash"], confirm=True))
        assert result["mean"] == .75
        updated = api.view(version)
        assert updated["scoreHistory"]["recomputations"] == [result]
        assert updated["scoreHistory"]["original"] == source["original"]
        assert updated["score"] == frozen["score"]
        assert not api.sent
        sample["frozen"] = updated
        (root / "baseline.json").write_text(json.dumps(sample), encoding="utf-8")
    finally:
        api.doCleanups()

    # No path to an existing workspace is accepted. All copies originate in this run.
    for name in ("candidate", "damaged", "completed"):
        shutil.copytree(root, work / name)
    with closing(sqlite3.connect(_db(work / "damaged"))) as db, db:
        db.execute("""UPDATE paper_scores SET payload=json_set(payload,'$.mean',1)
                      WHERE json_extract(payload,'$.kind')='original'""")
    completed = _grade(work / "completed", sample, ["inputs", "how", "total"])
    (work / "graded.json").write_text(json.dumps(completed), encoding="utf-8")
    _comparisons(work)
    return {"original": .875, "separateV1Calculation": .75, "invalidWeightHTTP": 409,
            "databaseSHA256": _hash(_db(root))}


def legacy(work):
    """Emulate the old manifest-only shape when a historical checkout is not supplied."""
    root = work / "legacy"
    root.mkdir()
    fixture.write_baseline(root, legacy_replay=True)
    # Remove only PR3 metadata from a disposable generated fixture, never from an input DB.
    with closing(sqlite3.connect(_db(root))) as db, db:
        db.execute("DROP TABLE paper_scores")
        db.execute("""UPDATE paper_events SET payload=json_remove(payload, '$.snapshotHash')
                      WHERE json_extract(payload,'$.type')='freeze'""")
    return {"source": "synthetic manifest-only"}


def _check_view(root, *, old=False, damaged=False):
    sample = _load(root)
    version, expected = sample["version"], sample["frozen"]
    before = _hash(_db(root))
    api = fixture.open_paper(root)
    try:
        with ExitStack() as stack:
            for target in ("backend.paper.api.grade_summary", "backend.paper.packets.score_task",
                           "backend.paper.screen.screen_models", "backend.paper.r_feedback.grade_summary",
                           "backend.paper.provenance.grade_summary", "backend.paper.provenance.policy",
                           "trialdesignbench.scoring.score_question", "backend.paper.api.mark_key"):
                stack.enter_context(patch(target, side_effect=AssertionError("implicit scoring: " + target)))
            if damaged:
                assert api.client.get("/api/papers/" + version).status_code == 409
            else:
                view = api.view(version)
                assert api.view(version) == view
                assert view["edition"] == expected["edition"]
                for q, row in expected["reviews"].items():
                    for role in ("answer", "grade"):
                        assert view["reviews"][q][role] == row[role]
                if old:
                    assert view["score"] is None and view["scoreHistory"]["status"] == "legacy"
                    assert "original" not in view["scoreHistory"]
                    assert all("score" not in row for row in view["reviews"].values())
                else:
                    assert view == expected  # Includes events, weights, rubric/receipt hashes and both results.
        if scoring.SCORING_VERSION == "2":
            source = expected["scoreHistory"]["sourceHash"] if damaged else view["scoreHistory"]["sourceHash"]
            rejected = api.post(f"/{version}/recompute", dict(
                owner="Synthetic reviewer", sourceHash=source, confirm=True), 409)
            if not damaged:
                assert "original scoring environment" in rejected["detail"]
            if not (old or damaged):
                rejected = api.post(f"/{sample['draft']}/freeze", fixture.papers.SEAL, 409)
                assert "original scoring environment" in rejected["detail"]
                draft = api.client.get("/api/papers/" + sample["draft"])
                assert draft.status_code == 409 and "original scoring environment" in draft.text
        assert not api.sent
    finally:
        api.doCleanups()
    assert before == _hash(_db(root)), "archive bytes changed"


def _new_candidate(root):
    """Only a newly created opt-in edition may acquire a v2 score."""
    papers = fixture.papers
    root.mkdir()
    protocol, _ = papers.seed(root)
    api = fixture.open_paper(root)
    try:
        api.digest = protocol
        version = api.create()
        api.trial(version, "answer", papers.IDS, 2)
        graded = api.trial(version, "judge", papers.IDS, 2)
        first = papers.IDS[0]
        api.post(f"/{version}/decision", dict(itemId=first, owner=papers.REVIEWER,
                 gradeId=graded["reviews"][first]["grade"]["receipt"]["id"], note=papers.NOTE))
        api.post(f"/{version}/freeze", papers.SEAL)
        frozen = api.view(version)
        original = frozen["scoreHistory"]["original"]
        assert frozen["edition"]["scoreChannel"] == frozen["score"]["version"] == "2"
        assert original["policy"]["scoringVersion"] == original["policy"]["schemaVersion"] == "2"
        assert original["policy"]["packageVersion"] == "1.8.0" and original["mean"] == .875
        assert original["rubricPenalty"] == 0 and all(q["penalty"] == 0 for q in original["items"])
        assert original["items"][0]["counts"]["fail"] == 1
        api.sent.clear()
        with patch.dict(scoring.DEFAULT_WEIGHTS, High=1):
            assert api.view(version) == frozen
            params = dict(papers.SEAL, sourceHash=frozen["scoreHistory"]["sourceHash"])
            separate = api.post(f"/{version}/recompute", params)
            assert separate == api.post(f"/{version}/recompute", params)
        assert separate["mean"] == .75 and separate["policy"]["scoringVersion"] == "2"
        view = api.view(version)
        assert view["scoreHistory"]["original"] == original
        assert view["scoreHistory"]["recomputations"] == [separate] and not api.sent
        (root / "expected.json").write_text(json.dumps(view), encoding="utf-8")
    finally:
        api.doCleanups()


def read_v2(work, *, pr3=False):
    root = work / "new-v2"
    expected = json.loads((root / "expected.json").read_text("utf-8"))
    version = expected["edition"]["id"]
    before = _hash(_db(root))
    api = fixture.open_paper(root)
    try:
        with (patch("backend.paper.api.grade_summary", side_effect=AssertionError),
              patch("trialdesignbench.scoring.score_question", side_effect=AssertionError)):
            view = api.view(version)
        if pr3:
            # The prior reader does not project the new task loss field. The DB retains it.
            h = expected["scoreHistory"]
            for entry in [h["original"], *h["recomputations"]]:
                assert entry.pop("rubricPenalty") == 0
        assert view == expected and not api.sent
        if not pr3 and scoring.SCORING_VERSION == "1":
            api.post(f"/{version}/recompute", dict(fixture.papers.SEAL,
                     sourceHash=view["scoreHistory"]["sourceHash"]), 409)
    finally:
        api.doCleanups()
    assert before == _hash(_db(root))
    return dict(original=.875, separate=.75, version="2", unchanged=True)


def candidate(work):
    if not (work / "new-v2").exists():
        _new_candidate(work / "new-v2")
    fresh = read_v2(work)
    root = work / "candidate"
    _read_comparisons(work)
    _check_view(root)
    _check_view(work / "legacy", old=True)
    _check_view(work / "damaged", damaged=True)
    sample = _load(root)
    saved = sample["replay"]
    key = saved["id"]
    launcher = Mock()
    completed = json.loads((work / "graded.json").read_text("utf-8"))
    with patch("backend.paper.execution.judge_packet", side_effect=AssertionError):
        assert PaperExecution(work / "completed", launcher).status("version", key) == completed
    runner = PaperExecution(root, launcher)
    original = {k: v for k, v in saved.items() if k != "packet"}
    with patch("backend.paper.execution.judge_packet", side_effect=AssertionError):
        assert runner.history("version") == [original]
        with TestCase().assertRaisesRegex(ValueError, "scoring v1"):
            runner.status("version", key)
        with TestCase().assertRaisesRegex(ValueError, "scoring v1"):
            runner.grade("version", key, sample["reply"], confirm=True)
        assert runner.history("version") == [original]
    assert _hash(_db(root)) == _hash(_db(work / "original"))
    launcher.assert_not_called()
    return dict(frozenViewIdentical=True, original=.875, separateV1Calculation=.75, legacyOriginal=None,
                dbByteIdentical=True, automaticScoreCalls=0, externalModelCalls=0,
                recomputeHTTP=409, freezeHTTP=409, corruptSnapshotHTTP=409, draftHTTP=409, newV2=fresh,
                savedV1ReplayIdentical=True, savedComparisonsIdentical=True, savedRFeedbackIdentical=True,
                oldReplyRejected=True, pendingUnchanged=True,
                blockers=["new_harbor_judgments_require_v1"])


def rollback(work):
    _read_comparisons(work)
    for name in ("candidate", "original", "legacy"):
        root = work / name
        _check_view(root, old=name == "legacy")
        # Import the saved reply into another copy so the backup itself stays pristine.
        copy = shutil.copytree(root, work / ("restored-" + name))
        _grade(copy, _load(copy), ["inputs", "total", "how"] if name == "legacy" else ["inputs", "how", "total"])
    return dict(restored=True, pendingV1ReplyAccepted=True, bothCriterionOrders=True, v2Archive=read_v2(work),
                databaseSHA256=_hash(_db(work / "original")))
