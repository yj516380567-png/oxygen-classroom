from datetime import timedelta
import json
import threading
import time
from pathlib import Path

import pytest
from app import codex_engine,office
from app.agent_models import OfficeTask,AgentCall,WorkerHeartbeat
from app.agent_prompts import REGISTRY,role_prompt
from app.config import settings
from app.models import Teacher,now
from app.db import SessionLocal


def test_office_reuses_permissions_and_filters_other_classes(client,db):
    assert client.get('/api/office/state?class_id=other').status_code==403
    db.add(AgentCall(class_id='other',business_id='demo-class',role='notice',phase='private',status='running'))
    db.commit()
    value=client.get('/api/office/state?class_id=demo-class').json()
    assert not value['events']
    assert {r['id'] for r in value['roles']}=={'coordinator','media','notice','recognize','respond','assemble','daily','research'}


def test_office_surfaces_worker_connection_and_active_task(client,db):
    endpoint = '/api/office/state?class_id=demo-class'
    assert client.get(endpoint).json()['worker'] == {'online':False,'last_seen':None}
    db.add(WorkerHeartbeat(name='office',updated_at=now()))
    db.add(AgentCall(class_id='demo-class',business_id='demo-class',role='guidance',
                     phase='罗盘线索与支持计划',status='running'))
    db.commit()
    state = client.get(endpoint).json()
    assert state['worker']['online']
    work = [r for r in state['roles'] if r['status']=='working']
    assert {r['id'] for r in work} == {'recognize','respond'}
    assert {r['business_id'] for r in work} == {'demo-class'}
    heartbeat = db.get(WorkerHeartbeat,'office')
    heartbeat.updated_at = now()-timedelta(seconds=45)
    db.commit()
    assert not client.get(endpoint).json()['worker']['online']


def test_office_task_idempotence_and_versioned_review(client,db):
    body={'class_id':'demo-class','capability':'research','instruction':'复盘已经确认的观察','request_key':'office-test-01','day':'2026-11-21'}
    first=client.post('/api/office/tasks',json=body)
    assert first.status_code==200
    assert client.post('/api/office/tasks',json=body).json()['id']==first.json()['id']
    assert client.post('/api/office/tasks',json={**body,'instruction':'另一项工作'}).status_code==409
    identifier,token=office.claim();assert identifier==first.json()['id']
    # A review-ready deterministic result, rather than calling a live model in unit tests.
    row=db.get(OfficeTask,identifier);row.result={'day':'2026-11-21','summary':'已有观察汇总','suggestions':[]};row.status='review';db.commit()
    url=f'/api/office/tasks/{identifier}/approve'
    assert client.post(url,json={'version':99}).status_code==409
    assert client.post(url,json={'version':1}).json()['status']=='confirmed'
    assert client.post(url,json={'version':1}).status_code==409


def test_feature_requests_persist_and_require_editor(client,db):
    assert client.post('/api/office/feature-requests',json={'class_id':'other','text':'希望有新功能'}).status_code==403
    response=client.post('/api/office/feature-requests',json={'class_id':'demo-class','text':'希望能一起整理材料清单'})
    assert response.status_code==200
    assert client.get('/api/office/feature-requests?class_id=demo-class').json()[0]['text']=='希望能一起整理材料清单'
    teacher=db.get(Teacher,'demo-teacher');teacher.role='viewer';db.commit()
    assert client.post('/api/office/feature-requests',json={'class_id':'demo-class','text':'新需求'}).status_code==403


def test_codex_slot_caps_concurrency_across_callers(tmp_path,monkeypatch):
    monkeypatch.setattr(settings(),'codex_home',tmp_path)
    monkeypatch.setenv('CODEX_MAX_PARALLEL', '3')
    lock=threading.Lock();active=0;maximum=0
    def job():
        nonlocal active,maximum
        with codex_engine.slot():
            with lock:active+=1;maximum=max(maximum,active)
            time.sleep(.04)
            with lock:active-=1
    threads=[threading.Thread(target=job) for _ in range(7)]
    for t in threads:t.start()
    for t in threads:t.join()
    assert maximum==3


def test_codex_protocol_consumes_only_final_and_usage(monkeypatch):
    calls=[]
    class FakeRPC:
        pending=[]
        def __init__(self):
            self.pending=[]
            self.messages=iter([
                {'method':'item/completed','params':{'item':{'type':'reasoning','text':'must never be stored'}}},
                {'method':'thread/tokenUsage/updated','params':{'tokenUsage':{'total':{'totalTokens':30}}}},
                {'method':'item/completed','params':{'item':{'type':'agentMessage','text':'{"ok":true}'}}},
                {'method':'turn/completed','params':{'turn':{'id':'t1','status':'completed'}}}])
        def request(self,method,params):
            calls.append((method,params))
            if method=='model/list':return {'data':[{'model':'account-model','isDefault':True,'supportedReasoningEfforts':[{'reasoningEffort':'low'}]}]}
            if method=='thread/start':return {'thread':{'id':'thread-1'}}
            return {}
        def receive(self):return next(self.messages)
        def close(self):pass
    monkeypatch.setattr(codex_engine,'RPC',FakeRPC)
    monkeypatch.setattr(settings(),'codex_model','')
    result=codex_engine.chat([{'role':'system','content':'write JSON'},{'role':'user','content':'material'}],effort='high')
    assert result['ok'] is True and result['_provider']['usage']['totalTokens']==30
    assert 'must never' not in json.dumps(result)
    start=next(v for k,v in calls if k=='thread/start')
    assert start['sandbox']=='read-only' and start['approvalPolicy']=='never' and start['ephemeral']
    assert start['config']['features.shell_tool'] is False
    assert next(v for k,v in calls if k=='turn/start')['effort']=='low'


def test_codex_missing_auth_is_honest(tmp_path,monkeypatch):
    monkeypatch.setattr(settings(),'codex_home',tmp_path)
    assert not codex_engine.availability()['authenticated']
    with pytest.raises(codex_engine.CodexUnavailable,match='尚未连接'):
        codex_engine.RPC()


def test_prompt_pack_covers_original_five_roles():
    assert [r['source_node'] for r in REGISTRY['roles'] if 'source_node' in r]==['111095','124188','159581','105122','181657']
    assert '400字以内' in role_prompt('notice')
    assert '不分配引语' in role_prompt('media')
    assert 'notice' in role_prompt('recognize') and 'knowledge_ids' in role_prompt('recognize')
    assert '后续观察问题' in role_prompt('respond')
    assert next(r for r in REGISTRY['roles'] if r['id']=='assemble')['engine']=='program'


def test_daily_office_proposes_then_approves_zero_and_unmeasured(client,db,monkeypatch):
    from app.models import DailyRecord
    original='幼儿D01今天到园，晨检36.5，午检未测，大便0次'
    monkeypatch.setattr('app.daily_routes.chat',lambda *a,**k:{'updates':[{
        'code':'D01','evidence':original,'attendance':'present','notes':'',
        'changes':[{'field':'temperature_morning','value':'36.5','evidence':original},
                   {'field':'temperature_noon','value':'','evidence':original},
                   {'field':'stool_count','value':0,'evidence':original}]}], 'questions':[]})
    value=client.post('/api/office/tasks',json={'class_id':'demo-class','capability':'daily',
        'instruction':original,'request_key':'daily-office-check','day':'2026-11-21'}).json()
    office.run_task(*office.claim())
    db.expire_all();row=db.get(OfficeTask,value['id'])
    assert row.status=='review',row.error
    assert not db.query(DailyRecord).filter_by(day='2026-11-21').count()
    assert row.result['daily']['updates'][0]['fields']['stool_count']==0
    response=client.post(f"/api/office/tasks/{row.id}/approve",json={'version':row.version})
    assert response.status_code==200,response.text
    db.expire_all();actual=db.query(DailyRecord).filter_by(day='2026-11-21').first()
    assert actual.fields['stool_count']==0 and actual.fields['temperature_morning']=='36.5'
    assert actual.fields['temperature_noon']==''


def test_office_research_approval_rechecks_consent(client,db):
    from app.models import Observation,Child
    observation=db.query(Observation).filter_by(stage='confirmed').first()
    row=OfficeTask(class_id='demo-class',teacher_id='demo-teacher',request_key='consent-review',
        capability='research',instruction='总结',status='review',result={'sources':[observation.id]})
    db.add(row);db.flush();identifier=row.id
    db.get(Child,observation.child_id).consent=False;db.commit()
    response=client.post(f'/api/office/tasks/{identifier}/approve',json={'version':1})
    assert response.status_code==409
    db.expire_all();assert db.get(OfficeTask,identifier).status=='review'


def test_research_edit_keeps_original_and_invalidates_old_review(client,db):
    row=OfficeTask(class_id='demo-class',teacher_id='demo-teacher',request_key='edit-research',
        capability='research',instruction='复盘',status='review',result={'summary':'原始发现','suggestions':[], 'sources':[]})
    db.add(row);db.commit()
    url=f'/api/office/tasks/{row.id}'
    updated=client.patch(url+'/draft',json={'version':1,'summary':'教师修订发现','suggestions':[]})
    assert updated.status_code==200
    assert updated.json()['result']['original_generated']['summary']=='原始发现'
    assert client.post(url+'/approve',json={'version':1}).status_code==409
    assert client.post(url+'/approve',json={'version':2}).status_code==200


def test_prompt_catalog_is_authenticated_and_uses_runtime_rules(client):
    from app.agent_prompts import role_prompt
    from app.story_pipeline import VIDEO_WRITING, source_text, execution_prompt
    assert client.get('/api/office/prompts?class_id=other').status_code==403
    response=client.get('/api/office/prompts?class_id=demo-class')
    assert response.status_code==200
    value=response.json(); assert len(value['roles'])==8
    notice=next(r for r in value['roles'] if r['id']=='notice')
    assert notice['source_text']==source_text('notice') and '{{input}}' in notice['source_text']
    assert notice['prompt_text'].startswith(execution_prompt('notice'))
    assert notice['prompt_text'].endswith(VIDEO_WRITING['notice']) and '{{' not in notice['prompt_text']
    assert next(r for r in value['roles'] if r['id']=='daily')['prompt_text']==role_prompt('daily')
    assert next(r for r in value['roles'] if r['id']=='assemble')['execution_kind']=='程序规则'


def test_research_dates_and_three_record_sources(client,db,monkeypatch):
    import json
    from datetime import datetime, timezone

    from app import ai, office
    from app.models import Child, DailyRecord, Observation

    child=db.query(Child).filter_by(class_id='demo-class',consent=True,withdrawn_at=None).first()
    observation=Observation(id='research-observe',request_key='research-observe',class_id='demo-class',
        child_id=child.id,teacher_id='demo-teacher',stage='confirmed',title='搭建桥面',activity='建构区',
        observed_at=datetime(2026,11,22,tzinfo=timezone.utc),notes='两人轮流运积木。')
    db.add(observation)
    db.add(DailyRecord(id='research-daily',class_id='demo-class',child_id=child.id,day='2026-11-23',
                       attendance='present',notes='户外合作搬运。',edited_by='demo-teacher'))
    db.commit()
    care=client.post('/api/care',json={'class_id':'demo-class','child_id':child.id,'scene':'进餐','day':'2026-11-23',
        'question':'如何自己用勺','reaction':'愿意轮流试','request_key':'research-care-1'}).json()
    def model(*args,**kwargs):
        payload=json.loads(args[1][1]['content'])
        assert {entry['kind'] for entry in payload['records']}=={'observation','care','daily'}
        return {'summary':'多个场景出现轮流尝试。','suggestions':[{'title':'安排两人合作任务',
            'action':'在建构区提供共用的短木板。','question':'有几次主动交接？',
            'evidence_ids':[item['id'] for item in payload['records']]}]}
    monkeypatch.setattr(ai,'chat',model)
    body={'class_id':'demo-class','capability':'research','day':'2026-11-24','start_day':'2026-11-18',
          'instruction':'复盘合作','request_key':'research-multi-kind'}
    created=client.post('/api/office/tasks',json=body)
    assert created.status_code==200,created.text
    assert client.post('/api/office/tasks',json={**body,'start_day':'2026-11-25'}).status_code==422
    office.run_task(*office.claim())
    value=client.get('/api/office/research?class_id=demo-class').json()['tasks'][0]
    assert value['status']=='review',value
    assert value['result']['source_meta']['care:'+care['id']]['record_id']==care['id']
    counts=value['result']['metrics']['sources_by_kind']
    assert counts['observation']>=1 and counts['care']==counts['daily']==1
    assert 'observation:'+observation.id in value['result']['source_meta']
    assert client.post(f"/api/office/tasks/{value['id']}/approve",json={'version':value['version']}).status_code==200
    assert client.get('/api/office/research?class_id=other-class').status_code==403
