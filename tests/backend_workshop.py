"""Check the disposable practice data with the native compiler and no network."""

from contextlib import redirect_stdout
from importlib.util import find_spec
from io import StringIO
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.compile_task import compile_task
from backend.models import Studio
from scripts import dev


@unittest.skipUnless(find_spec("trialdesignbench"), "Install the pinned TrialDesignBench package")
class WorkshopTest(unittest.TestCase):
    def test_disagreement_uses_real_public_and_private_artifacts(self):
        with patch("socket.socket.connect", side_effect=AssertionError("Unexpected network request")):
            data = Studio.model_validate(dev.walkthrough_workspace()).model_dump()
            rebuilt = compile_task(dev._build_input(dev.synthetic_workspace()))

        attempts = data["aiAttempts"]
        self.assertEqual([a["receipt"]["model"] for a in attempts], ["Example A", "Example B"])
        self.assertEqual([g["receipt"]["model"] for g in data["aiGrades"]], ["Example judge"] * 2)
        for row in attempts + data["aiGrades"] + data["calibrations"]:
            self.assertEqual(row["instructionHash"], rebuilt["instructionHash"])
            self.assertEqual(row["rubricHash"], rebuilt["rubricHash"])
        for card in data["calibrations"]:
            criteria = [dict(c) for link in card["links"] for c in link["criteria"]]
            stable = [c.pop("criterionId") for c in criteria]
            self.assertEqual(stable, ["window-High", "window-Low", "tie-High", "tie-Low"])
            self.assertEqual(criteria, rebuilt["criteria"])
        ai, human, another = data["calibrations"]
        self.assertEqual([c["scores"]["mean"] for c in (ai, human, another)], [0.875, 1, 1])
        self.assertEqual(ai["answers"], human["answers"])
        self.assertEqual(human["attemptId"], data["aiGrades"][0]["attemptId"])
        self.assertNotEqual(ai["answers"]["P-001"], another["answers"]["P-001"])
        diff = [k for k, v in ai["verdicts"].items() if human["verdicts"][k] != v]
        self.assertEqual(diff, [ai["links"][0]["criteria"][1]["id"]])

    def test_launch_keeps_practice_and_demo_separate_and_ignores_user_settings(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "dist").mkdir()
            (root / "dist" / "index.html").write_text("test", encoding="utf-8")
            env = dict(STUDIO_DATA_DIR=str(root / "persistent"), STUDIO_AI_API_KEY="unused",
                       OPENAI_API_KEY="unused", STUDIO_AI_MODEL="unused")
            for flag, port, route in (("--walkthrough", 8767, "#feedback"),
                                      ("--demo", 8766, "#exports/synthetic-visit")):
                def serve(app, **kwargs):
                    self.assertEqual((kwargs["host"], kwargs["port"]), ("127.0.0.1", port))
                    self.assertFalse(app.state.ai.env_key)
                    self.assertNotIn("STUDIO_AI_MODEL", os.environ)
                    with TestClient(app, base_url=f"http://127.0.0.1:{port}") as client:
                        snapshot = client.get("/api/state").raise_for_status().json()
                        self.assertEqual(snapshot["version"], 1)
                        data = snapshot["data"]
                        if flag == "--walkthrough":
                            self.assertIs(data["practice"], True)
                            self.assertEqual(data["projects"][0]["name"], "Practice · Synthetic ratings")
                            self.assertEqual(len(data["calibrations"]), 3)
                        else:
                            self.assertEqual(data, dev.synthetic_workspace())

                output = StringIO()
                with (
                    self.subTest(flag=flag),
                    patch.dict(os.environ, env),
                    patch.object(sys, "argv", ["dev.py", flag]),
                    patch.object(sys, "path", list(sys.path)),
                    patch.object(dev, "ROOT", root),
                    patch("uvicorn.run", side_effect=serve) as server,
                    patch("backend.ai_provider.complete", side_effect=AssertionError("Unexpected model call")),
                    redirect_stdout(output),
                ):
                    dev.main()
                    server.assert_called_once()
                    self.assertFalse(Path(env["STUDIO_DATA_DIR"]).exists())
                    self.assertFalse(Path(os.environ["STUDIO_DATA_DIR"]).exists())
                    self.assertIn(f"http://127.0.0.1:{port}/{route}", output.getvalue())
