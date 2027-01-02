"""Offline compatibility checks against Studio's 8eb1ba3e compiler baseline."""
from importlib.util import find_spec
import os
import unittest

from backend.compile_task import compile_task
from backend.contribute import _original, _render
from backend.harbor_service import digest
from backend.paper.execution import _intake, solver_payload
from backend.score_task import score_task
from scripts import dev

if __package__:
    from . import backend_harbor_service as harbor
else:
    import backend_harbor_service as harbor


@unittest.skipUnless(find_spec("trialdesignbench"), "Install the pinned TrialDesignBench package")
class CompilerCompatibility(unittest.TestCase):
    def test_mixed_task_preserves_public_and_private_artifacts(self):
        data = dev._build_input(dev.synthetic_workspace())
        item = harbor.workspace()["decisions"][0]["questions"][0]
        prompt, indexes = _intake(item, "P-003")
        self.assertEqual(indexes, [["inputs"], ["how"], ["total"]])
        exported = _render(item, "Synthetic calculation", "P-003")
        self.assertEqual(exported["rubrics"], prompt["rubrics"])
        blocks = exported["rubrics"]
        exported["rubrics"] = [blocks[0], blocks[2], blocks[1]]
        self.assertEqual(_original(exported)["rubrics"], exported["rubrics"])
        data["intake"]["comparison"]["prompts"].append(prompt)
        data["document"] += "\n" + harbor.TEXT
        task = compile_task(data)
        # Compare only the bytes consumed by Studio. Review any drift before updating these hashes.
        self.assertEqual(task["instructionHash"], "e32c55bc223b57a59b88b6c8412d7bca2393eb81b1dd6c7d8ca67d44c3f9b46d")
        # Both packages write rubrics.json in native text mode. Bind each schema exactly.
        from trialdesignbench.schema import SCHEMA_VERSION
        expected = {
            "1": {
                "\n": "76bc189524ae6fc12a37c2c807ff2535510ca551049f84227b247144af8fcee1",
                "\r\n": "fd48e99687942e1daf3736f931ef083555a0da0c26bafa5c124b2db27ea4a6cc",
            },
            "2": {
                "\n": "6363e9a207f0f780bf92a7827ad90c740d002642d846145c2fe8fbf9a48e68a4",
                "\r\n": "bc085a897e5f41df5101f2c2b4b1bbea8535f747af89bbcd97b7cdf7adb52948",
            },
        }
        self.assertEqual(task["rubricHash"], expected[SCHEMA_VERSION][os.linesep])
        self.assertEqual([c["id"] for c in task["criteria"][-3:]], [
            "P-003/inputs-used/1", "P-003/method/1", "P-003/calculated-value/1",
        ])
        for criterion in task["criteria"]:
            self.assertNotIn(criterion["text"], task["instruction"])
        score = score_task({"criteria": dev._votes(task, miss_boundary=True)})
        self.assertEqual(score["mean"], (.75 + 1 + 1) / 3)
        self.assertEqual(score["dimensions"], {
            "extraction": .875, "Inputs used": 1, "Method": 1, "Calculated value": 1,
        })

    def test_saved_replay_solver_payload_still_matches(self):
        item = harbor.workspace()["decisions"][0]["questions"][0]
        payload = solver_payload(item, harbor.TEXT, "P-037")
        self.assertEqual(digest(payload), "6c502bff677ce135eb7ef01fa697fe1f62aae4b110f6556bb1cf53789c53c8d1")
