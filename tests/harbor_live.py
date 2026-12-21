"""Opt-in Harbor integration check with synthetic, deliberately different answers.

Run python -B tests/harbor_live.py from the Studio checkout after runtime setup.
Uses two local containers, no actual model requests and no live workspace.
"""

import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend_harbor_service import SELECT, answer, judge_reply, workspace

from backend.harbor_service import HarborService, validate_harbor_history


def wait_for(service, key, field):
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        view = service.call("status", {"id": key})
        if field in view:
            return view[field]
        if view["pair"]["status"] == "failed":
            raise RuntimeError(view["pair"]["message"])
        time.sleep(1)
    raise TimeoutError(f"Missing {field}. Check the local Harbor runtime.")


def run(folder):
    data = workspace()
    store = Mock()
    store.read.return_value = {"data": data}
    service = HarborService(folder, store)
    preview = service.call("preview", SELECT)
    key = preview["pair"]["id"]
    confirmed = {"id": key, "confirm": True}
    service.call("start", confirmed)
    solvers = wait_for(service, key, "solvers")
    assert solvers["control"]["instruction"] == solvers["skill"]["instruction"]
    assert "skillText" not in solvers["control"]
    assert solvers["skill"]["skillText"] == preview["skillText"]
    answers = {"control": answer(solvers["control"], "5"), "skill": answer(solvers["skill"], "6")}
    service.call("answer", {**confirmed, "answers": answers})
    packets = wait_for(service, key, "packets")
    assert service.process.wait(timeout=30) == 0
    # Simulate a server restart before grading. A deterministic wrong answer
    # passes execution but loses rubric points.
    resumed = HarborService(folder, store)
    replies = [judge_reply(packet) for packet in reversed(packets)]
    final = resumed.call("grade", {**confirmed, "replies": replies})["pair"]
    assert all(final["replay"][arm]["reward"] == 1 for arm in answers)
    assert final["scores"]["control"]["mean"] == 0.5
    assert final["scores"]["skill"]["mean"] == 1
    saved = workspace()
    saved["projects"][0]["harborPairs"] = [final]
    validate_harbor_history(service.root, data, saved)
    print("Passed synthetic Harbor pair. Both R checks passed. Rubric scores 50% and 100%.")


if __name__ == "__main__":
    with TemporaryDirectory() as temp:
        run(Path(temp))
