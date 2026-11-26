import copy
import io
import json
from uuid import uuid4

import pytest
from PIL import Image

from app import ai
from app.config import settings
from app.models import Observation
from app.workflow import claim_job, run_job


def run_next():
    claimed = claim_job()
    assert claimed
    run_job(*claimed)


def test_photo_generates_record_without_manual_fields_and_preserves_review(
    client, monkeypatch
):
    monkeypatch.setattr(settings(), "ai_mode", "live")
    # This scenario specifically verifies an empty knowledge library; the app now
    # ships source-checked research entries, so remove them explicitly here.
    from app.db import SessionLocal
    from app.models import Knowledge
    with SessionLocal() as db:
        db.query(Knowledge).delete()
        db.commit()

    def chat(model, messages, *, purpose="text", **kwargs):
        if purpose == "vision":
            content = messages[0]["content"]
            assert "左侧" in content[0]["text"]
            label = next(
                item["text"]
                for item in content
                if item.get("text", "").startswith("source_id=")
            )
            return {
                "visual_facts": [
                    {
                        "source_id": label.split(",")[0].split("=")[1],
                        "text": "画面中可见积木排列。",
                    }
                ]
            }
        payload = json.loads(messages[-1]["content"])
        assert not payload["knowledge"]
        assert payload["sources"][0]["text"] == ""
        frame_id = next(item["id"] for item in payload["sources"] if ":f" in item["id"])
        return {
            "facts": [
                {"id": "f1", "text": "画面中可见积木排列。", "source_ids": [frame_id]}
            ],
            "record": {
                "title": "积木的排列",
                "activity": "建构区",
                "summary": "画面中可见积木排列。",
                "fact_ids": ["f1"],
            },
            "interpretations": [],
            "quotes": [],
            "supports": [],
            "story": {"notice": "画面中可见积木排列。", "recognize": "", "respond": ""},
        }

    monkeypatch.setattr(ai, "chat", chat)
    payload = {
        "request_key": uuid4().hex,
        "child_id": "demo-child-1",
        "auto_draft": True,
        "subject_hint": "左侧",
    }
    response = client.post("/api/observations", json=payload)
    assert response.status_code == 200, response.text
    row = response.json()
    assert row["activity"] == "待AI识别"
    content = io.BytesIO()
    Image.new("RGB", (96, 64), "red").save(content, "JPEG")
    response = client.post(
        f"/api/observations/{row['id']}/assets?version={row['version']}",
        files={"file": ("synthetic.jpg", content.getvalue(), "image/jpeg")},
    )
    assert response.status_code == 200
    row = response.json()
    client.post(
        f"/api/observations/{row['id']}/prepare", json={"version": row["version"]}
    )
    run_next()
    row = client.get(f"/api/observations/{row['id']}").json()
    response = client.post(
        f"/api/assets/{row['assets'][0]['id']}/privacy",
        json={
            "version": row["version"],
            "masks": [[]],
            "transcript": [],
            "confirmed": True,
        },
    )
    assert response.status_code == 200, response.text
    row = response.json()
    row = client.post(
        f"/api/observations/{row['id']}/privacy",
        json={"version": row["version"], "confirmed": True},
    ).json()
    assert (
        client.post(
            f"/api/observations/{row['id']}/analyze", json={"version": row["version"]}
        ).status_code
        == 200
    )
    run_next()
    row = client.get(f"/api/observations/{row['id']}").json()
    assert row["stage"] == "review", row
    assert row["title"] == "积木的排列"
    assert row["notes"] == ""
    assert row["analysis"]["record"]["summary"] == "画面中可见积木排列。"
    assert "核验知识资料" in row["analysis"]["notice"]
    assert row["provenance"]["auto_draft"] is True
    assert client.post("/api/observations", json=payload).json()["id"] == row["id"]
    analysis = copy.deepcopy(row["analysis"])
    analysis["record"]["title"] = "教师核对后的标题"
    analysis["record"]["activity"] = "其他活动"
    response = client.post(
        f"/api/observations/{row['id']}/review",
        json={"version": row["version"], "analysis": analysis},
    )
    assert response.status_code == 200, response.text
    assert response.json()["title"] == "教师核对后的标题"
    assert response.json()["activity"] == "其他活动"
    assert response.json()["notes"] == ""
    assert client.post("/api/observations", json=payload).json()["id"] == row["id"]


@pytest.mark.parametrize(
    "field,value", [("title", " "), ("activity", "随意分类"), ("fact_ids", ["unknown"])]
)
def test_generated_record_requires_valid_metadata_and_evidence(field, value):
    analysis = {
        "facts": [{"id": "f1", "text": "尝试连接两块积木", "source_ids": ["note"]}],
        "interpretations": [],
        "quotes": [],
        "supports": [],
        "record": {
            "title": "连接积木",
            "activity": "建构区",
            "summary": "尝试连接两块积木",
            "fact_ids": ["f1"],
        },
    }
    analysis["record"][field] = value
    with pytest.raises(ai.AnalysisError):
        ai.validate_analysis(analysis, [{"id": "note", "text": "尝试连接两块积木"}], [])


def test_auto_draft_requires_observation_material(client, db, monkeypatch):
    call = lambda *args, **kwargs: pytest.fail("空素材不得调用模型")
    monkeypatch.setattr(ai, "chat", call)
    response = client.post(
        "/api/observations",
        json={
            "request_key": uuid4().hex,
            "child_id": "demo-child-1",
            "auto_draft": True,
        },
    )
    assert response.status_code == 200
    with pytest.raises(ai.AnalysisError, match="请添加"):
        ai.analyze(db, db.get(Observation, response.json()["id"]))
    assert (
        client.post(
            "/api/observations",
            json={"request_key": uuid4().hex, "child_id": "demo-child-1"},
        ).status_code
        == 422
    )
