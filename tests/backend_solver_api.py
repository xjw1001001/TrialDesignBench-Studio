"""Exercise Studio's API-only solver with invented inputs and a mock provider."""

import json
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.ai_service import install_ai

SOURCE = {"page": 1, "text": "Fictional study Ω. Two visits in week one and four in week two."}
PRIVATE = "Unpublished grader-only test marker"
MODEL = "answer-example"
SECRET = "synthetic-key-for-offline-tests"
INPUTS = {
    "plan": ["question"],
    "evidence": ["question", "plan", "source"],
    "method": ["question", "evidence", "source"],
    "draft": ["question", "evidence", "method"],
    "audit": ["question", "source", "method", "draft"],
    "final": ["question", "source", "evidence", "draft", "audit"],
}
PLAN = {"requirements": "Identify visit counts.", "search_terms": "visits week"}


def task(extraction=False):
    return {
        "id": "P-007",
        "design_element": "Others",
        "question": "Report the visit counts." if extraction else "Calculate the total visits.",
        "question_type": "extraction_only" if extraction else "derivation_required",
        "output": {"extracted_value": None}
        if extraction
        else {"dimensions": {"inputs_used": None, "method": None, "calculated_value": None}},
    }


def request(stage, data):
    return {
        "operation": "solver",
        "payload": {
            "stage": stage,
            "content": json.dumps(data, ensure_ascii=False, separators=(",", ":")),
        },
    }


def reply(value):
    return {"value": value, "model": "resolved-answer", "inputTokens": 120, "outputTokens": 35}


def instruction(question, source=SOURCE["text"]):
    return (
        "Use the fictional protocol.\n\n## Evaluation question\n"
        + json.dumps({"prompt": [question]})
        + "\n\n## Output\nSubmit the requested fields and code.\n\n## Input document\n"
        + source
    )


class SolverServiceTests(unittest.TestCase):
    def setUp(self):
        async def read_body(req, media_type, limit):
            return await req.body()

        folder = Path(self.enterContext(TemporaryDirectory()))
        app = FastAPI()
        env = {
            "STUDIO_AI_BASE_URL": "http://127.0.0.1:9999/v1",
            "STUDIO_AI_API_KEY": SECRET,
            "STUDIO_AI_MODEL": "other-role",
            "STUDIO_AI_ANSWER_MODEL": MODEL,
        }
        with patch.dict(os.environ, env, clear=True):
            install_ai(app, read_body, folder)
        self.service = app.state.ai
        self.provider = Mock(return_value=reply(PLAN))
        self.service.call = self.provider
        self.client = self.enterContext(TestClient(app, base_url="http://127.0.0.1:8765"))
        self.plan = request("plan", {"question": task()})

    def post(self, action, body, status=200):
        r = self.client.post("/api/ai/" + action, json=body, headers={"x-studio-client": "local"})
        self.assertEqual(r.status_code, status, r.text)
        for marker in (PRIVATE, SECRET):
            self.assertNotIn(marker, r.text)
        return r.json()

    def execute(self, body, ticket, status=200, confirm=True):
        return self.post("run", {**body, "ticket": ticket, "confirm": confirm}, status)

    def test_single_call_uses_the_frozen_instruction_and_distinct_skill_tickets(self):
        public = instruction(task(), SOURCE["text"] + "\n" + "Fictional appendix. " * 9000)
        plain = request("single", {"instruction": public})
        guide = "Check the day and week units."
        guided = request("single", {"instruction": public, "skillText": guide})
        wrong = self.post("preview", plain)
        self.execute(guided, wrong["ticket"], 409)
        self.provider.assert_not_called()
        solution = {"inputs_used": "2 and 4", "method": "Sum", "calculated_value": "6", "code": "print(2+4)"}
        self.provider.return_value = reply(solution)
        for index, body in enumerate((plain, guided)):
            preview = self.post("preview", body)
            self.assertEqual(self.provider.call_count, index)
            self.assertEqual(preview["model"], MODEL)
            self.assertEqual(preview["schema"]["required"], list(solution))
            self.assertFalse(preview["schema"]["additionalProperties"])
            self.assertEqual(json.loads(preview["content"]), json.loads(body["payload"]["content"]))
            self.assertEqual(guide in preview["content"], bool(index))
            self.assertEqual(preview["requestHash"] == wrong["requestHash"], not index)
            result = self.execute(body, preview["ticket"])
            self.assertEqual(result["value"], solution)
            self.assertEqual(result["receipt"]["requestHash"], preview["requestHash"])
            cfg, system, content, schema, limit = self.provider.call_args.args
            self.assertEqual((cfg.model, limit), (MODEL, self.service.limits["answer"]))
            self.assertEqual((system, content, schema), (preview["system"], preview["content"], preview["schema"]))
            self.execute(body, preview["ticket"], 409)
        self.assertEqual(self.provider.call_count, 2)
        self.assertNotIn(SOURCE["text"], json.dumps(self.service.status(), ensure_ascii=False))

    def test_single_extraction_validates_exact_final_fields(self):
        body = request("single", {"instruction": instruction(task(True))})
        solution = {"extracted_value": "Two and four", "code": "print(c(2, 4))"}
        preview = self.post("preview", body)
        self.assertEqual(preview["schema"]["required"], list(solution))
        self.provider.return_value = reply({**solution, "rubric": PRIVATE})
        self.execute(body, preview["ticket"], 502)
        self.provider.return_value = reply(solution)
        result = self.execute(body, self.post("preview", body)["ticket"])
        self.assertEqual(result["value"], solution)
        self.assertEqual(self.provider.call_count, 2)

    def test_single_rejects_malformed_and_private_inputs_before_sending(self):
        public = instruction(task())
        for payload in [
            {},
            {"instruction": SOURCE["text"]},
            {"instruction": public.replace("## Output\n", "")},
            {"instruction": public.replace("## Output\n", "## Output fake\n")},
            {"instruction": public.replace("## Output", json.dumps({"rubric": PRIVATE}) + "\n\n## Output")},
            {"instruction": public.replace("## Input document\n", "")},
            {"instruction": instruction(task(), "  \n ")},
            {"instruction": public, "rubric": PRIVATE},
            {"instruction": public, "skillText": ""},
            {"instruction": public, "skillText": "   "},
            {"instruction": public, "skillText": {"reference": PRIVATE}},
            {"instruction": instruction({**task(), "referenceAnswer": PRIVATE})},
            {"instruction": instruction({**task(True), "output": {"extracted_value": PRIVATE}})},
        ]:
            with self.subTest(fields=tuple(payload)):
                self.post("preview", request("single", payload), 422)
        self.provider.assert_not_called()
        self.assertEqual(self.service.status()["count"], 0)

    def workflow(self, extraction):
        solution = (
            {"extracted_value": "Two and four", "code": "print(c(2, 4))"}
            if extraction
            else {
                "inputs_used": "Two and four",
                "method": "Addition",
                "calculated_value": "6",
                "code": "print(2+4)",
            }
        )
        outputs = {
            "plan": PLAN,
            "evidence": {"facts": "Two and four visits, p.1", "pages": "1", "gaps": "none"},
            "method": {
                "approach": "Read counts",
                "formulas": "No new assumptions",
                "checks": "Check both weeks",
            },
            "draft": solution,
            "audit": {"issues": "none", "corrections": "none"},
            "final": solution,
        }
        state = {"question": task(extraction), "source": [SOURCE]}
        hashes = set()
        for i, (stage, keys) in enumerate(INPUTS.items()):
            body = request(stage, {key: state[key] for key in keys})
            preview = self.post("preview", body)
            self.assertEqual(self.provider.call_count, i)
            self.assertEqual(preview["model"], MODEL)
            self.assertEqual(preview["maxTokens"], self.service.limits["answer"])
            self.assertEqual(preview["content"], body["payload"]["content"])
            self.assertEqual(preview["schema"]["required"], list(outputs[stage]))
            self.assertFalse(preview["schema"]["additionalProperties"])
            self.provider.return_value = reply(outputs[stage])
            result = self.execute(body, preview["ticket"])
            cfg, system, content, schema, limit = self.provider.call_args.args
            self.assertEqual((cfg.model, limit), (MODEL, self.service.limits["answer"]))
            self.assertEqual(
                (system, content, schema), (preview["system"], preview["content"], preview["schema"])
            )
            self.assertNotIn(SECRET, system + content)
            self.assertNotIn(PRIVATE, system + content)
            receipt = result["receipt"]
            self.assertEqual(receipt["requestHash"], preview["requestHash"])
            self.assertEqual((receipt["operation"], receipt["status"]), ("solver", "completed"))
            self.assertEqual((receipt["model"], receipt["requestedModel"]), ("resolved-answer", MODEL))
            self.assertEqual((receipt["inputTokens"], receipt["outputTokens"]), (120, 35))
            hashes.add(receipt["requestHash"])
            state[stage] = result["value"]
        self.assertEqual(state["final"], solution)
        self.assertEqual(len(hashes), 6)
        self.assertEqual(self.provider.call_count, 6)
        status = self.service.status()
        self.assertEqual(status["count"], 6)
        self.assertEqual(len(status["recent"]), 6)
        for text in (SOURCE["text"], state["question"]["question"], solution["code"], SECRET):
            self.assertNotIn(text, json.dumps(status, ensure_ascii=False))

    def test_six_step_derivation(self):
        self.workflow(False)

    def test_six_step_extraction(self):
        self.workflow(True)

    def test_plan_repairs_only_blank_strings_using_the_public_question_and_reports_them(self):
        question = {**task(True), "question": "  Counts/visits? Counts, Ω？ week one.  "}
        body = request("plan", {"question": question})
        body["payload"]["version"] = "1.1.0"
        preview = self.post("preview", body)
        for spec in preview["schema"]["properties"].values():
            self.assertEqual(set(spec), {"type", "description"})
            self.assertTrue(spec["description"].strip())
        self.provider.return_value = reply({"requirements": " ", "search_terms": "\t\ufeff"})
        result = self.execute(body, preview["ticket"])
        self.assertEqual(result["receipt"]["fallback"], ["requirements", "search_terms"])
        self.assertEqual(result["value"], {
            "requirements": question["question"].strip(),
            "search_terms": "Counts, visits, Ω, week, one",
        })
        evidence = request("evidence", {"question": question, "plan": result["value"], "source": [SOURCE]})
        self.post("preview", evidence)
        self.provider.assert_called_once()

    def test_old_recipe_keeps_its_original_schema_and_no_repairs(self):
        body = self.plan
        body["payload"]["version"] = "1.0.0"
        preview = self.post("preview", body)
        self.assertEqual(preview["schema"]["properties"]["search_terms"], {"type": "string"})
        self.provider.return_value = reply({**PLAN, "search_terms": ""})
        error = self.execute(body, preview["ticket"], 502)
        self.assertIn("plan.search_terms is blank", error["detail"])
        for version in ("9.0.0", None, [], {}):
            body["payload"]["version"] = version
            self.post("preview", body, 422)
        single = request("single", {"instruction": instruction(task())})
        single["payload"]["version"] = "1.0.0"
        self.post("preview", single, 422)
        self.provider.assert_called_once()

    def test_only_extraction_can_omit_a_formula(self):
        for extraction in (True, False):
            body = request("method", {
                "question": task(extraction),
                "source": [SOURCE],
                "evidence": {"facts": "Two and four", "pages": "1", "gaps": "none"},
            })
            self.provider.return_value = reply({"approach": "Read", "formulas": "", "checks": "Both weeks"})
            result = self.execute(body, self.post("preview", body)["ticket"], 200 if extraction else 502)
            if extraction:
                self.assertEqual(result["receipt"]["fallback"], ["formulas"])
                self.assertEqual(result["value"]["formulas"], "Not applicable for extraction.")
            else:
                self.assertIn("method.formulas is blank", result["detail"])
        self.assertEqual(self.provider.call_count, 2)

    def test_single_rejects_missing_answer_and_non_script_with_safe_detail(self):
        body = request("single", {"instruction": instruction(task(True)), "skillText": "Verify units."})
        solution = {"extracted_value": PRIVATE, "code": "print(c(2, 4))"}
        for field, raw in [
            ("extracted_value", " "), ("code", ""), ("code", "output.R"),
            ("code", "# " + PRIVATE), ("code", "None"), ("code", "```r\nprint(1)\n```"),
            ("code", "# nothing to print\n invisible(NULL) # placeholder"),
        ]:
            self.provider.return_value = reply({**solution, field: raw})
            result = self.execute(body, self.post("preview", body)["ticket"], 502)
            self.assertIn("single." + field, result["detail"])
        self.assertEqual(self.provider.call_count, 7)
        self.assertNotIn(PRIVATE, json.dumps(self.service.status()))

    def test_gate_binds_exact_preview_and_rejects_reuse(self):
        r = self.client.post("/api/ai/preview", json=self.plan)
        self.assertEqual(r.status_code, 403)
        ticket = self.post("preview", self.plan)["ticket"]
        self.execute(self.plan, ticket, 422, confirm=1)
        change = request("plan", {"question": {**task(), "question": "A different public question"}})
        self.execute(change, ticket, 409)
        self.provider.assert_not_called()
        ticket = self.post("preview", self.plan)["ticket"]
        self.execute(self.plan, ticket)
        self.execute(self.plan, ticket, 409)
        self.provider.assert_called_once()
        self.service.ceiling = 1
        self.execute(self.plan, self.post("preview", self.plan)["ticket"], 429)
        self.provider.assert_called_once()

    def test_private_material_or_nonempty_skeleton_never_reaches_provider(self):
        evidence = {"question": task(), "plan": PLAN, "source": [SOURCE]}
        extra = {**self.plan["payload"], "system": PRIVATE}
        for body in [
            {"operation": "solver", "payload": extra},
            request("judge", evidence),
            request("plan", {"question": task(), "rubrics": [PRIVATE]}),
            request("plan", {"question": {**task(), "referenceAnswer": PRIVATE}}),
            request("plan", {"question": {**task(True), "output": {"extracted_value": PRIVATE}}}),
            request("evidence", {**evidence, "source": [{**SOURCE, "feedback": PRIVATE}]}),
            request("evidence", {**evidence, "plan": {**PLAN, "criteria": PRIVATE}}),
            request("evidence", {**evidence, "source": [{**SOURCE, "page": True}]}),
            request("evidence", {**evidence, "source": [{**SOURCE, "text": "x" * 6401}]}),
            request("final", evidence),
        ]:
            self.post("preview", body, 422)
        self.assertEqual(self.service.status()["count"], 0)
        self.provider.assert_not_called()

    def test_invalid_model_responses_cannot_advance_or_expose_text(self):
        for value in [
            {**PLAN, "note": PRIVATE},
            {"requirements": PRIVATE},
            {**PLAN, "search_terms": None},
            {**PLAN, "requirements": "a" * 5001},
        ]:
            self.provider.return_value = reply(value)
            ticket = self.post("preview", self.plan)["ticket"]
            self.execute(self.plan, ticket, 502)
            self.execute(self.plan, ticket, 409)
        status = self.service.status()
        self.assertFalse(status["busy"])
        self.assertEqual(status["count"], 4)
        self.assertTrue(all(r["status"] == "failed" for r in status["recent"]))
        self.assertNotIn(PRIVATE, json.dumps(status))
