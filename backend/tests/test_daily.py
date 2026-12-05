import hashlib
import io
from datetime import timedelta
from zipfile import ZipFile

import httpx
import pytest
from fastapi.testclient import TestClient

from app import ai, daily, daily_delivery, dingtalk_bridge
from app.config import settings
from app.db import SessionLocal
from app.main import app
from app.models import (
    Child,
    Classroom,
    DailyBatch,
    DailyRecord,
    GuardianBinding,
    GuardianVerification,
    LogDelivery,
    LoginSession,
    Teacher,
    TeacherConnection,
    now,
)
from app.security import session_hash

CLASS_ID = "miya-class"
DAY = "2026-11-10"


@pytest.fixture
def miya(client):
    with SessionLocal() as db:
        db.add(Classroom(id=CLASS_ID, name="米芽班"))
        teacher = db.get(Teacher, "demo-teacher")
        teacher.class_ids = ["demo-class", CLASS_ID]
        teacher.ding_user_id = "test-teacher"
        second = Teacher(
            id="teacher-two",
            name="乙老师",
            ding_user_id="test-two",
            role="teacher",
            class_ids=[CLASS_ID],
        )
        db.add(second)
        for teacher_id in [teacher.id, second.id]:
            db.add(
                TeacherConnection(
                    teacher_id=teacher_id,
                    status="ready",
                    profile="test-corp:" + teacher_id,
                    generation="gen-" + teacher_id,
                )
            )
        for index in range(2):
            child_id = f"miya-test-{index}"
            db.add(
                Child(
                    id=child_id,
                    class_id=CLASS_ID,
                    code=f"{index + 1:02d}",
                    name=f"测试幼儿{index}",
                    consent=True,
                )
            )
            for parent in range(2):
                binding = GuardianBinding(
                    id=f"g-{index}-{parent}",
                    class_id=CLASS_ID,
                    child_id=child_id,
                    name=f"测试家长{parent}",
                    recipient_id=f"recipient-{index}-{parent}",
                    source="synthetic-test",
                    scope="test-corp",
                )
                db.add(binding)
                for teacher_id in [teacher.id, second.id]:
                    db.add(
                        GuardianVerification(
                            teacher_id=teacher_id,
                            binding_id=binding.id,
                            generation="gen-" + teacher_id,
                            binding_version=1,
                        )
                    )
        db.commit()
    return client


def save(client, child="miya-test-0", **overrides):
    rows = client.get(f"/api/daily/records?class_id={CLASS_ID}&day={DAY}").json()
    current = next(row for row in rows if row["child_id"] == child)
    payload = {
        **current,
        "attendance": "present",
        "measurements": dict.fromkeys(daily.MEASUREMENTS, "unmeasured"),
    }
    payload.update(overrides)
    response = client.put(f"/api/daily/records/{child}?day={DAY}", json=payload)
    assert response.status_code == 200, response.text
    return response.json()


def prepared(client):
    save(client)
    save(client, "miya-test-1", attendance="absent")
    return generate(client)


def generate(client, **overrides):
    payload = {
        "class_id": CLASS_ID,
        "day": DAY,
        "request_key": "test-" + hashlib.sha256(str(now()).encode()).hexdigest(),
    }
    payload.update(overrides)
    response = client.post("/api/daily/batches", json=payload)
    assert response.status_code == 200, response.text
    return response.json()


def approve(client, batch):
    response = client.post(
        f"/api/daily/batches/{batch['id']}/approve",
        json={
            "version": batch["version"],
            "review_hash": batch["review_hash"],
            "confirmed": True,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def send(client, batch):
    return client.post(
        f"/api/daily/batches/{batch['id']}/send",
        json={
            "version": batch["version"],
            "review_hash": batch["review_hash"],
            "confirmed": True,
        },
    )


def other_client():
    raw = "test-only-teacher-two-token"
    with SessionLocal() as db:
        db.add(
            LoginSession(
                token_hash=session_hash(raw),
                teacher_id="teacher-two",
                csrf_token="test-csrf",
                expires_at=now() + timedelta(hours=1),
            )
        )
        db.commit()
    result = TestClient(app)
    result.headers["Cookie"] = "compass_session=" + raw
    result.headers["X-CSRF-Token"] = "test-csrf"
    return result


def test_daily_defaults_have_no_random_measurements(miya):
    rows = miya.get(f"/api/daily/records?class_id={CLASS_ID}&day={DAY}").json()
    assert len(rows) == 2
    for row in rows:
        assert row["fields"]["stool_count"] is None
        assert row["fields"]["temperature_morning"] == ""
        assert row["attendance"] == "unconfirmed"
        assert set(row["measurements"].values()) == {"pending"}


def test_zero_and_out_of_prefill_temperature_are_preserved(miya):
    fields = daily.defaults()
    fields.update(stool_count=0, temperature_morning="38.5", temperature_noon="36.6")
    row = save(
        miya, fields=fields, measurements=dict.fromkeys(daily.MEASUREMENTS, "measured")
    )
    assert row["fields"]["stool_count"] == 0
    assert row["fields"]["temperature_morning"] == "38.5"


def test_version_conflict_preserves_first_edit(miya):
    first = save(miya)
    stale = {**first, "version": 0}
    assert (
        miya.put(
            f"/api/daily/records/{first['child_id']}?day={DAY}", json=stale
        ).status_code
        == 409
    )


def test_absence_missing_and_missing_measurements_block_approval(miya):
    save(miya, measurements=dict.fromkeys(daily.MEASUREMENTS, "pending"))
    batch = generate(miya)
    assert batch["snapshot"]["blockers"]
    assert batch["snapshot"]["documents"][0]["issues"]
    assert (
        miya.post(
            f"/api/daily/batches/{batch['id']}/approve",
            json={"version": 1, "review_hash": batch["review_hash"], "confirmed": True},
        ).status_code
        == 409
    )


def test_batch_word_is_single_original_table_and_idempotent(miya):
    batch = prepared(miya)
    assert len(batch["snapshot"]["documents"]) == 1
    assert len(batch["snapshot"]["absent"]) == 1
    assert len(batch["snapshot"]["documents"][0]["recipients"]) == 2
    response = miya.get(batch["snapshot"]["documents"][0]["url"])
    assert response.status_code == 200
    with ZipFile(io.BytesIO(response.content)) as package:
        text = package.read("word/document.xml").decode()
        assert "测试幼儿0" in text
        assert "None" not in text
        assert text.count("<w:tbl>") == 1
    second = generate(miya, request_key="fixed-duplicate-request")
    repeated = generate(miya, request_key="fixed-duplicate-request")
    assert second["id"] == repeated["id"]


def test_edited_record_invalidates_approved_batch(miya):
    batch = approve(miya, prepared(miya))
    save(miya, notes="教师核对后修订的实际片段")
    assert send(miya, batch).status_code == 409


def test_guardian_change_requires_new_verification_and_preview(miya):
    batch = approve(miya, prepared(miya))
    response = miya.patch(
        "/api/daily/guardians/g-0-0", json={"version": 1, "enabled": False}
    )
    assert response.status_code == 200
    assert send(miya, batch).status_code == 409


def test_sender_must_own_batch(miya):
    batch = prepared(miya)
    other = other_client()
    assert (
        other.post(
            f"/api/daily/batches/{batch['id']}/approve",
            json={"version": 1, "review_hash": batch["review_hash"], "confirmed": True},
        ).status_code
        == 403
    )


def test_cross_teacher_duplicate_queue_and_retry_submission(miya):
    original = approve(miya, prepared(miya))
    other = other_client()
    second = approve(other, generate(other))
    first = send(miya, original)
    assert first.status_code == 200
    assert send(miya, original).status_code == 200
    response = send(other, second)
    assert response.status_code == 200
    assert {item["status"] for item in response.json()["deliveries"]} == {"duplicate"}
    with SessionLocal() as db:
        assert db.query(LogDelivery).filter_by(batch_id=original["id"]).count() == 2


def test_edit_is_blocked_while_delivery_pending(miya):
    batch = approve(miya, prepared(miya))
    assert send(miya, batch).status_code == 200
    row = miya.get(f"/api/daily/records?class_id={CLASS_ID}&day={DAY}").json()[0]
    assert (
        miya.put(
            f"/api/daily/records/{row['child_id']}?day={DAY}", json=row
        ).status_code
        == 409
    )


def test_delivery_uses_exact_file_identity_and_recipient(miya, monkeypatch):
    batch = approve(miya, prepared(miya))
    send(miya, batch)
    calls = []
    monkeypatch.setattr(daily_delivery, "inspect_identity", lambda teacher: {})

    def fake_send(teacher_id, arguments, **kwargs):
        calls.append((teacher_id, arguments, kwargs))
        assert kwargs["profile"] == "test-corp:demo-teacher"
        assert arguments[arguments.index("--open-dingtalk-id") + 1] in {
            "recipient-0-0",
            "recipient-0-1",
        }
        from pathlib import Path

        assert (
            Path(kwargs["cwd"]) / arguments[arguments.index("--file") + 1]
        ).is_file()
        return {"success": True, "data": {"openMessageId": "synthetic-receipt"}}

    monkeypatch.setattr(daily_delivery, "run_dws", fake_send)
    assert daily_delivery.process_next()
    assert daily_delivery.process_next()
    assert not daily_delivery.process_next()
    assert len(calls) == 2
    result = miya.get(f"/api/daily/batches/{batch['id']}").json()
    assert result["status"] == "sent"


def test_crash_marks_unknown_and_never_resends(miya):
    batch = approve(miya, prepared(miya))
    send(miya, batch)
    with SessionLocal() as db:
        for item in db.query(LogDelivery):
            item.status = "inflight"
            item.lease_until = now() - timedelta(minutes=1)
        db.commit()
    assert not daily_delivery.process_next()
    result = miya.get(f"/api/daily/batches/{batch['id']}").json()
    assert {item["status"] for item in result["deliveries"]} == {"unknown"}
    assert (
        miya.post(
            f"/api/daily/deliveries/{result['deliveries'][0]['id']}/retry"
        ).status_code
        == 409
    )


def test_withdraw_removes_documents_bindings_and_pending_sends(miya):
    batch = approve(miya, prepared(miya))
    send(miya, batch)
    url = batch["snapshot"]["documents"][0]["url"]
    response = miya.post("/api/children/miya-test-0/withdraw")
    assert response.status_code == 200, response.text
    assert miya.get(url).status_code == 404
    assert not daily_delivery.process_next()
    with SessionLocal() as db:
        assert db.query(GuardianBinding).filter_by(child_id="miya-test-0").count() == 0
        assert db.query(DailyRecord).filter_by(child_id="miya-test-0").count() == 0


def test_class_permissions_cover_daily_documents_and_bindings(miya):
    batch = prepared(miya)
    with SessionLocal() as db:
        teacher = db.get(Teacher, "demo-teacher")
        teacher.class_ids = ["demo-class"]
        db.commit()
    assert (
        miya.get(f"/api/daily/records?class_id={CLASS_ID}&day={DAY}").status_code == 403
    )
    assert miya.get(batch["snapshot"]["documents"][0]["url"]).status_code == 403
    assert miya.get(f"/api/daily/guardians?class_id={CLASS_ID}").status_code == 403


def test_connection_generation_change_requires_new_batch(miya):
    batch = prepared(miya)
    with SessionLocal() as db:
        connection = db.get(TeacherConnection, "demo-teacher")
        connection.generation = "new-authorization"
        db.commit()
    response = miya.post(
        f"/api/daily/batches/{batch['id']}/approve",
        json={"version": 1, "review_hash": batch["review_hash"], "confirmed": True},
    )
    assert response.status_code == 409


def test_extraction_proposes_then_applies_only_confirmed_fields(miya, monkeypatch):
    monkeypatch.setattr(
        "app.daily_routes.chat",
        lambda *args, **kwargs: {
            "updates": [
                {
                    "code": "01",
                    "evidence": "幼儿01晨检36.7",
                    "attendance": None,
                    "changes": [
                        {
                            "field": "temperature_morning",
                            "value": "36.7",
                            "evidence": "幼儿01晨检36.7",
                        }
                    ],
                    "notes": "",
                }
            ],
            "questions": [],
        },
    )
    result = miya.post(
        "/api/daily/extract",
        json={"class_id": CLASS_ID, "day": DAY, "text": "测试幼儿0晨检36.7"},
    )
    assert result.status_code == 200, result.text
    before = miya.get(f"/api/daily/records?class_id={CLASS_ID}&day={DAY}").json()
    assert before[0]["version"] == 0
    applied = miya.post(
        f"/api/daily/extractions/{result.json()['extraction_id']}/apply",
        json={"versions": {row["child_id"]: row["version"] for row in before}},
    )
    assert applied.status_code == 200, applied.text
    first = applied.json()[0]
    assert first["fields"]["temperature_morning"] == "36.7"
    assert first["fields"]["stool_count"] is None
    assert first["measurements"]["temperature_noon"] == "pending"
    assert first["attendance"] == "unconfirmed"


def test_class_log_scopes_other_children_then_previews_original_word(miya, monkeypatch):
    from app.agent_runtime import context
    from app.daily_routes import EXTRACTION_SCHEMA

    def no_dingtalk(*args, **kwargs):
        pytest.fail('Log drafting and Word preview must not call DingTalk')

    monkeypatch.setattr(dingtalk_bridge, 'run_dws', no_dingtalk)
    monkeypatch.setattr('app.daily_routes.run_dws', no_dingtalk)
    with SessionLocal() as db:
        db.add(Child(id='miya-test-2', class_id=CLASS_ID, code='03', name='测试幼儿2', consent=True))
        db.commit()

    def change(field, value, quote):
        return {'field': field, 'value': value, 'evidence': quote}

    def extract_with_skill(_model, messages, **kwargs):
        assert 'miya-daily-log' in messages[0]['content'] and 'group_updates' in messages[0]['content']
        assert kwargs['schema'] is EXTRACTION_SCHEMA
        assert context.get()['role'] == 'daily' and context.get()['ephemeral_override']
        assert '测试幼儿' not in messages[1]['content']
        timed = '晨检' in messages[1]['content']
        temperature = '晨检39.5度' if timed else '39.5度'
        return {'updates': [
            {'code': '01', 'evidence': f'幼儿01发烧了，{temperature}', 'attendance': None,
             'changes': [change('health', ['其他'], '幼儿01发烧了'),
                         change('health_other', '发烧', '幼儿01发烧了'),
                         change('temperature_morning', '39.5', temperature),
                         change('stool_count', 0, '大便他没拉')], 'notes': ''},
            {'code': '03', 'evidence': '幼儿03今天请假', 'attendance': 'absent', 'changes': [], 'notes': ''},
        ], 'group_updates': [
            {'scope': 'all', 'except_codes': [], 'evidence': '每个小朋友都正常', 'attendance': None,
             'changes': [change('health', ['正常'], '每个小朋友都正常')]},
            {'scope': 'others', 'except_codes': ['01'], 'evidence': '其他小朋友都拉了2次', 'attendance': None,
             'changes': [change('stool_count', 2, '其他小朋友都拉了2次')]},
        ], 'questions': []}

    monkeypatch.setattr('app.daily_routes.chat', extract_with_skill)
    text = '每个小朋友都正常，但是测试幼儿0发烧了，39.5度。其他小朋友都是正常的。大便他没拉，其他小朋友都拉了2次。测试幼儿2今天请假。'
    payload = {'class_id': CLASS_ID, 'day': DAY, 'text': text, 'class_log': True}
    initial = miya.post('/api/daily/extract', json=payload)
    assert initial.status_code == 200, initial.text
    pending = initial.json()
    assert pending['summary'] == {'present': 2, 'absent': 1}
    assert len(pending['questions']) == 1 and '39.5' in pending['questions'][0]
    first, second, absent = pending['updates']
    assert first['fields'] == {'health': ['其他'], 'health_other': '发烧', 'stool_count': 0}
    assert second['fields'] == {'health': ['正常'], 'stool_count': 2}
    assert absent['fields'] == {} and absent['attendance'] == 'absent'
    blocked = miya.post(f"/api/daily/extractions/{pending['extraction_id']}/apply", json={'versions': pending['versions']})
    assert blocked.status_code == 422
    rows = miya.get(f'/api/daily/records?class_id={CLASS_ID}&day={DAY}').json()
    assert all(row['version'] == 0 for row in rows)

    payload['text'] = text.replace('39.5度', '晨检39.5度')
    extracted = miya.post('/api/daily/extract', json=payload)
    assert extracted.status_code == 200, extracted.text
    draft = extracted.json()
    assert not draft['questions']
    assert draft['updates'][0]['preview_fields']['temperature_morning'] == '39.5'
    assert draft['updates'][0]['attendance_source'] == 'default'
    assert set(draft['updates'][0]['prefills']) == {'temperature_noon'}
    assert set(draft['updates'][1]['prefills']) == {'temperature_morning', 'temperature_noon'}
    applied = miya.post(f"/api/daily/extractions/{draft['extraction_id']}/apply", json={'versions': draft['versions']})
    assert applied.status_code == 200, applied.text
    first, second, absent = applied.json()
    assert (first['attendance'], second['attendance'], absent['attendance']) == ('present', 'present', 'absent')
    assert first['fields']['temperature_morning'] == '39.5'
    assert first['fields']['temperature_noon'] == '' and first['measurements']['temperature_noon'] == 'pending'
    assert second['fields']['stool_count'] == 2 and second['fields']['temperature_morning'] == ''
    batch = generate(miya)
    assert len(batch['snapshot']['documents']) == 2 and batch['snapshot']['absent'] == ['测试幼儿2']
    document = miya.get(batch['snapshot']['documents'][0]['url'])
    assert document.status_code == 200
    with ZipFile(io.BytesIO(document.content)) as package:
        text = package.read('word/document.xml').decode()
        assert '39.5' in text and text.count('<w:tbl>') == 1


def test_moonshot_parameters_and_incomplete_output(monkeypatch):
    config = settings()
    monkeypatch.setattr(config, "text_provider", "moonshot")
    monkeypatch.setattr(config, "moonshot_api_key", "synthetic-test-key")
    requests = []

    class FakeClient:
        def __init__(self, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def post(self, url, **kwargs):
            requests.append(kwargs["json"])
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "finish_reason": "length",
                            "message": {"content": '{"value":1}'},
                        }
                    ]
                },
                request=httpx.Request("POST", url),
            )

    monkeypatch.setattr(ai.httpx, "Client", FakeClient)
    with pytest.raises(ai.AnalysisError):
        ai.chat("kimi-k3.1-pro", [{"role": "user", "content": "JSON"}], effort="low")
    assert requests[0]["reasoning_effort"] == "low"
    assert "temperature" not in requests[0]
    assert "max_tokens" not in requests[0]


def test_authorization_parser_exposes_only_device_information():
    result = dingtalk_bridge.parse_authorization(
        '{"user_code":"ABCD-1234","verification_uri":"https://login.dingtalk.com/device","access_token":"SECRET"}'
    )
    assert result == {
        "user_code": "ABCD-1234",
        "verification_uri": "https://login.dingtalk.com/device",
    }
    assert not dingtalk_bridge.parse_authorization("https://evil.example/device")


def test_connection_directories_are_separate_and_reject_paths(tmp_path, monkeypatch):
    monkeypatch.setattr(settings(), "dws_state_path", tmp_path)
    assert dingtalk_bridge.connection_directory(
        "teacher-one"
    ) != dingtalk_bridge.connection_directory("teacher-two")
    with pytest.raises(dingtalk_bridge.BridgeError):
        dingtalk_bridge.connection_directory("../admin")


def test_receipt_requires_actual_evidence():
    assert daily_delivery.receipt_result({"success": True})[0] == "unknown"
    assert (
        daily_delivery.receipt_result(
            {"success": True, "data": {"openTaskId": "task"}}
        )[0]
        == "submitted"
    )
    assert daily_delivery.receipt_result({"success": False})[0] == "unknown"
    result = daily_delivery.receipt_result(
        {"success": False, "executed": False, "retryable": True}
    )
    assert result[0] == "failed" and result[2]


def test_selected_subset_excludes_unconfirmed_children(miya):
    save(miya)
    batch = generate(miya, child_ids=["miya-test-0"])
    assert batch["snapshot"]["blockers"] == []
    assert len(batch["snapshot"]["documents"]) == 1
    approve(miya, batch)


def test_measurement_extraction_requires_explicit_unmeasured_evidence():
    from app.daily_routes import extraction_patch

    with pytest.raises(ValueError):
        extraction_patch(
            [{"field": "temperature_noon", "value": "", "evidence": "幼儿01晨检36.7"}],
            "幼儿01晨检36.7",
        )
    patch, states = extraction_patch(
        [{"field": "temperature_noon", "value": "", "evidence": "幼儿01午检未测"}],
        "幼儿01午检未测",
    )
    assert patch == {"temperature_noon": ""}
    assert states == {"temperature_noon": "unmeasured"}


def test_extraction_rejects_wrong_child_evidence(miya, monkeypatch):
    monkeypatch.setattr(
        "app.daily_routes.chat",
        lambda *args, **kwargs: {
            "updates": [
                {
                    "code": "01",
                    "evidence": "幼儿02晨检36.7",
                    "attendance": None,
                    "changes": [
                        {
                            "field": "temperature_morning",
                            "value": "36.7",
                            "evidence": "幼儿02晨检36.7",
                        }
                    ],
                    "notes": "",
                }
            ],
            "questions": [],
        },
    )
    result = miya.post(
        "/api/daily/extract",
        json={"class_id": CLASS_ID, "day": DAY, "text": "测试幼儿1晨检36.7"},
    )
    assert result.status_code == 422


def test_concurrent_send_submission_creates_one_queue(miya):
    from concurrent.futures import ThreadPoolExecutor

    batch = approve(miya, prepared(miya))
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: send(miya, batch), range(2)))
    assert all(result.status_code == 200 for result in results)
    with SessionLocal() as db:
        assert db.query(LogDelivery).filter_by(batch_id=batch["id"]).count() == 2


def test_superseded_delivery_cannot_retry_after_new_queue(miya):
    original = approve(miya, prepared(miya))
    send(miya, original)
    with SessionLocal() as db:
        items = db.query(LogDelivery).all()
        old_id = items[0].id
        for item in items:
            item.status = "failed"
            item.retryable = True
        batch = db.get(DailyBatch, original["id"])
        batch.status = "partial"
        db.commit()
    new_batch = approve(miya, generate(miya))
    assert send(miya, new_batch).status_code == 200
    assert miya.post(f"/api/daily/deliveries/{old_id}/retry").status_code == 409


def test_daily_voice_persists_and_restores_after_page_close(miya, monkeypatch):
    import wave
    from app.daily_voice import process_voice

    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(16000)
        audio.writeframes(b"\0\0" * 4000)
    response = miya.post(
        f"/api/daily/voice?class_id={CLASS_ID}",
        files={"file": ("synthetic.wav", buffer.getvalue(), "audio/wav")},
    )
    assert response.status_code == 200, response.text
    voice_id = response.json()["id"]
    monkeypatch.setattr(settings(), "local_asr_enabled", True)
    monkeypatch.setattr(
        "app.daily_voice.local_transcribe",
        lambda path: [{"start": 0, "end": 0.2, "text": "合成转写", "confirmed": False}],
    )
    assert process_voice()
    restored = miya.get(f"/api/daily/voices?class_id={CLASS_ID}").json()
    assert restored[0]["id"] == voice_id and restored[0]["status"] == "ready"
    assert miya.get(restored[0]["url"]).status_code == 200
    with SessionLocal() as db:
        teacher = db.get(Teacher, "demo-teacher")
        teacher.class_ids = ["demo-class"]
        db.commit()
    assert miya.get(restored[0]["url"]).status_code == 403


def test_historical_receipts_keep_their_status_and_duplicate_slot(client):
    from import_miya import import_historical_receipts
    from app.models import DeliverySlot
    from app.daily import digest

    original = {
        "teacher": "陈雨露",
        "documents": [
            {
                "student_id": "01",
                "recipients": [
                    {
                        "name": "合成家长",
                        "scope": "test",
                        "recipient_type": "openDingTalkId",
                        "recipient_id": "synthetic-recipient",
                    }
                ],
            }
        ],
        "delivery": {},
    }
    identity = digest(["test", "openDingTalkId", "synthetic-recipient"])[:20]
    original["delivery"]["01-" + identity] = {
        "status": "sent",
        "attempts": 1,
        "evidence": "合成历史发送回执",
    }
    with SessionLocal() as db:
        batch = DailyBatch(
            id="synthetic-history",
            class_id="demo-class",
            teacher_id="demo-teacher",
            day=DAY,
            request_key="synthetic-history",
            status="history",
            review_hash="old",
            snapshot={"documents": [{"child_id": "miya-child-01", "recipients": []}]},
        )
        db.add(batch)
        db.flush()
        import_historical_receipts(db, batch, original)
        db.commit()
        db.expire_all()
        restored = db.get(DailyBatch, batch.id)
        assert restored.snapshot["documents"][0]["recipients"][0]["name"] == "合成家长"
        delivery = db.query(LogDelivery).filter_by(batch_id=batch.id).one()
        assert delivery.status == "sent"
        assert db.get(DeliverySlot, delivery.slot_key).delivery_id == delivery.id
