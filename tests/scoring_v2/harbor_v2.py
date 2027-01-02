"""Offline v2 matrix. Only the launcher and external verdicts are simulated."""

from contextlib import ExitStack
from copy import deepcopy
import json
from math import isclose
from unittest import TestCase
from unittest.mock import patch

from backend.harbor_service import HarborService, read, write
from backend.harbor_single import SingleService
from backend.paper.execution import PaperExecution
from backend.scoring_policy import resolve

if __package__ and "." in __package__:
    from .. import backend_harbor_service as paired
    from .. import backend_harbor_single as workflow
    from .. import backend_paper_execution as paper
else:
    import backend_harbor_service as paired
    import backend_harbor_single as workflow
    import backend_paper_execution as paper


PENALTY = dict(id="units", text="Reports a unitless six.", importance="Low",
               dimension="Calculated value", scoring="Deduct")


def reply(packet):
    assert '"kind": "penalty"' in packet["content"]
    result = paired.judge_reply(packet)
    penalty = result["results"][-1]
    assert penalty["criterion_id"].endswith("/calculated-value/2")
    if "print(6)" in packet["content"]:
        penalty.update(verdict="fail", evidence="6")
    else:
        penalty.update(verdict="pass")
    return result


def verify_score(score, row):
    assert score["version"] == score["schemaVersion"] == row["scoringVersion"] == "2"
    assert score["contractHash"] == row["contractHash"]
    assert score["weights"] == {"High": 3, "Medium": 2, "Low": 1}
    assert [c["criterionId"] for c in score["criteria"]] == ["inputs", "how", "total", "units"]
    assert [c["scoring"] for c in score["criteria"]] == ["Add", "Add", "Add", "Deduct"]
    assert score["counts"] == {"pass": 3, "fail": 1, "unclear": 0, "error": 0}
    assert (score["earned"], score["penalty"], score["possible"]) == (6, 1, 6)
    assert score["mean"] == 5 / 6 and isclose(score["rubricPenalty"], 1 / 6)
    assert score["dimensions"]["Calculated value"] == 2 / 3


def verify_pending(path, status, grade):
    """Policy, order and request drift must block resume without changing the checkpoint."""
    saved = read(path)
    expected = path.read_bytes(), path.stat().st_mtime_ns
    with patch("backend.scoring_policy.resolve", return_value=(None, {"scoringVersion": "1"})):
        for action in (status, grade):
            with TestCase().assertRaisesRegex(ValueError, "scoring v2"):
                action()
            assert (path.read_bytes(), path.stat().st_mtime_ns) == expected
    for field in ("weights", "indexes", "packet", "polarity"):
        changed = deepcopy(saved)
        if field == "weights":
            changed["scoringContract"]["policy"]["weights"]["Medium"] = 99
        elif field == "indexes":
            changed["indexes"][-1].reverse()
        elif field == "packet":
            next(iter(changed["judgePackets"].values()))["requestHash"] = "0" * 64
        else:
            changed["prompt"]["rubrics"][-1]["criteria"][-1]["scoring"] = "Add"
        write(path, changed)
        before = path.read_bytes(), path.stat().st_mtime_ns
        with TestCase().assertRaises(ValueError):
            status()
        assert (path.read_bytes(), path.stat().st_mtime_ns) == before
    write(path, saved)


def run():
    assert resolve()[1]["scoringVersion"] == "2"
    with ExitStack() as stack:
        pair, single, exam = paired.HarborWorkflow(), workflow.WorkflowTest(), paper.PaperReplay()
        for case in (pair, single, exam):
            stack.callback(case.doCleanups)
            case.setUp()
        pair.data["decisions"][0]["questions"][0]["criteria"].append(PENALTY.copy())
        result = pair.deliver()
        assert PENALTY["text"] not in json.dumps(pair.task)
        write(pair.path / "result.json", result)
        pair.service = HarborService(pair.root, pair.store, pair.launcher)
        packets = pair.status()["packets"]
        def grade_pair():
            return pair.service.call("grade", dict(pair.confirm, replies=[reply(p) for p in reversed(packets)]))
        verify_pending(pair.path / "state.json", pair.status, grade_pair)
        pair.service = HarborService(pair.root, pair.store, pair.launcher)
        assert pair.status()["packets"] == packets
        baseline = grade_pair()["pair"]
        assert baseline["scores"]["control"]["mean"] == 0.5
        assert baseline["scores"]["control"]["penalty"] == 0
        verify_score(baseline["scores"]["skill"], baseline)
        pair.data["projects"][0]["harborPairs"] = [baseline]

        single.service = SingleService(pair.root, pair.store, single.launch)
        single.body["pairId"] = pair.key
        report = single.replay()
        report["image"] = result["image"]
        write(single.path / "result.json", report)
        single.service = SingleService(pair.root, pair.store, single.launch)
        packet = single.status()["packet"]
        def grade_single():
            return single.service.call("grade", dict(id=single.key, confirm=True, reply=reply(packet)))
        verify_pending(single.path / "state.json", single.status, grade_single)
        single.service = SingleService(pair.root, pair.store, single.launch)
        assert single.status()["packet"] == packet
        attempt = grade_single()["attempt"]
        assert baseline["contractHash"] == attempt["contractHash"]
        verify_score(attempt["score"], attempt)

        exam.item["criteria"].append(PENALTY.copy())
        exam.launch_once()
        write(exam.path / "result.json", exam.report)
        exam.runner = PaperExecution(exam.folder, exam.launch)
        paper_packet = exam.status()["packet"]
        def grade_paper():
            return exam.runner.grade("version", exam.key, reply(paper_packet), confirm=True)
        verify_pending(exam.runner._dir("version") / (exam.key + ".json"), exam.status, grade_paper)
        exam.runner = PaperExecution(exam.folder, exam.launch)
        assert exam.status()["packet"] == paper_packet
        row = grade_paper()
        verify_score(row["score"], row)
        with patch("backend.scoring_policy.resolve", side_effect=AssertionError("Scored history is read-only")):
            assert pair.status() == {"pair": baseline}
            assert single.status() == {"attempt": attempt}
            assert exam.status() == row
        for launch in (pair.launcher, single.launch, exam.launch):
            launch.assert_called_once()
        return dict(pair=True, workflow=True, paper=True, resumed=True, mismatchBlocked=True,
                    immutableHistory=True, rawPenalty=1, mean=row["score"]["mean"])
