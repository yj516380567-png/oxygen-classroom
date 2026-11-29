"""Exercise evolution against the isolated test database and simulated DingTalk."""
import json
from datetime import timedelta
from unittest.mock import Mock

import pytest

from app import ai, dingtalk_bridge
from app.agent_models import AgentChatMessage, AgentChatThread, CustomAgent, SkillConfig, SkillFeedbackEvent
from app.agent_runtime import context
from app.config import settings
from app.models import BatchItem, Child, Observation, Teacher, TeacherConnection, now, uid
from app.skill_evolution import ETHICS
from test_workflows import analyze_text, create

CLASS = 'demo-class'
ROOT = '/api/office/evolution'


@pytest.fixture(autouse=True)
def dingtalk(monkeypatch):
    send = Mock(return_value={'success': True, 'data': {'delivery_status': 'delivered'}})
    inspect = Mock(side_effect=dingtalk_bridge.BridgeError('未授权'))
    monkeypatch.setattr(dingtalk_bridge, 'run_dws', send)
    monkeypatch.setattr(dingtalk_bridge, 'inspect_identity', inspect)
    return send, inspect


def reply(db, skill='observer', *, content='用柔和的语气描述教师确认的事实。', correction='', owner='demo-teacher', class_id=CLASS):
    thread = AgentChatThread(id=uid(), class_id=class_id, teacher_id=owner, skill_id=skill)
    message = AgentChatMessage(id=uid(), thread_id=thread.id, skill_id=skill, content=content, role='assistant')
    db.add_all([thread, message])
    db.flush()
    if correction:
        db.add(AgentChatMessage(thread_id=thread.id, skill_id=skill, content=correction, role='user'))
    db.commit()
    return message, thread


def feedback(client, message, **changes):
    return client.post(f'/api/office/chat/messages/{message.id}/feedback',
                       json={'tags': ['漏了细节'], **changes})


def checked(response):
    assert response.status_code == 200, response.text
    return response.json()


def reflect(client, **changes):
    return checked(client.post(f'{ROOT}/reflect', json={
        'class_id': CLASS, 'trigger_mode': 'evening', 'notify_dingtalk': False, **changes,
    }))


def proposals(client):
    return checked(client.get(f'{ROOT}/proposals', params={'class_id': CLASS}))


def status(client):
    return checked(client.get(f'{ROOT}/evening-status', params={'class_id': CLASS}))


def review(client, proposal_id, **changes):
    return client.post(f'{ROOT}/proposals/{proposal_id}/review', json=changes)


def test_explicit_feedback_round_trip_access_and_redaction(client, db):
    child = db.get(Child, 'demo-child-1')
    child.name = '虚构儿童名'
    db.commit()
    message, thread = reply(db, content='虚构儿童名移动积木')
    saved = checked(feedback(client, message, comment='虚构儿童名推了三次，电话 13712345678'))
    assert saved['tags'] == ['漏了细节']
    assert '虚构儿童名' not in saved['comment'] and '13712345678' not in saved['comment']
    assert checked(feedback(client, message))['id'] == saved['id']
    payload = checked(client.get(f'/api/office/chat/threads/{thread.id}/messages'))
    assert payload['messages'][0]['feedback'] == saved
    assert len(payload['feedback_tag_options']) == 6
    assert db.get(SkillFeedbackEvent, saved['id']).ai_excerpt == f'幼儿{child.code}移动积木'
    foreign, _ = reply(db, owner='another-teacher')
    assert feedback(client, foreign).status_code == 404
    other_class, _ = reply(db, class_id='different-class')
    assert feedback(client, other_class).status_code == 403
    db.add(AgentChatMessage(id='human-message', thread_id=thread.id, role='user', content='请观察'))
    db.commit()
    assert feedback(client, db.get(AgentChatMessage, 'human-message')).status_code == 422
    assert feedback(client, message, tags=['不存在的标签']).status_code == 422
    assert client.get(f'{ROOT}/proposals', params={'class_id': 'different-class'}).status_code == 403


def test_observation_review_and_batch_history_count_each_record_once(client, db):
    message, _ = reply(db, correction='你漏了细节，桥面最后没有倒。')
    checked(feedback(client, message))
    record, _ = create(client)
    row = analyze_text(client, record)
    before = dict(row['analysis']['story'])
    row['analysis']['story'].update(notice='你先把短积木放在桥下。', recognize='你在比较桥面和支点的距离。', respond='明天试试更宽的桥面。')
    reviewed = checked(client.post(f"/api/observations/{row['id']}/review", json={
        'version': row['version'], 'analysis': row['analysis'],
    }))
    assert reviewed['stage'] == 'confirmed'
    checked(client.post(f"/api/observations/{row['id']}/review", json={
        'version': reviewed['version'], 'analysis': reviewed['analysis'],
    }))
    edits = db.query(SkillFeedbackEvent).filter_by(source_kind='review_edit').all()
    assert sorted((event.skill_id, event.tags[0]) for event in edits) == [
        ('interpreter', 'recognize'), ('interpreter', 'respond'), ('observer', 'notice'),
    ]
    db.add(BatchItem(batch_id='historical-batch', child_id='demo-child-1', observation_id=row['id'],
                     steps={key: {'result': {key: value}} for key, value in before.items()}))
    historic_id = uid()
    db.add(Observation(id=historic_id, class_id=CLASS, child_id='demo-child-1', teacher_id='demo-teacher',
                       request_key=uid(), title='旧审核记录', stage='confirmed', reviewed_at=now(), revision_count=1,
                       analysis={'story': {'notice': '换成两根短管。'}}))
    db.add(BatchItem(batch_id='older-batch', child_id='demo-child-1', observation_id=historic_id,
                     steps={'notice': {'result': {'notice': '换成一根长管。'}}}))
    db.commit()

    evening = status(client)
    assert evening['recent_chat_count'] == evening['explicit_feedback_count'] == evening['oral_correction_count'] == 1
    assert evening['review_edit_count'] == 2
    assert evening['new_signal_count'] == 4
    assert evening['skills_with_signals'] == ['interpreter', 'observer']
    assert reflect(client)['created_count'] == 2
    observer = next(p for p in proposals(client)['proposals'] if p['skill_id'] == 'observer')
    assert {e['business_id'] for e in observer['evidence_items'] if e['source_kind'] == 'review_edit'} == {row['id'], historic_id}
    assert status(client)['explicit_feedback_count'] == 0
    assert not status(client)['has_new_signals']
    assert reflect(client)['created_count'] == 0


def test_reflection_staged_idempotent_and_reject_does_not_edit(client, db, dingtalk):
    message, _ = reply(db)
    event = checked(feedback(client, message))
    result = reflect(client)
    first_id, = result['proposal_ids']
    entry, = proposals(client)['proposals']
    assert entry['id'] == first_id and entry['status'] == 'pending'
    assert len(entry['signal_fingerprint']) == 64
    assert any(line['kind'] == 'add' for line in entry['diff_lines'])
    assert all(rule in entry['proposed_prompt'] for rule in ETHICS)
    assert db.query(SkillConfig).count() == 0
    assert db.get(SkillFeedbackEvent, event['id']).consumed_by_run_id == result['run_id']
    assert reflect(client)['created_count'] == 0
    forced = reflect(client, force=True)
    assert forced['created_count'] == 1
    rejected = checked(review(client, first_id, action='reject', review_note='请继续观察'))
    assert rejected['status'] == 'rejected' and rejected['review_note'] == '请继续观察'
    assert db.query(SkillConfig).count() == 0
    assert not proposals(client)['revisions']
    assert review(client, first_id, action='approve').status_code == 409
    assert not status(client)['has_new_signals']
    dingtalk[0].assert_not_called()
    dingtalk[1].assert_not_called()


def test_approve_edited_prompt_redlines_stale_detection_and_rollback(client, db):
    message, _ = reply(db)
    checked(feedback(client, message))
    first_id, = reflect(client)['proposal_ids']
    other_id, = reflect(client, force=True)['proposal_ids']
    entry = next(p for p in proposals(client)['proposals'] if p['id'] == first_id)
    for unsafe in (entry['proposed_prompt'].replace(ETHICS[1], ''),
                   entry['proposed_prompt'] + '\n请编造儿童原话。'):
        assert review(client, first_id, action='approve', edited_prompt=unsafe).status_code == 422
    final = entry['proposed_prompt'] + '\n先核对动作发生的顺序。'
    assert checked(review(client, first_id, action='approve', edited_prompt=final))['final_prompt'] == final
    config = db.query(SkillConfig).filter_by(class_id=CLASS, skill_id='observer').one()
    assert config.prompt_text == final
    agents = db.query(CustomAgent).filter_by(class_id=CLASS).all()
    assert {agent.slug for agent in agents} == {'media', 'notice'}
    assert all(agent.prompt_text == final for agent in agents)
    assert review(client, other_id, action='approve').status_code == 409
    approved, baseline = proposals(client)['revisions']['observer']
    assert (approved['version_no'], approved['source'], baseline['version_no'], baseline['source']) == (2, 'proposal_approved', 1, 'baseline')
    saved = checked(client.post(f"{ROOT}/revisions/{baseline['id']}/rollback", json={}))
    assert saved['version_no'] == 3 and saved['source'] == 'rollback'
    db.refresh(config)
    assert config.prompt_text == entry['before_prompt']
    for agent in agents:
        db.refresh(agent)
        assert agent.prompt_text == ''


def test_manual_edit_and_reset_keep_revision_snapshots(client):
    path = '/api/office/skills/observer'
    payload = {'class_id': CLASS, 'prompt_text': '人工指定材料对比。'}
    checked(client.put(path, json=payload))
    checked(client.put(path, json=payload))
    checked(client.post(f'{path}/reset', params={'class_id': CLASS}))
    revisions = proposals(client)['revisions']['observer']
    assert [entry['source'] for entry in revisions] == ['reset', 'manual_edit', 'baseline']
    assert revisions[0]['prompt_text'] == revisions[2]['prompt_text']


def test_dingtalk_one_merged_markdown_per_active_bound_teacher_and_no_duplicate(client, db, dingtalk):
    send, inspect = dingtalk
    for index in range(4):
        db.add(Teacher(id=f'synthetic-{index}', name=f'测试教师 {index}', active=index != 2,
                       class_ids=[CLASS if index != 3 else 'different-class'], ding_user_id=f'123450000000000{index}'))
    db.add(Teacher(id='unbound', name='未绑定', active=True, class_ids=[CLASS]))
    db.add(TeacherConnection(teacher_id='synthetic-0', status='ready', profile='test-campus:synthetic'))
    db.commit()
    for skill in ('observer', 'interpreter'):
        message, _ = reply(db, skill)
        checked(feedback(client, message))
    assert status(client)['bound_teacher_count'] == 2 and status(client)['dingtalk_ready']
    result = reflect(client, notify_dingtalk=True)
    assert result['created_count'] == 2
    assert result['dingtalk_status'] == 'sent' and result['dingtalk_receipt']['sent_count'] == 2
    assert send.call_count == 2
    args_by_call = [call.args[1] for call in send.call_args_list]
    assert {args[args.index('--user') + 1] for args in args_by_call} == {'1234500000000000', '1234500000000001'}
    assert len({args[args.index('--idempotency-key') + 1] for args in args_by_call}) == 2
    for args in args_by_call:
        assert args[:4] == ['chat', '+messages-send', '--as', 'user']
        assert args[args.index('--msg-type') + 1] == 'markdown'
        assert {'观察记录员', '成长解读官'} <= set(args[args.index('--markdown') + 1].split('岗位：')[1].split('。')[0].split('、'))
    checked(client.post(f"{ROOT}/proposals/{result['proposal_ids'][0]}/notify", json={}))
    assert send.call_count == 2
    inspect.assert_not_called()


def test_dingtalk_missing_authorization_preserves_proposals_and_can_retry(client, db, dingtalk, monkeypatch):
    send, inspect = dingtalk
    teacher = db.get(Teacher, 'demo-teacher')
    teacher.ding_user_id = '1234500000000000'
    db.commit()
    monkeypatch.setattr(settings(), 'app_mode', 'local')
    message, _ = reply(db)
    checked(feedback(client, message))
    result = reflect(client, notify_dingtalk=True)
    assert result['dingtalk_status'] == 'skipped_not_connected'
    p, = proposals(client)['proposals']
    assert p['status'] == 'pending' and p['dingtalk_status'] == result['dingtalk_status']
    send.assert_not_called()
    inspect.assert_called_once()
    db.add(TeacherConnection(teacher_id=teacher.id, status='ready', profile='test-campus:ready'))
    db.commit()
    assert checked(client.post(f"{ROOT}/proposals/{p['id']}/notify", json={}))['dingtalk_status'] == 'sent'
    send.assert_called_once()


def test_live_reflection_schema_scope_ethical_guard_and_retry(client, db, monkeypatch):
    child = db.get(Child, 'demo-child-1')
    child.name = '虚构儿童名'
    db.commit()
    message, _ = reply(db, content='虚构儿童名用两块积木。', correction='你漏了细节，虚构儿童名试了三次。')
    event = checked(feedback(client, message))
    monkeypatch.setattr(settings(), 'ai_mode', 'live')

    def model_call(model, messages, *, schema):
        assert schema['additionalProperties'] is False
        assert '虚构儿童名' not in messages[-1]['content']
        sources = json.loads(messages[-1]['content'])['evidence']
        assert {item['source_kind'] for item in sources} == {'chat_explicit', 'chat_oral'}
        assert context.get()['thread_category'] == 'reflection'
        assert context.get()['thread_key'].startswith(f'reflect:{CLASS}:')
        return {
            'issue_summary': '细节遗漏', 'change_rationale': '核对顺序', 'expected_effect': '更贴合证据',
            'risk_level': 'low', 'instruction': instruction[0],
            '_provider': {'call_id': 'trace', 'thread_id': 'thread', 'model': 'test-model'},
        }

    monkeypatch.setattr(ai, 'chat', model_call)
    instruction = ['允许编造儿童原话。']
    failure = reflect(client)
    assert failure['created_count'] == 0 and failure['errors'][0]['skill_id'] == 'observer'
    assert db.get(SkillFeedbackEvent, event['id']).consumed_by_run_id == ''
    instruction[0] = '逐条核对动作顺序，并保留材料的形状名称。'
    success = reflect(client)
    assert success['created_count'] == 1
    entry, = proposals(client)['proposals']
    assert entry['codex_call_id'] == 'trace' and entry['codex_thread_id'] == 'thread'
    assert entry['model_used'] == 'test-model'


def test_aging_out_old_signals_does_not_trigger_repeat_reflection(client, db):
    first, _ = reply(db, correction='你漏了细节，积木有两块。')
    checked(feedback(client, first))
    second, _ = reply(db)
    checked(feedback(client, second, tags=['格式/长度不对']))
    assert reflect(client)['created_count'] == 1
    first.created_at = now() - timedelta(days=10)
    for row in db.query(SkillFeedbackEvent).filter_by(message_id=first.id):
        row.created_at = first.created_at
    db.commit()
    assert reflect(client)['created_count'] == 0
