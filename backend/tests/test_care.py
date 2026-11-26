import json

from app import care, table_sync
from app.config import settings
from app.models import Child, Classroom, Teacher


def test_care_method_and_teacher_record(client):
    record = dict(class_id='demo-class',scene='进餐',age='24—36个月',
                  question='递勺时孩子转头，随后自己伸手拿勺子。可以怎样回应？')
    answer = client.post('/api/care/ask',json=record).json()
    assert answer['mode']=='method'
    assert '表13.1' in answer['chapter']
    assert '等待' in answer['followup']
    assert client.post('/api/care/ask',json={**record,'class_id':'another-class'}).status_code==403
    urgent = client.post('/api/care/ask',json={**record,'question':'孩子嘴唇发紫，叫不醒'}).json()
    assert urgent['mode']=='urgent'

    body = {**record,'day':'2026-11-23','response':'停下递勺，等孩子自己拿勺。',
            'request_key':'care-test-one'}
    assert client.post('/api/care',json={**body,'sync':True}).status_code==409
    created = client.post('/api/care',json={**body,'response':'   '})
    assert created.status_code==201
    saved = created.json()
    assert saved['response']==saved['reaction']==''
    waiting = client.get('/api/care?class_id=demo-class&waiting=true').json()
    assert [row['id'] for row in waiting['records']]==[saved['id']]
    assert saved['sync_state']=='not_requested'
    assert client.post('/api/care',json=body).json()['id']==saved['id']
    path = '/api/care/'+saved['id']
    revised = client.patch(path,json={**body,'version':1,'reaction':'孩子拿起勺子。'}).json()
    assert revised['version']==2
    assert client.patch(path,json={**body,'version':1}).status_code==409
    assert client.delete(path+'?class_id=demo-class&version=2').status_code==200
    assert client.get('/api/care?class_id=demo-class').json()['records']==[]


def test_care_sync_uses_separate_target_and_confirmed_content(client, db, monkeypatch):
    teacher = db.get(Teacher,'demo-teacher')
    teacher.class_ids = [*teacher.class_ids,'care-qa']
    db.add(Classroom(id='care-qa',name='隔离测试托班'))
    db.add(Child(id='care-qa-child',class_id='care-qa',code='T01',name='示例幼儿',consent=True))
    db.commit()
    target = {'table_id':'care-qa-table','fields':{name:name for name in care.SYNC_FIELDS}}
    for key,value in {
        'app_mode':'local','care_aitable_class_id':'care-qa','care_aitable_base_id':'care-qa-base',
        'care_aitable_teacher_id':'demo-teacher','care_aitable_enabled':True,
        'care_aitable_table':json.dumps(target),
    }.items():
        monkeypatch.setattr(settings(),key,value)

    saved = client.post('/api/care',json={
        'class_id':'care-qa','scene':'入托与过渡','question':'示例幼儿抓住门框，现在该怎样做？',
        'day':'2026-11-23','response':'蹲下陪伴，留出等待时间。','sync':True,'request_key':'care-test-two',
    }).json()
    assert saved['sync_state']=='pending'
    assert '示例幼儿' not in saved['question']
    written = {}

    def run_dws(admin,args,**kwargs):
        assert args[args.index('--base-id')+1]=='care-qa-base'
        assert args[args.index('--table-id')+1]=='care-qa-table'
        if args[1:3]==['field','get']:
            return {'success':True,'data':{'fields':[{'fieldId':field,'type':'text'} for field in care.SYNC_FIELDS]}}
        if args[1]=='+record-upsert-by-key':
            written.update(json.loads(args[args.index('--cells')+1]))
            return {'success':True}
        return {'success':True,'data':{'records':[{'cells':written}]}}

    monkeypatch.setattr(table_sync,'inspect_identity',lambda teacher:{'profile':'isolated'})
    monkeypatch.setattr(table_sync,'run_dws',run_dws)
    assert table_sync.process_next()
    assert written['key']=='care:'+saved['id']
    assert written['response']=='蹲下陪伴，留出等待时间。'
    assert client.get('/api/care?class_id=care-qa').json()['records'][0]['sync_state']=='synced'
    assert client.delete('/api/care/'+saved['id']+'?class_id=care-qa&version=1').status_code==200
    assert table_sync.process_next()
    assert written['state']=='已撤回'
    assert written['question']==written['response']==''
