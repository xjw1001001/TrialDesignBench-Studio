"""Only the upstream calibration directory enters the archive."""

import io
import json
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from .model import DIMENSIONS, FIELDS, verify_record


def archive(record):
    # The signed bundle binds the assignment through its frozen version. Recheck
    # that link before using the rubric, source or split to build any ZIP paths.
    item, rows = verify_record(record, require_signed=True)
    # A second review of identical input is a separate handoff. Bind the directory
    # to the exact signed edition so its predecessor's report cannot pass as a new run.
    qid = "Q-" + record["panels"][0]["signed"]["digest"][:24]
    question = {
        "id": qid,
        "design_element": item.element,
        "question": item.prompt,
        "question_type": item.kind,
    }
    rubrics = []
    for dimension in (*DIMENSIONS, ""):
        criteria = [
            {
                "criterion_id": c.id,
                "criterion": c.text,
                "scoring": c.scoring,
                "importance": c.importance,
            }
            for c in item.criteria
            if c.dimension == dimension
        ]
        if criteria:
            rubrics.append(
                {"artifact": "output.json", "dimension": dimension, "criteria": criteria}
            )
    source = "\n".join(
        [
            item.trial,
            item.sourceVersion,
            item.source,
            *(f"{c.id} ({c.basis}) {c.evidence}" for c in item.criteria),
        ]
    )
    stream = io.BytesIO()
    with ZipFile(stream, "w") as z:

        def write(path, data):
            if not isinstance(data, str):
                data = json.dumps(data, indent=2, ensure_ascii=False)
            z.writestr(ZipInfo(f"{qid}/{path}"), data + "\n", compress_type=ZIP_DEFLATED)

        write(
            "question.json",
            {
                "question": dict(question, design_element_other=""),
                "rubrics": rubrics,
                "source": source,
            },
        )
        for i, row in enumerate(rows):
            answer = row["answer"]
            path = f"a-{i + 1:02d}/"
            if item.kind == "derivation_required":
                output = {"dimensions": {k: answer[k] for k in FIELDS}}
                write(path + "output.R", answer["code"])
            else:
                output = {"extracted_value": answer["extracted_value"]}
            write(path + "output.json", {"output": [dict(question, output=output)]})
            labels = {
                cid: {"expected": value["final"]["verdict"], "rationale": value["final"]["reason"]}
                for cid, value in row["results"].items()
            }
            description = item.variants[i - 1].description if i else "Reference answer"
            write(
                path + "labels.json",
                {
                    "description": description,
                    "split": item.split,
                    "reviewers": record["data"]["reviewers"],
                    "labels": labels,
                },
            )
    return stream.getvalue()
