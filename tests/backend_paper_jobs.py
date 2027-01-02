"""Paper worker regression tests with disposable data and no paid requests."""

import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from threading import Event
import time
import unittest
from unittest.mock import Mock, patch

from fastapi import HTTPException

from backend.ai_provider import ProviderError
from backend.ai_service import AIService, single_response_hash
from backend.harbor_service import digest
from backend.paper.jobs import PaperJobs
from backend.paper.store import Papers, encode


SOURCE = "Fictional trial. Participants have four visits."
KEY = "fictional-model-credential"
PRIVATE = "Fictional grader-only marker"


def answer(i):
    return f"item:{i}", "answer", dict(
        instruction=SOURCE, questions=[dict(id=f"P-{i:03}", prompt=f"Visits for example {i}?")]
    )


def reply(value):
    return dict(model="resolved-test-model", inputTokens=30, outputTokens=8, value=value)


def complete(cfg, system, content, schema, limit):
    q = json.loads(content)["questions"][0]
    return reply({"answers": [dict(id=q["id"], answer="Four visits.", code="")]})


class PaperJobTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.path = self.root / "test.sqlite3"
        self.model = Mock(side_effect=complete)
        self.ai = AIService(self.root, env={"OPENAI_API_KEY": KEY}, provider_call=self.model)
        self.jobs = PaperJobs(self.path, self.ai)
        self.calls = [answer(1), answer(2)]

    def submit(self, calls, stage="answer"):
        preview = self.jobs.preview("v1", stage, calls)
        return self.jobs.start("v1", stage, calls, preview["ticket"], True)["runId"]

    def wait(self, run_id):
        until = time.monotonic() + 6
        while time.monotonic() < until:
            snapshot = self.jobs.status(run_id)
            if snapshot["status"] != "running":
                return snapshot
            time.sleep(.01)
        self.fail("Paper run did not finish")

    def reject(self, code, operation, *args):
        with self.assertRaises(HTTPException) as failure:
            operation(*args)
        self.assertEqual(failure.exception.status_code, code)

    def test_no_key_preview_and_closed_inputs(self):
        self.assertFalse(self.path.exists())
        service = AIService(self.root, env={}, provider_call=self.model)
        jobs = PaperJobs(self.path, service)
        preview = jobs.preview("v1", "answer", self.calls)
        self.assertFalse(preview["status"]["ready"])
        self.assertEqual(preview["count"], 2)
        self.reject(409, jobs.start, "v1", "answer", self.calls, preview["ticket"], True)
        bad = ("bad", "answer", dict(answer(1)[2], rubric=PRIVATE))
        private_judge = ("judge:1", "judge", dict(questions=[
            dict(id="P-001", prompt="Visits?", answer="Four.", code="",
                 criteria=[dict(id="check", text=PRIVATE, dimension="")]),
        ]))
        for calls in ([], [bad], [answer(1), answer(1)], [answer(1), private_judge]):
            self.reject(422, jobs.preview, "v1", "answer", calls)
        self.assertFalse(jobs.history("v1"))
        self.model.assert_not_called()

    def test_permission_binds_exact_version_stage_order_scope_model_and_budget(self):
        def ticket():
            return self.jobs.preview("v1", "answer", self.calls)["ticket"]

        for confirm in (False, 1, "true"):
            self.reject(422, self.jobs.start, "v1", "answer", self.calls, ticket(), confirm)
        for version, stage, calls in [
            ("v2", "answer", self.calls),
            ("v1", "answer-again", self.calls),
            ("v1", "answer", self.calls[::-1]),
            ("v1", "answer", [answer(1)]),
            ("v1", "answer", [answer(1), ("other", *answer(2)[1:])]),
            ("v1", "answer", [answer(1), ("item:2", "answer", dict(answer(2)[2], instruction="Different"))]),
        ]:
            self.reject(409, self.jobs.start, version, stage, calls, ticket(), True)
        original = ticket()
        self.ai.models["answer"] = "new-model"
        self.reject(409, self.jobs.start, "v1", "answer", self.calls, original, True)
        self.ai.ceiling = 1
        self.reject(429, self.jobs.start, "v1", "answer", self.calls, ticket(), True)
        self.assertEqual(self.ai.count, 0)
        self.model.assert_not_called()

    def test_request_metadata_is_confirmed_and_commits_before_dispatch(self):
        papers = Papers(self.path)
        papers.db().close()  # Archive reads no longer create the test database.
        self.assertFalse(papers.events("v1"))
        metadata = dict(feedback="Focus on visit timing.", pageOrder=[1, 0], counts=[1, 1, 1, 1, 1])
        args = ("v1", "answer", [answer(1)])
        ticket = self.jobs.preview(*args, metadata)["ticket"]
        self.reject(409, self.jobs.start, *args, ticket, True, dict(metadata, pageOrder=[0, 1]))
        db = sqlite3.connect(self.path)
        self.addCleanup(db.close)
        db.execute("""CREATE TRIGGER block_event BEFORE INSERT ON paper_events
                      BEGIN SELECT RAISE(ABORT, 'offline fixture'); END""")
        ticket = self.jobs.preview(*args, metadata)["ticket"]
        self.reject(503, self.jobs.start, *args, ticket, True, metadata)
        self.model.assert_not_called()
        self.assertEqual(self.ai.count, 0)
        self.assertFalse(self.ai.busy)
        self.assertEqual(self.jobs.history("v1"), [])
        db.execute("DROP TRIGGER block_event")

        observed = []

        def inspect_dispatch(*provider_args):
            observed.extend(papers.events("v1"))
            return complete(*provider_args)

        self.model.side_effect = inspect_dispatch
        ticket = self.jobs.preview(*args, metadata)["ticket"]
        run = self.jobs.start(*args, ticket, True, metadata)["runId"]
        self.assertEqual(self.wait(run)["status"], "completed")
        self.assertEqual(len(observed), 1)
        self.assertEqual(observed[0]["runId"], run)
        self.assertEqual(observed[0]["pageOrder"], [1, 0])
        self.assertEqual(observed[0]["counts"], metadata["counts"])
        self.assertEqual(observed[0]["feedback"], metadata["feedback"])

    def test_preview_checks_serialized_utf8_batch_before_sending(self):
        self.calls[1][2]["instruction"] = "Protocol • 访视 " * 120
        shown = self.jobs.preview("v1", "answer", self.calls)
        size = len(encode(shown["requests"]).encode("utf-8"))
        with patch("backend.paper.jobs._MAX_PREVIEW_BYTES", size - 1):
            self.jobs.preview("v1", "answer", self.calls[1:])
            self.reject(413, self.jobs.preview, "v1", "answer", self.calls)
            self.reject(413, self.jobs.start, "v1", "answer", self.calls, shown["ticket"], True)
        self.assertEqual(self.ai.count, 0)
        self.model.assert_not_called()

    def test_unknown_attempt_invalidates_another_key_for_the_same_request(self):
        repeat = [("item:1:repeat-2", *answer(1)[1:])]
        stale = self.jobs.preview("v1", "answer", repeat)
        self.model.side_effect = ProviderError(PRIVATE, 504)
        self.assertEqual(self.wait(self.submit([answer(1)]))["status"], "unknown")
        self.assertTrue(self.jobs.preview("v1", "answer", repeat)["warning"])
        self.assertFalse(self.jobs.preview("v1", "answer", [answer(2)])["warning"])
        self.assertFalse(self.jobs.preview("v2", "answer", repeat)["warning"])
        self.reject(409, self.jobs.start, "v1", "answer", repeat, stale["ticket"], True)
        self.assertEqual(self.model.call_count, 1)

    def test_two_frozen_answers_then_independent_judge_and_restart(self):
        p = self.jobs.preview("v1", "answer", self.calls)
        start = self.jobs.start("v1", "answer", self.calls, p["ticket"], True)
        status = self.wait(start["runId"])
        self.assertEqual(status["status"], "completed")
        self.assertEqual(status["completed"], 2)
        self.assertEqual(status["requestHash"], p["requestHash"])
        for request, call, item in zip(p["requests"], self.model.call_args_list, status["items"], strict=True):
            self.assertEqual(call.args[1:], tuple(request[k] for k in ("system", "content", "schema", "maxTokens")))
            self.assertEqual(request["requestHash"], item["receipt"]["requestHash"])
            self.assertEqual(request["key"], item["key"])
            self.assertNotIn(PRIVATE, json.dumps(request))
        self.reject(409, self.jobs.start, "v1", "answer", self.calls, p["ticket"], True)
        self.reject(409, self.jobs.preview, "v1", "answer", self.calls)
        graded = {"questions": [dict(id="P-001", prompt="Visits for example 1?", answer="Four visits.", code="",
                                     criteria=[dict(id="P-001/1", text=PRIVATE, dimension="")])]}
        self.model.side_effect = None
        self.model.return_value = reply(dict(verdicts=[dict(id="P-001/1", verdict="pass", rationale="Four.")]))
        run = self.submit([("item:1", "judge", graded)], "judge")
        self.assertEqual(self.wait(run)["status"], "completed")
        self.assertEqual(json.loads(self.model.call_args.args[2]), graded)
        fresh = PaperJobs(self.path, self.ai)
        self.assertEqual(self.jobs.results("v1"), fresh.results("v1"))
        self.assertEqual([x["stage"] for x in fresh.results("v1")], ["answer", "answer", "judge"])
        self.assertEqual([x["runId"] for x in fresh.history("v1")], [run, start["runId"]])
        self.assertEqual(fresh.results("other"), [])
        self.assertFalse(self.ai.busy)
        self.assertEqual(self.ai.count, 3)
        for secret in (KEY, p["ticket"], SOURCE, PRIVATE):
            self.assertNotIn(secret.encode(), self.path.read_bytes())

    def test_cancel_preserves_dispatched_call_and_releases_unsent_budget(self):
        entered, release = Event(), Event()

        def blocked(*args):
            entered.set()
            if not release.wait(5):
                raise TimeoutError
            return complete(*args)

        self.model.side_effect = blocked
        run = self.submit(self.calls)
        try:
            self.assertTrue(entered.wait(4))
            self.assertEqual(self.ai.count, 2)
            self.assertTrue(self.ai.busy)
            self.reject(409, self.submit, [answer(3)])
            self.assertTrue(self.jobs.cancel(run)["cancelRequested"])
        finally:
            release.set()
        status = self.wait(run)
        self.assertEqual(status["status"], "cancelled")
        self.assertEqual([x["status"] for x in status["items"]], ["completed", "cancelled"])
        self.assertEqual(self.ai.count, 1)
        self.assertFalse(self.ai.busy)
        self.assertEqual(self.jobs.results("v1")[0]["key"], "item:1")
        self.assertEqual(self.wait(self.submit([answer(2)]))["status"], "completed")
        self.assertEqual(self.model.call_count, 2)

    def test_timeout_stale_previews_and_invalid_response(self):
        stale = self.jobs.preview("v1", "answer", self.calls)
        self.model.side_effect = ProviderError(PRIVATE, 504)
        status = self.wait(self.submit(self.calls))
        self.assertEqual(status["status"], "unknown")
        self.assertNotIn(PRIVATE, json.dumps(status))
        self.assertTrue(self.jobs.preview("v1", "answer", self.calls)["warning"])
        self.reject(409, self.jobs.start, "v1", "answer", self.calls, stale["ticket"], True)
        self.assertEqual(self.model.call_count, 1)
        self.model.side_effect = None
        self.model.return_value = reply({"answers": [dict(id="P-004", answer=PRIVATE, code="")]})
        status = self.wait(self.submit(self.calls))
        self.assertEqual(status["status"], "failed")
        self.assertEqual(self.ai.count, 2)
        self.assertFalse(self.jobs.results("v1"))
        self.assertNotIn(PRIVATE.encode(), self.path.read_bytes())

    def test_recover_interrupted_run_without_resending(self):
        run = self.wait(self.submit(self.calls))["runId"]
        # Simulate a process lost between marking a call in flight and receiving the reply.
        db = sqlite3.connect(self.path)
        with db:
            db.execute("UPDATE paper_job_runs SET status='running'")
            db.execute("UPDATE paper_jobs SET status='running',result=NULL WHERE job_key='item:2'")
        db.close()
        new = PaperJobs(self.path, self.ai)
        self.assertEqual(new.status(run)["status"], "unknown")
        self.assertEqual([r["key"] for r in new.results("v1")], ["item:1"])
        self.assertEqual(self.model.call_count, 2)
        self.assertTrue(new.preview("v1", "answer", [answer(2)])["warning"])
        self.reject(404, new.status, "not-real")

    def test_single_solver_receipt_binds_both_artifacts(self):
        question = dict(id="P-001", design_element="Others", question="How many visits?",
                        question_type="extraction_only", output={"extracted_value": None})
        instruction = ("Use the fictional protocol.\n\n## Evaluation question\n"
                       + json.dumps({"prompt": [question]})
                       + "\n\n## Output\nSubmit the fields.\n\n## Input document\n" + SOURCE)
        payload = dict(stage="single", content=json.dumps(dict(instruction=instruction)))
        self.model.side_effect = None
        value = dict(extracted_value="4 visits", code="print(4)")
        self.model.return_value = reply(value)
        run = self.submit([("item:1", "solver", payload)], "solver")
        self.assertEqual(self.wait(run)["status"], "completed")
        receipt = self.jobs.results("v1")[0]["receipt"]
        self.assertEqual(receipt["responseHash"], single_response_hash(value))
        self.assertEqual(receipt["payloadHash"], digest(payload))

    def test_failure_to_start_thread_releases_reservation(self):
        with patch("backend.paper.jobs.Thread.start", side_effect=RuntimeError):
            self.reject(503, self.submit, self.calls)
        self.assertFalse(self.ai.busy)
        self.assertEqual(self.ai.count, 0)
        self.assertEqual(self.jobs.history("v1")[0]["status"], "failed")
        self.model.assert_not_called()


if __name__ == "__main__":
    unittest.main()
