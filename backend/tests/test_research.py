import copy
from uuid import uuid4

from app import ai, learning_methods, research
from app.models import Child, Knowledge, Observation, RegenerationLink


def test_research_contains_exact_mother_chart_and_source(client, db):
    sectors=client.get('/api/config').json()['sectors']
    assert [s['name'] for s in sectors]==['主动与专注','倾听与表达','好奇与探究','自信与适应','情绪与动作','表现与感受']
    assert [len(s['observation_points']) for s in sectors]==[4,4,4,6,6,3]
    assert len(research.POINTS)==27 and len(research.DATA['source_sha256'])==64
    rows=db.query(Knowledge).filter(Knowledge.id.in_(list(research.POINTS))).all()
    assert len(rows)==27 and all(k.verified and k.source==research.DATA['source'] for k in rows)
    research.ensure_knowledge(db)
    assert db.query(Knowledge).filter(Knowledge.id.in_(list(research.POINTS))).count()==27


def test_observation_points_must_match_clue_and_support_targets(client, db):
    row=db.query(Observation).first();value=copy.deepcopy(row.analysis)
    clue=value['interpretations'][0]['clue']
    entry=next(k for k in research.knowledge_context(db) if k.clue!=clue)
    value['interpretations'][0]['knowledge_ids']=[entry.id]
    try:ai.validate_analysis(value,[{'id':'note','text':row.notes}],db.query(Knowledge).all())
    except ValueError as error:assert '观测点' in str(error)
    else:raise AssertionError('Cross-clue references accepted')
    value=copy.deepcopy(row.analysis);value['supports'][0]['target_clues']=['不存在的线索']
    try:ai.validate_analysis(value,[{'id':'note','text':row.notes}],db.query(Knowledge).all())
    except ValueError as error:assert '支持目标' in str(error)
    else:raise AssertionError('Invalid target accepted')


def test_regeneration_preserves_original_and_is_idempotent(client, db):
    row=db.query(Observation).filter_by(stage='confirmed').first()
    identifier=row.id;original=copy.deepcopy(row.analysis);version=row.version
    body={'version':version,'request_key':uuid4().hex}
    response=client.post(f'/api/observations/{identifier}/regenerate',json=body)
    assert response.status_code==200,response.text
    result=response.json()
    assert client.post(f'/api/observations/{identifier}/regenerate',json=body).json()==result
    db.expire_all();same=db.get(Observation,identifier)
    assert same.stage=='confirmed' and same.version==version and same.analysis==original
    assert db.query(RegenerationLink).filter_by(source_observation_id=identifier).count()==1
    batch=client.get('/api/observation-batches/'+result['batch_id']).json()
    assert batch['child_ids']==[same.child_id] and batch['stage']=='mapping'
    wrong=client.post(f'/api/observations/{identifier}/regenerate',json={'version':version+1,'request_key':uuid4().hex})
    assert wrong.status_code==409


def test_regeneration_checks_class_role_and_consent(client,db):
    row=db.query(Observation).first()
    body={'version':row.version,'request_key':uuid4().hex}
    child=db.get(Child,row.child_id);child.consent=False;db.commit()
    assert client.post(f'/api/observations/{row.id}/regenerate',json=body).status_code==403
    child.consent=True;db.commit()
    from app.models import Teacher
    teacher=db.get(Teacher,'demo-teacher');teacher.class_ids=[];db.commit()
    assert client.post(f'/api/observations/{row.id}/regenerate',json=body).status_code==403


def test_policies_use_research_for_both_generation_paths():
    from app.compass_rules import PROMPT_VERSION
    assert ai.PROMPT_VERSION==PROMPT_VERSION==research.PROMPT_VERSION
    assert len(research.DATA['examples'])==3
    assert all('不是当前幼儿' in e['usage'] for e in research.DATA['examples'])


def test_learning_method_selection_follows_the_stage_and_the_evidence():
    work_photo = learning_methods.context('media', '只有一张作品照片，教师未看到搭建过程')
    followup = learning_methods.context('notice', '前一次观察与今天回访')
    research_methods = learning_methods.context('research', '建构区材料投放及连续回访')
    assert [ref['id'] for ref in work_photo] == ['observe-context', 'work-and-process']
    assert [ref['id'] for ref in followup] == ['focused-episode', 'follow-up-change']
    assert research_methods[0]['id'] == 'curriculum-evidence'
    assert all(ref['kind'] == 'summary' and ref['locator'] and ref['url'].startswith('https://')
               for ref in [*work_photo, *followup, *research_methods])
    assert '不是达标检核' in research.writing_policy()


def test_explicit_child_quotes_and_masked_frames_remain_distinct():
    from types import SimpleNamespace
    from app.batch_ai import individual_evidence
    from app.batch_vision import visible_fraction
    batch=SimpleNamespace(id='test-batch',child_ids=['kid'])
    child=SimpleNamespace(id='kid')
    note={'events':[],'sources':[{'id':'note','text':'Ckid大声回答：“我来帮朋友一起抬。”老师说：“你真棒。”'}]}
    result=individual_evidence(batch,child,[],note)
    assert [q['text'] for q in result['quote_sources']]==['我来帮朋友一起抬。']
    assert result['quote_sources'][0]['origin']=='teacher_record'
    assert visible_fraction([{'x':0,'y':0,'width':1,'height':1}])==0
    assert visible_fraction([{'x':0,'y':0,'width':.5,'height':1}]*2)==.5
