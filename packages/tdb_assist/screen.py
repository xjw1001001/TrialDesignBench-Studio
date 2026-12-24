"""Private draft diagnostics. The published TDB score and rubric stay unchanged."""
from __future__ import annotations


def _validate_keys(keys: list[str]) -> None:
    if (not isinstance(keys, list) or not 1 <= len(keys) <= 2
            or not all(isinstance(k, str) and k.strip() for k in keys)
            or len(set(keys)) != len(keys)):
        raise ValueError("Select one or two distinct key conclusions before the trial.")


def conclusion(rows: list[dict], keys: list[str]) -> dict:
    """Score explicit, preselected High Add outcomes for one answer."""
    _validate_keys(keys)
    if not isinstance(rows, list) or not rows or not all(
        isinstance(r, dict) and isinstance(r.get("id"), str) and r["id"].strip()
        and r.get("scoring", "Add") == "Add"
        and r.get("importance") in ("High", "Medium", "Low")
        and r.get("verdict") in ("pass", "fail", "unclear", "error")
        for r in rows
    ):
        raise ValueError("Supply one answer's Add criteria and validated verdicts.")
    by_id = {r["id"]: r for r in rows}
    if (len(rows) != len(by_id) or any(by_id.get(k, {}).get("importance") != "High" for k in keys)):
        raise ValueError("Key conclusions must identify unique High Add criteria in this version.")
    failed = [k for k in keys if by_id[k]["verdict"] == "fail"]
    unclear = [k for k in keys if by_id[k]["verdict"] in ("unclear", "error")]
    status = "fail" if failed else "unclear" if unclear else "pass"
    return {"status": status, "failed": failed, "unclear": unclear,
            "passed": len(keys) - len(failed) - len(unclear), "total": len(keys)}


def screen_models(models: list[str], attempts: list[dict], keys: list[str]) -> dict:
    """Screen one frozen draft, using the first completed answer for each selected model."""
    if (not isinstance(models, list) or len(models) != 2
            or not all(isinstance(m, str) and m and m.strip() == m for m in models)
            or models[0].casefold() == models[1].casefold()):
        raise ValueError("Choose two distinct strong model IDs.")
    _validate_keys(keys)
    if not isinstance(attempts, list):
        raise ValueError("Supply a list of completed attempts.")
    seen = {}
    template = None
    for item in attempts:
        model = item.get("model") if isinstance(item, dict) else None
        if model not in models or model in seen or item.get("requestedModel") != model:
            raise ValueError("Supply only the first result per selected model, without substitution.")
        rows = item.get("criteria")
        result = conclusion(rows, keys)
        signature = [(r["id"], r.get("text"), r["importance"], r.get("dimension")) for r in rows]
        if template is not None and template != signature:
            raise ValueError("Use the same frozen rubric for both answers.")
        template = signature
        weights = {"High": 3, "Medium": 2, "Low": 1}
        total = sum(weights[r["importance"]] for r in rows)
        earned = sum(weights[r["importance"]] for r in rows if r["verdict"] == "pass")
        seen[model] = dict(conclusion=result, score=earned / total,
                           uncertain=any(r["verdict"] in ("unclear", "error") for r in rows))
    solved = sum(r["conclusion"]["status"] == "pass" for r in seen.values())
    if len(seen) < 2:
        status = "pending"
    elif any(r["uncertain"] for r in seen.values()):
        status = "check_judging"
    elif solved == 2:
        status = "revise" if all(r["score"] >= 0.9 for r in seen.values()) else "check_partial"
    else:
        status = "verify_misses" if solved == 0 else "compare"
    return {"status": status, "models": seen}
