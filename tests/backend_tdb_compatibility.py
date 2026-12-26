"""Offline compatibility checks against Studio's 8eb1ba3e compiler baseline."""
from importlib.util import find_spec
import unittest

from backend.compile_task import compile_task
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
        prompt, _ = _intake(item, "P-003")
        # The compiler requires a different order from the replay adapter.
        blocks = {row["dimension"]: row for row in prompt["rubrics"]}
        prompt["rubrics"] = [blocks[d] for d in ("Inputs used", "Method", "Calculated value")]
        data["intake"]["comparison"]["prompts"].append(prompt)
        data["document"] += "\n" + harbor.TEXT
        task = compile_task(data)
        # Compare only the bytes consumed by Studio. Review any drift before updating these hashes.
        self.assertEqual(task["instructionHash"], "e32c55bc223b57a59b88b6c8412d7bca2393eb81b1dd6c7d8ca67d44c3f9b46d")
        self.assertEqual(task["rubricHash"], "76bc189524ae6fc12a37c2c807ff2535510ca551049f84227b247144af8fcee1")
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
