import copy
import io
import subprocess
import wave
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from uuid import uuid4

import pytest
from PIL import Image

from app.ai import AnalysisError, validate_analysis
from app.db import SessionLocal
from app.models import Child, Classroom, Job, Knowledge, Observation, Teacher, now
from app.workflow import claim_job, run_job


def create(client, **changes):
    payload = {
        "request_key": uuid4().hex,
        "child_id": "demo-child-1",
        "title": "真实材料测试",
        "notes": "幼儿把两块积木连接起来，尝试了三次后，桥面保持稳定。",
    }
    payload.update(changes)
    response = client.post("/api/observations", json=payload)
    assert response.status_code == 200, response.text
    return response.json(), payload


def run_next():
    claimed = claim_job()
    assert claimed
    run_job(*claimed)


def analyze_text(client, row):
    response = client.post(
        f"/api/observations/{row['id']}/privacy",
        json={"version": row["version"], "confirmed": True},
    )
    assert response.status_code == 200, response.text
    row = response.json()
    response = client.post(
        f"/api/observations/{row['id']}/analyze", json={"version": row["version"]}
    )
    assert response.status_code == 200
    run_next()
    return client.get(f"/api/observations/{row['id']}").json()


def test_idempotent_creation_and_conflict(client):
    row, payload = create(client)
    assert client.post("/api/observations", json=payload).json()["id"] == row["id"]
    payload["notes"] = "修改后的观察"
    assert client.post("/api/observations", json=payload).status_code == 409


def test_csrf_and_origin_protection(client):
    row, _ = create(client)
    url = f"/api/observations/{row['id']}/privacy"
    body = {"version": row["version"], "confirmed": True}
    assert (
        client.post(url, json=body, headers={"X-CSRF-Token": "wrong"}).status_code
        == 403
    )
    assert (
        client.post(
            url, json=body, headers={"Origin": "https://untrusted.example"}
        ).status_code
        == 403
    )


def test_class_and_role_isolation(client, db):
    db.add(Classroom(id="other-class", name="另一班"))
    db.commit()
    assert client.get("/api/children?class_id=other-class").status_code == 403
    assert client.get("/api/observations?class_id=other-class").status_code == 403
    teacher = db.get(Teacher, "demo-teacher")
    teacher.role = "viewer"
    db.commit()
    assert (
        client.post(
            "/api/observations",
            json={
                "request_key": uuid4().hex,
                "child_id": "demo-child-1",
                "title": "观察",
            },
        ).status_code
        == 403
    )


def test_consent_required(client, db):
    child = db.get(Child, "demo-child-1")
    child.consent = False
    db.commit()
    assert (
        client.post(
            "/api/observations",
            json={"request_key": uuid4().hex, "child_id": child.id, "title": "观察"},
        ).status_code
        == 403
    )


def test_version_conflict(client):
    row, _ = create(client)
    body = {
        "version": row["version"],
        "title": "第一次修改",
        "notes": "保留证据",
        "display_opt_in": False,
    }
    assert client.patch(f"/api/observations/{row['id']}", json=body).status_code == 200
    assert client.patch(f"/api/observations/{row['id']}", json=body).status_code == 409


def test_privacy_gate_and_text_pipeline(client):
    row, _ = create(client)
    assert (
        client.post(
            f"/api/observations/{row['id']}/analyze", json={"version": row["version"]}
        ).status_code
        == 422
    )
    row = analyze_text(client, row)
    assert row["stage"] == "review"
    assert row["analysis"]["mode"] == "assisted"
    analysis = row["analysis"]
    analysis["interpretations"] = [
        {
            "clue": "探究",
            "text": "观察到多次尝试不同连接方式。",
            "fact_ids": [analysis["facts"][0]["id"]],
            "knowledge_ids": ["framework-探究"],
        }
    ]
    response = client.post(
        f"/api/observations/{row['id']}/review",
        json={
            "version": row["version"],
            "analysis": analysis,
            "review_seconds": 30,
            "display_opt_in": True,
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["stage"] == "confirmed"


def test_raw_names_are_redacted(client):
    row, _ = create(client, notes="示例幼儿01说出了一个办法，联系电话13812345678。")
    row = analyze_text(client, row)
    assert "示例幼儿01" not in row["analysis"]["sources"][0]["text"]
    assert "13812345678" not in row["analysis"]["sources"][0]["text"]


def test_invalid_citations_and_quotes():
    sources = [{"id": "note", "text": "我再试一次", "time": None}]
    knowledge = [
        Knowledge(
            id="k", title="条目", clue="探究", sector=3, quote="依据", source="来源"
        )
    ]
    good = {
        "facts": [{"id": "f", "text": "再次尝试", "source_ids": ["note"]}],
        "supports": [],
        "quotes": [],
        "interpretations": [
            {
                "clue": "探究",
                "text": "多次尝试",
                "fact_ids": ["f"],
                "knowledge_ids": ["k"],
            }
        ],
    }
    assert validate_analysis(good, sources, knowledge)
    bad = copy.deepcopy(good)
    bad["interpretations"][0]["knowledge_ids"] = ["invented"]
    with pytest.raises(AnalysisError):
        validate_analysis(bad, sources, knowledge)
    bad = copy.deepcopy(good)
    bad["quotes"] = [{"text": "完全没有说过的话", "source_id": "note"}]
    with pytest.raises(AnalysisError):
        validate_analysis(bad, sources, knowledge)


def test_jobs_survive_restart_and_claim_once(client):
    row, _ = create(client)
    row = client.post(
        f"/api/observations/{row['id']}/privacy",
        json={"version": row["version"], "confirmed": True},
    ).json()
    client.post(
        f"/api/observations/{row['id']}/analyze", json={"version": row["version"]}
    )
    with ThreadPoolExecutor(max_workers=2) as executor:
        claims = list(executor.map(lambda _: claim_job(), range(2)))
    valid = [claim for claim in claims if claim]
    assert len(valid) == 1
    with SessionLocal() as db:
        job = db.get(Job, valid[0][0])
        job.lease_until = now() - timedelta(seconds=1)
        db.commit()
    resumed = claim_job()
    assert resumed and resumed[0] == valid[0][0] and resumed[1] != valid[0][1]
    run_job(*valid[0])
    run_job(*resumed)
    assert client.get(f"/api/observations/{row['id']}").json()["stage"] == "review"


def test_edited_input_cancels_stale_job(client):
    row, _ = create(client)
    row = client.post(
        f"/api/observations/{row['id']}/privacy",
        json={"version": row["version"], "confirmed": True},
    ).json()
    client.post(
        f"/api/observations/{row['id']}/analyze", json={"version": row["version"]}
    )
    claimed = claim_job()
    assert claimed
    client.patch(
        f"/api/observations/{row['id']}",
        json={"version": row["version"], "title": "已修改", "notes": "新的事实"},
    )
    run_job(*claimed)
    updated = client.get(f"/api/observations/{row['id']}").json()
    assert updated["title"] == "已修改" and updated["stage"] == "draft"


def test_display_export_authorization_and_formats(client, db):
    material = client.get("/api/materials?class_id=demo-class").json()[0]
    assert client.get(
        f"/api/materials/{material['id']}/export?format=pdf"
    ).content.startswith(b"%PDF")
    assert client.get(
        f"/api/materials/{material['id']}/export?format=png"
    ).content.startswith(b"\x89PNG")
    row = db.get(Observation, material["observation_id"])
    child = db.get(Child, row.child_id)
    child.display_consent = False
    db.commit()
    assert (
        client.get(f"/api/materials/{material['id']}/export?format=pdf").status_code
        == 403
    )


def test_followup_requires_actual_response(client):
    action = client.get("/api/actions?class_id=demo-class").json()[0]
    assert (
        client.patch(
            f"/api/actions/{action['id']}", json={"status": "completed", "response": ""}
        ).status_code
        == 422
    )
    assert (
        client.patch(
            f"/api/actions/{action['id']}",
            json={
                "status": "completed",
                "response": "幼儿试用了新的材料，并与同伴说明了自己的办法。",
            },
        ).status_code
        == 200
    )


@pytest.fixture(scope="module")
def media_files(tmp_path_factory):
    directory = tmp_path_factory.mktemp("media")
    image = directory / "sample.png"
    Image.new("RGB", (200, 150), "#90aa80").save(image)
    audio = directory / "sample.wav"
    with wave.open(str(audio), "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(16000)
        output.writeframes(b"\x00\x00" * 16000)
    video = directory / "sample.mp4"
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=c=green:s=160x120:r=2:d=1",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-y",
            str(video),
        ],
        check=True,
    )
    return {"image": image, "audio": audio, "video": video}


@pytest.mark.parametrize(
    "kind,index",
    [
        (kind, index)
        for kind in ["text", "image", "audio", "video"]
        for index in range(5)
    ],
)
def test_twenty_synthetic_material_paths(client, media_files, kind, index):
    row, _ = create(client, title=f"合成材料验收 {kind} {index}")
    if kind == "text":
        assert analyze_text(client, row)["stage"] == "review"
        return
    path = media_files[kind]
    response = client.post(
        f"/api/observations/{row['id']}/assets?version={row['version']}",
        files={"file": (path.name, path.read_bytes())},
    )
    assert response.status_code == 200, response.text
    row = response.json()
    assert row["assets"][0]["kind"] == kind
    assert (
        client.post(
            f"/api/observations/{row['id']}/prepare", json={"version": row["version"]}
        ).status_code
        == 200
    )
    run_next()
    row = client.get(f"/api/observations/{row['id']}").json()
    assert row["stage"] == "privacy_review", row
    asset = row["assets"][0]
    assert (
        client.post(
            f"/api/observations/{row['id']}/privacy",
            json={"version": row["version"], "confirmed": True},
        ).status_code
        == 422
    )
    response = client.post(
        f"/api/assets/{asset['id']}/privacy",
        json={
            "version": row["version"],
            "masks": [frame["masks"] for frame in asset["frames"]],
            "transcript": [],
            "confirmed": True,
        },
    )
    assert response.status_code == 200, response.text
    row = analyze_text(client, response.json())
    assert row["stage"] == "review"


def test_withdraw_revokes_access_and_deletes_derivatives(client):
    row = client.get("/api/observations/demo-observation-5").json()
    response = client.post(f"/api/children/{row['child_id']}/withdraw")
    assert response.status_code == 200, response.text
    assert client.get(f"/api/observations/{row['id']}").status_code == 404
    assert not any(
        material["observation_id"] == row["id"]
        for material in client.get("/api/materials?class_id=demo-class").json()
    )


def test_bad_upload_is_rejected(client):
    row, _ = create(client)
    response = client.post(
        f"/api/observations/{row['id']}/assets?version={row['version']}",
        files={"file": ("fake.png", b"not an image")},
    )
    assert response.status_code == 422


def test_shanghai_dates_round_trip(client):
    row, _ = create(client, observed_at="2026-11-10T10:30:00+08:00")
    assert row["observed_at"] == "2026-11-10T02:30:00+00:00"
    row, _ = create(client, observed_at="2026-11-10T10:30:00")
    assert row["observed_at"] == "2026-11-10T02:30:00+00:00"


def test_failed_job_reuses_request_on_retry(client, monkeypatch):
    row, _ = create(client)
    row = client.post(
        f"/api/observations/{row['id']}/privacy",
        json={"version": row["version"], "confirmed": True},
    ).json()
    endpoint = f"/api/observations/{row['id']}/analyze"
    assert client.post(endpoint, json={"version": row["version"]}).status_code == 200
    from app import workflow

    original = workflow.analyze

    def fail(*args):
        raise AnalysisError("模拟短暂失败")

    monkeypatch.setattr(workflow, "analyze", fail)
    run_next()
    failed = client.get(f"/api/observations/{row['id']}").json()
    assert failed["jobs"][0]["status"] == "failed"
    assert client.post(endpoint, json={"version": row["version"]}).status_code == 200
    monkeypatch.setattr(workflow, "analyze", original)
    run_next()
    recovered = client.get(f"/api/observations/{row['id']}").json()
    assert recovered["stage"] == "review" and len(recovered["jobs"]) == 1


def test_quote_source_must_match_exact_record():
    data = {
        "facts": [{"id": "f", "text": "原始事实", "source_ids": ["a"]}],
        "interpretations": [],
        "supports": [],
        "quotes": [{"text": "我想再试一次", "source_id": "b"}],
    }
    with pytest.raises(AnalysisError):
        validate_analysis(
            data,
            [{"id": "a", "text": "我想再试一次"}, {"id": "b", "text": "另外一句"}],
            [],
        )


def test_stale_worker_does_not_cancel_new_owner(client, monkeypatch):
    row, _ = create(client)
    row = client.post(
        f"/api/observations/{row['id']}/privacy",
        json={"version": row["version"], "confirmed": True},
    ).json()
    client.post(
        f"/api/observations/{row['id']}/analyze", json={"version": row["version"]}
    )
    claimed = claim_job()
    assert claimed
    from app import workflow

    original = workflow.analyze

    def ownership_changes(db, observation):
        result = original(db, observation)
        with SessionLocal() as other:
            job = other.get(Job, claimed[0])
            job.lease_token = "new-worker-token"
            job.lease_until = now() + timedelta(seconds=120)
            other.commit()
        return result

    monkeypatch.setattr(workflow, "analyze", ownership_changes)
    run_job(*claimed)
    with SessionLocal() as db:
        job = db.get(Job, claimed[0])
        assert job.status == "running" and job.lease_token == "new-worker-token"
        assert db.get(Observation, row["id"]).stage == "processing"


def test_browser_recording_without_duration_metadata(client, media_files, tmp_path):
    recording = tmp_path / "browser-recording.webm"
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-i",
            str(media_files["audio"]),
            "-c:a",
            "libopus",
            "-f",
            "webm",
            "-live",
            "1",
            "-y",
            str(recording),
        ],
        check=True,
    )
    row, _ = create(client)
    response = client.post(
        f"/api/observations/{row['id']}/assets?version={row['version']}",
        files={"file": (recording.name, recording.read_bytes())},
    )
    assert response.status_code == 200, response.text
    row = response.json()
    assert 0 < row["assets"][0]["duration"] < 2
    client.post(
        f"/api/observations/{row['id']}/prepare", json={"version": row["version"]}
    )
    run_next()
    row = client.get(f"/api/observations/{row['id']}").json()
    assert row["stage"] == "privacy_review"
    response = client.get(row["assets"][0]["url"])
    assert response.headers["content-type"].startswith("audio/wav")
    assert response.content.startswith(b"RIFF")


def test_failed_preprocessing_derivatives_are_removed(client, media_files, monkeypatch):
    from app import workflow
    from app.media import MediaError, Storage

    row, _ = create(client)
    image = media_files["image"]
    row = client.post(
        f"/api/observations/{row['id']}/assets?version={row['version']}",
        files={"file": (image.name, image.read_bytes())},
    ).json()
    asset_id = row["assets"][0]["id"]
    partial_key = f"{asset_id}/frame-0-raw.jpg"

    def partial_failure(asset):
        Storage().put(partial_key, b"partial derivation")
        raise MediaError("模拟处理过程中断")

    monkeypatch.setattr(workflow, "prepare_asset", partial_failure)
    client.post(
        f"/api/observations/{row['id']}/prepare", json={"version": row["version"]}
    )
    run_next()
    assert Storage().exists(partial_key)
    assert client.post(f"/api/children/{row['child_id']}/withdraw").status_code == 200
    assert not Storage().exists(partial_key)


def test_concurrent_analysis_submissions_reuse_job(client):
    row, _ = create(client)
    row = client.post(
        f"/api/observations/{row['id']}/privacy",
        json={"version": row["version"], "confirmed": True},
    ).json()

    def submit(_):
        return client.post(
            f"/api/observations/{row['id']}/analyze", json={"version": row["version"]}
        )

    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(executor.map(submit, range(2)))
    assert all(response.status_code == 200 for response in responses), [
        response.text for response in responses
    ]
    with SessionLocal() as db:
        assert (
            db.query(Job).filter_by(observation_id=row["id"], kind="analyze").count()
            == 1
        )
