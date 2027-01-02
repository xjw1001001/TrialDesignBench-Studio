"""Exercise compiler invariants and Add-only paper boundaries on fictional data."""
from copy import deepcopy
from hashlib import sha256
import json
import os
from unittest import TestCase
from unittest.mock import patch

from fastapi import HTTPException
from pydantic import ValidationError

import backend_harbor_service as harbor
from backend import compile_task
from backend.ai_prompts import prepare
from backend.contribute import _original, _render
from backend.harbor_service import digest
from backend.paper.execution import _intake, solver_payload
from backend.paper.packets import answer_packet, check_rows, import_items, judge_packet, require_add_only
from backend.paper.store import digest as paper_digest
from scripts import dev


# The build writes platform-native newlines. Verify the exact bytes on disk.
_RUBRICS = {
    1: {
        "\n": "76bc189524ae6fc12a37c2c807ff2535510ca551049f84227b247144af8fcee1",
        "\r\n": "fd48e99687942e1daf3736f931ef083555a0da0c26bafa5c124b2db27ea4a6cc",
    },
    2: {
        "\n": "6363e9a207f0f780bf92a7827ad90c740d002642d846145c2fe8fbf9a48e68a4",
        "\r\n": "bc085a897e5f41df5101f2c2b4b1bbea8535f747af89bbcd97b7cdf7adb52948",
    },
}


def _derivation(major):
    data = dev._build_input(dev.synthetic_workspace())
    item = harbor.workspace()["decisions"][0]["questions"][0]
    prompt, indexes = _intake(item, "P-003")
    assert indexes == [["inputs"], ["how"], ["total"]]
    assert _render(item, "Synthetic calculation", "P-003")["rubrics"] == prompt["rubrics"]
    data["intake"]["comparison"]["prompts"].append(prompt)
    data["document"] += "\n" + harbor.TEXT

    with patch.object(compile_task, "_preview", wraps=compile_task._preview) as capture:
        task = compile_task.compile_task(data)
    public, raw = capture.call_args.args[2:]
    assert sha256(public).hexdigest() == task["instructionHash"]
    assert task["instructionHash"] == "e32c55bc223b57a59b88b6c8412d7bca2393eb81b1dd6c7d8ca67d44c3f9b46d"
    assert sha256(raw).hexdigest() == task["rubricHash"] == _RUBRICS[major][os.linesep]
    schema = json.loads(raw)["schema_version"]
    assert schema == str(major)
    rows = [row for row in task["criteria"] if row["question"] == prompt["id"]]
    dimensions = [row["dimension"] for row in rows]
    ids = [row["id"] for row in rows]
    assert dimensions == ["Inputs used", "Method", "Calculated value"]
    assert ids == ["P-003/inputs-used/1", "P-003/method/1", "P-003/calculated-value/1"]
    source = {c["id"]: c for c in item["criteria"]}
    for row, (key,) in zip(rows, indexes, strict=True):
        assert all(row[field] == source[key][field] for field in ("text", "dimension", "importance"))

    solver = solver_payload(item, harbor.TEXT, "P-037")
    assert set(json.loads(solver["content"])) == {"instruction"}
    assert digest(solver) == "6c502bff677ce135eb7ef01fa697fe1f62aae4b110f6556bb1cf53789c53c8d1"
    for text in [item["referenceAnswer"], item["label"], *(c["text"] for c in task["criteria"])]:
        assert text not in task["instruction"] and text not in solver["content"]
    return dict(instructionHash=task["instructionHash"], rubricHash=task["rubricHash"],
                rubricSchema=schema, solverHash=digest(solver), dimensions=dimensions,
                criterionIds=ids, studioIndexes=indexes, solverReplayBlocked=False)


def _mixed(major):
    data = dev.synthetic_workspace()
    trial = data["trials"][0]
    trial["workflowProtocol"] = {"sections": trial["sections"]}
    decision = data["decisions"][0]
    q = decision["questions"][0]
    penalty = dict(id="invented", dimension="", text="Invents an extra visit procedure.",
                   importance="High", scoring="Deduct")
    selected = [[decision["id"], q["id"]]]
    items, origins = import_items(data, dev.PROJECT, trial, "", selected)
    require_add_only(dict(items=items, origins=origins))
    item, = items
    origin = origins[item["id"]]
    assert origin["original"] == q
    active = [c["id"] for c in item["criteria"]]
    assert active == ["C001", "C002"]
    assert origin["criterionIds"] == ["window-High", "window-Low"]
    assert [c["text"] for c in item["criteria"]] == [c["text"] for c in q["criteria"]]

    public = answer_packet(dev._build_input(data)["document"], item)
    assert set(public) == {"instruction", "questions"}
    assert all(c["text"] not in json.dumps(public) for c in q["criteria"])
    packet = judge_packet(item, {"answer": "A fictional answer.", "code": ""})
    _, content, _ = prepare("judge", packet)
    checks = json.loads(content)["questions"][0]["criteria"]
    assert checks == packet["questions"][0]["criteria"]
    assert [c["text"] for c in checks] == [c["text"] for c in item["criteria"]]
    assert penalty["text"] not in content and all("scoring" not in c for c in checks)
    mapping = {check["id"]: key for key, check in check_rows(item)}
    assert mapping == {"P-001/C001/S01": "C001", "P-001/C002/S01": "C002"}

    # Check the actual local gates. Never call the upload or model transports.
    expect = TestCase()
    q["criteria"].insert(0, penalty)
    with expect.assertRaises(HTTPException) as rejected:
        import_items(data, dev.PROJECT, trial, "", selected)
    assert rejected.exception.status_code == 409 and "Deduct" in rejected.exception.detail
    # Reproduce the legacy sparse mapping solely for a Guided review. It must not
    # provide new judge inputs, even when the working item looks Add-only.
    old = deepcopy(item)
    old["criteria"][0]["id"], old["criteria"][1]["id"] = "C002", "C003"
    archived = dict(origin, original=deepcopy(q), digest=paper_digest(old))
    with expect.assertRaises(HTTPException) as refused:
        require_add_only(dict(items=[old], origins={old["id"]: archived}))
    assert refused.exception.status_code == 409 and "Deduct" in refused.exception.detail
    handoff = dict(project=data["projects"][0], trial=trial, decision=decision, item=old, origin=archived)

    payload = dev._build_input(data)
    with expect.assertRaisesRegex(ValueError, r"criteria\.0\.scoring"):
        compile_task.compile_task(payload)
    if major == 1:
        with expect.assertRaisesRegex(ValueError, "criterion scoring"):
            _intake(q, "P-001")
    else:
        prompt, indexes = _intake(q, "P-001")
        assert indexes == [["invented", "window-High", "window-Low"]]
        assert [c["scoring"] for c in prompt["rubrics"][0]["criteria"]] == ["Deduct", "Add", "Add"]
        packet = solver_payload(q, dev._build_input(data)["document"])
        assert all(s not in packet["content"] for s in ("Deduct", penalty["text"], "rubrics"))
    original = payload["intake"]["comparison"]["prompts"][0]
    if major == 1:
        with expect.assertRaises(HTTPException) as rejected:
            _render(q, "Visit timing", "P-001")
        assert rejected.exception.status_code == 409 and "scoring" in rejected.exception.detail
        with expect.assertRaises(ValidationError) as invalid:
            _original(original)
        assert invalid.exception.errors()[0]["loc"] == ("rubrics", 0, "criteria", 0, "scoring")
    else:
        for prompt in (_render(q, "Visit timing", "P-001"), _original(original)):
            checks = prompt["rubrics"][0]["criteria"]
            assert [c["scoring"] for c in checks] == ["Deduct", "Add", "Add"]
            assert [c["criterion"] for c in checks] == [c["text"] for c in q["criteria"]]
    return dict(sourcePolarities=[c["scoring"] for c in q["criteria"]],
                addOnlyIds=active, originIds=origin["criterionIds"], addOnlyCheckMapping=mapping,
                handoff=handoff, legacyImportStatus=409, legacyRegradeStatus=409,
                legacyCompileRejected=True, mixedHarborRejected=major == 1,
                mixedContributionStatus=409 if major == 1 else 200, mixedOriginalRejected=major == 1)


def run(major: int) -> dict:
    """Require the legacy refusal and the positive v2 conversion under their own pins."""
    result = dict(**_derivation(major), mixed=_mixed(major), blockers=[])
    if major == 2 and (result["solverReplayBlocked"] or result["mixed"]["mixedHarborRejected"]):
        result["blockers"].append("harbor_conversion_requires_add")
    return result
