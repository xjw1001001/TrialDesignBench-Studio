"""Studio adapters for local R checks and the read-only TDB review panel."""
from __future__ import annotations

import json
import time
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import ConfigDict, Field, ValidationError

from packages.tdb_assist import panel
from packages.tdb_assist.r_verify import verify_r
from packages.tdb_assist.wire import Record, Text

from .ai_provider import Provider
from .ai_service import _fingerprint, _require


ACTIONS = {"r-verify", "panel-preview", "panel-run", "panel-import", "panel-decision"}
_EXTERNAL = Provider("external", "http://local", "", "External reviewers")
_SCOPE = (
    " The supplied prompts and excerpts may be a subset of a larger case. Preserve the original "
    "prompt IDs. Do not flag numbering gaps, infer that other questions are absent, or claim "
    "complete coverage. Keep findings specific to the supplied questions. For a suggested gap "
    "describe only what is missing from this selection. Studio v1 scores Add only. Do not flag "
    "the absence of Deduct rows. Express required behavior as affirmative Add criteria. "
    "An explicit method is appropriate if multiple acceptable approximations otherwise yield "
    "different targets. Distinguish a reviewer-specified calculation from a protocol claim. "
    "Human approval is required."
)
_Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
_Decision = Literal["applied", "declined", "skipped", "not confirmed"]


class _Finding(Record):
    # Only these fields from a settled row can influence a new panel.
    model_config = ConfigDict(extra="ignore")
    trial: _Digest
    id: _Digest
    support: list[_Digest] = Field(max_length=1024)
    prompt: Text
    where: Text
    severity: Text
    summary: Text


class _Prior(_Finding):
    decision: _Decision


class _Pending(_Finding):
    verification: Literal["pending"]
    reopened: bool
    needs_r: bool


class _Choice(Record):
    finding: dict
    verdict: Literal["confirmed", "not confirmed", "unverified"]
    reason: Text
    verifiedBy: str = Field(default="", max_length=16000)
    level: Literal["Highly", "Moderate", "Low"] = "Low"
    decision: _Decision


def _decide(body):
    pick = _Choice.model_validate(body)
    _Pending.model_validate(pick.finding)
    verified = panel.adjudicate(pick.finding, verdict=pick.verdict, reason=pick.reason,
                                level=pick.level, verified_by=pick.verifiedBy)
    return panel.remember(verified, decision=pick.decision, reason=pick.reason)


class _Input(Record):
    trialId: Text
    context: str = Field(default="", max_length=256)
    prompts: list[dict]
    evidence: list[Text]
    checks: list[dict] = Field(default_factory=list, max_length=64)
    prior: list[_Prior] = Field(default_factory=list, max_length=1000)
    rereview: bool = False
    offline: bool = False


class _Run(_Input):
    ticket: Text
    confirm: bool
    approved: list[str]


class _Import(_Input):
    requestHash: _Digest
    replies: dict[str, dict]


class _PreviewReady(Exception):
    """Exit the package's approval callback before it can schedule any calls."""


class _Panel:
    def __init__(self, service, action, body):
        self.service = service
        cls = {"panel-preview": _Input, "panel-run": _Run, "panel-import": _Import}[action]
        self.data = data = cls.model_validate(body)
        self.roles = panel.REVIEW_AGAIN if data.rereview or data.prior else panel.FIRST
        if isinstance(data, _Run):
            _require(not data.offline and data.confirm and data.approved == list(self.roles),
                     "Review and confirm each panel request before sending.")
        if isinstance(data, _Import):
            _require(data.offline and set(data.replies) == set(self.roles),
                     "Import one reply per reviewer from this external panel.")
        self.prior = [r.model_dump() for r in data.prior]
        self.requests = {}
        self.receipts = {}
        self.reserved = False

    def _approve(self, preview):
        # The package prepares and approves all roles before launching its thread pool.
        # Bind the entire batch including the locally held trial and decision history.
        role = preview.operation.removeprefix("review_")
        _require(role == self.roles[len(self.requests)], "The review panel changed. Preview again.", 409)
        system = preview.system + _SCOPE
        self.requests[role] = dict(
            role=role, system=system, content=preview.content, schema=json.loads(preview.schema_json),
            characters=len(system) + len(preview.content) + len(preview.schema_json),
        )
        if len(self.requests) < len(self.roles):
            return True
        data, service = self.data, self.service
        with service.lock:
            self.cfg = cfg = _EXTERNAL if data.offline else service._config("critic")
            self.limit = None if data.offline or service.plan.current else service.limits["questions"]
            for request in self.requests.values():
                request["requestHash"] = _fingerprint([cfg.kind, cfg.base_url, cfg.model, self.limit, request])
            binding = ["panel", data.trialId, self.prior, [r["requestHash"] for r in self.requests.values()]]
            if data.context:
                binding.append(data.context)  # Local revision, pages and protocol identity.
            self.digest = _fingerprint(binding)
            if isinstance(data, _Run):
                self.token = service._reserve(data.ticket, self.digest, cfg, len(self.roles))
                self.reserved = True
            elif isinstance(data, _Import):
                _require(self.digest == data.requestHash,
                         "This reply file belongs to a different panel. Export a fresh review.", 409)
            else:
                self.preview = dict(ticket="" if data.offline else service._ticket(self.digest),
                                    model=cfg.model, maxTokens=self.limit, requestHash=self.digest,
                                    status=service.status(), requests=list(self.requests.values()))
                raise _PreviewReady
            for role, request in self.requests.items():
                self.receipts[role] = service._receipt(cfg, "review_" + role, request["requestHash"])
        return True

    def _complete(self, preview):
        role = preview.operation.removeprefix("review_")
        request, receipt = self.requests[role], self.receipts[role]
        started = time.monotonic()
        try:
            if isinstance(self.data, _Import):
                return self.data.replies[role]
            if not self.reserved:
                raise RuntimeError("Panel calls require confirmation.")
            return self.service._complete(self.cfg, self.token, request["system"], request["content"],
                                          request["schema"], self.limit, receipt)
        finally:
            receipt["elapsedMs"] = round((time.monotonic() - started) * 1000)

    def run(self):
        data = self.data
        case = dict(trial_id=data.trialId, comparison=dict(trial_id=data.trialId, prompts=data.prompts))
        try:
            result = panel.review_panel(case, data.evidence, approve=self._approve, complete=self._complete,
                                        prior=self.prior, rereview=data.rereview, r_checks=data.checks or None)
            for receipt in self.receipts.values():
                receipt["status"] = "completed"
            return dict(value=result, receipts=list(self.receipts.values()))
        except _PreviewReady:
            return self.preview
        except (RuntimeError, ValueError, RecursionError):
            if self.reserved:
                raise HTTPException(502, "The panel could not validate all replies. Check usage before retrying. "
                                    "No findings were applied.") from None
            raise
        finally:
            if self.reserved:
                with self.service.lock:
                    self.service.recent.extendleft(self.receipts.values())
                    self.service.busy = False


def review_action(service, action, body):
    try:
        if action == "r-verify":
            _require(set(body) == {"checks"}, "Supply only the numeric verification checks.")
            return verify_r(body["checks"])
        if action == "panel-decision":
            return _decide(body)
        return _Panel(service, action, body).run()
    except ValidationError:
        # Never reflect the value of a private input or provider response.
        raise HTTPException(422, "Check the review fields, question format and numerical inputs.") from None
    except RuntimeError as exc:
        # Provider failures have already been handled inside the reserved panel.
        raise HTTPException(503, str(exc)[:320]) from None
    except OSError:
        raise HTTPException(503, "Check local R installation and temporary folder access.") from None
