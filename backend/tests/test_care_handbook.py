import io
import json
from datetime import datetime, timezone

from PIL import Image

from app import ai, care, child_memory, table_sync
from app.config import settings
from app.models import Asset, Child, Classroom, Observation, Teacher


def child(db):
    return db.query(Child).filter_by(class_id='demo-class',consent=True,withdrawn_at=None).first()


def jpeg_upload():
    stream=io.BytesIO()
    Image.new('RGB',(72,54),'#a37b55').save(stream,format='JPEG')
    return stream.getvalue()


def test_media_only_question_maps_evidence_and_keeps_attachment_on_later_edit(client,db,monkeypatch):
    subject=child(db)
    media_url=f'/api/care-media?class_id=demo-class&child_id={subject.id}'
    reply=client.post(media_url,files={'file':('scene.jpg',jpeg_upload(),'image/jpeg')})
    assert reply.status_code==200,reply.text
    photo=reply.json()
    original=photo['url']
    assert client.get(original).content
    prepared=client.post('/api/care-media/'+photo['id']+'/copy',json={
        'masks':[{'x':0,'y':0,'width':.35,'height':.5}]}).json()
    assert prepared['reviewed'] is False
    assert client.get(prepared['copy_url']).content!=client.get(original).content
    assert client.post('/api/care-media/'+photo['id']+'/review',
        json={'revision':'outdated','reviewed':True}).status_code==409
    assert client.post('/api/care-media/'+photo['id']+'/review',
        json={'revision':prepared['copy_revision'],'reviewed':True}).json()['reviewed']

    monkeypatch.setattr(settings(),'app_mode','local')
    monkeypatch.setattr(settings(),'ai_mode','live')
    def model(*args,**kwargs):
        assert kwargs['purpose']=='vision'
        assert any(part['type']=='image_url' for part in args[1][1]['content'])
        return {'signals':'手伸向餐具','interpretation':'可能想自己尝试','action':'把勺子放近一些',
                'phrase':'你可以试一试','followup':'留意孩子接下来是否拿起','evidence_ids':['M1'],'memory_ids':[]}
    monkeypatch.setattr(ai,'chat',model)
    payload={'class_id':'demo-class','child_id':subject.id,'media_ids':[photo['id']],'scene':'进餐'}
    asked=client.post('/api/care/ask',json=payload)
    assert asked.status_code==200,asked.text
    answer=asked.json()
    assert answer['evidence'][0]['media_id']==photo['id']
    fields={name:answer[name] for name in ('signals','interpretation','action','phrase','followup','suggestion_id')}
    response=client.post('/api/care',json={**payload,**fields,'day':'2026-11-24','request_key':'photo-evidence-record'})
    assert response.status_code==201,response.text
    saved=response.json()
    assert not saved['response'] and not saved['reaction']
    assert saved['attachments'][0]['id']==photo['id'] and saved['evidence'][0]['second']==0
    revised=client.patch('/api/care/'+saved['id'],json={**payload,**fields,'version':saved['version'],
       'day':'2026-11-24','reaction':'拿起勺子后又试了一次。'}).json()
    assert revised['id']==saved['id'] and revised['reaction'] and revised['attachments'][0]['reviewed']
    assert not client.get('/api/care?class_id=demo-class&waiting=true').json()['records']
    assert any(item['record_id']==saved['id'] for item in client.get(f'/api/growth/archive/{subject.id}?class_id=demo-class').json()['events'])


def test_handbook_preserves_paired_photo_dates_and_teacher_confirmation(client,db):
    subject=child(db)
    subject_name=subject.name
    observation=Observation(id='handbook-observation',request_key='handbook-observation',class_id='demo-class',
        child_id=subject.id,teacher_id='demo-teacher',title='搭建桥面',activity='建构区',
        observed_at=datetime(2026,10,15,tzinfo=timezone.utc),stage='confirmed',notes='将桥面加宽后再次尝试。',
        analysis={'story':{'notice':'将桥面加宽后再次尝试。'}})
    db.add(observation)
    db.add(Asset(id='handbook-photo',observation_id=observation.id,kind='image',mime='image/jpeg',
        filename='photo.jpg',key='test.jpg',sha256='example',privacy_reviewed=True,
        frames=[{'safe_key':'protected.jpg','time':0,'masks':[]}]))
    db.commit()
    query=f'?class_id=demo-class&period=2026-10&child_id={subject.id}'
    info=client.get('/api/growth'+query).json()
    assert info['progress']['moments']==0
    url=f'/api/growth/{subject.id}/2026-10/moments?class_id=demo-class'
    draft=client.post(url.replace('?','/generate?'),json={'version':0}).json()['content']
    assert draft['moments'][0]['source_id']=='observation:'+observation.id
    assert draft['moments'][0]['photo_id']=='handbook-photo:0'
    altered={**draft,'moments':[{**draft['moments'][0],'photo_id':'other-photo:0'}]}
    assert client.put(url,json={'version':0,'content':altered,'confirm':True}).status_code==422
    assert client.put(url,json={'version':0,'content':draft,'confirm':True}).json()['state']=='confirmed'
    assert client.get('/api/growth'+query).json()['progress']['moments']==1
    assert client.put(url,json={'version':0,'content':draft}).status_code==409
    term=client.get('/api/growth'+query.replace('2026-10','2026-fall')).json()
    assert 'month:2026-10:moments' in {x['id'] for x in term['evidence']}
    assert term['progress']['fitness']==0 and len(term['progress'])==9
    assert client.get('/api/growth/archive/'+subject.id+'?class_id=demo-class').json()['name']==subject_name
    assert client.get('/api/growth/archive/'+subject.id+'?class_id=other-class').status_code==403


def test_history_filters_by_child_before_model_use(client,db,monkeypatch):
    subject=child(db)
    other=Child(id='history-other',class_id='demo-class',code='other',name='另一幼儿',consent=True)
    db.add(other);db.commit()
    target={'teacher_id':'demo-teacher','base_id':'b','table_id':'t',
        'fields':{name:name for name in care.SYNC_FIELDS+care.SYNC_EXTENSIONS}}
    monkeypatch.setattr(child_memory,'class_targets',lambda class_id:[('care',target)])
    monkeypatch.setattr(child_memory,'inspect_identity',lambda a:{'profile':'isolated'})
    queried_states=[]
    def query(user,args,**kwargs):
        filters=json.loads(args[args.index('--filters')+1])
        assert filters['operator']=='and'
        child_filter,state_filter=filters['operands']
        assert child_filter=={'operator':'eq','operands':['child',subject.code]}
        assert state_filter['operator']=='eq' and state_filter['operands'][0]=='state'
        queried_states.append(state_filter['operands'][1])
        return {'data':{'records':[
            {'recordId':'a','cells':{'child':subject.code,'state':'已记录','day':'2026-10-15','scene':'进餐','reaction':'自己取勺'}},
            {'recordId':'b','cells':{'child':other.code,'state':'已记录','day':'2026-10-16','scene':'进餐','reaction':'别人的记录'}},
            {'recordId':'c','cells':{'child':subject.code,'state':'待补幼儿回应','day':'2026-10-17','scene':'午休','signals':'翻来覆去'}},
        ]}}
    monkeypatch.setattr(child_memory,'run_dws',query)
    result=child_memory.retrieve(db,'demo-class',subject.id,'进餐')
    assert result['status']=='ready'
    assert queried_states==['已记录','待补幼儿回应']
    remote=[item for item in result['items'] if item['source']=='钉钉多维表']
    assert len(remote)==2 and '自己取勺' in remote[0]['text'] and '翻来覆去' in remote[1]['text']


def test_attachment_is_written_only_after_review_and_uses_original_row(client,db,monkeypatch):
    teacher=db.get(Teacher,'demo-teacher')
    teacher.class_ids=[*teacher.class_ids,'private-care']
    room=Classroom(id='private-care',name='QA')
    subject=Child(id='private-child',class_id=room.id,name='示例幼儿',code='QA1',consent=True)
    db.add_all([room,subject]);db.commit()
    field_names=care.SYNC_FIELDS+care.SYNC_EXTENSIONS
    bound={'table_id':'care-table','fields':{field:field for field in field_names}}
    for name,value in {'app_mode':'local','care_aitable_class_id':room.id,'care_aitable_base_id':'base',
                        'care_aitable_teacher_id':teacher.id,'care_aitable_enabled':True,
                        'care_aitable_table':json.dumps(bound)}.items():
        monkeypatch.setattr(settings(),name,value)
    raw=client.post('/api/care-media?class_id=private-care&child_id=private-child',
                    files={'file':('photo.jpg',jpeg_upload(),'image/jpeg')}).json()
    response=client.post('/api/care',json={'class_id':room.id,'child_id':subject.id,'scene':'进餐','day':'2026-11-24',
        'media_ids':[raw['id']],'question':'进餐信号','request_key':'attachment-sync-test'})
    assert response.status_code==201,response.text
    saved=response.json()
    calls=[]
    cloud={}
    def dws(admin,args,**kwargs):
        action=args[1]
        calls.append(action)
        if action=='field':
            return {'data':{'fields':[{'fieldId':field,'type':'attachment' if field=='attachments' else 'text'}
                for field in field_names]}}
        if action=='+record-upsert-by-key':
            cloud.update(json.loads(args[args.index('--cells')+1]))
            return {'success':True}
        if action=='+attachment-put':
            assert args[args.index('--record-id')+1]=='same-remote-id'
            source=args[args.index('--file')+1]
            with open(source,'rb') as image:
                assert image.read()!=jpeg_upload()
            cloud['attachments']=[{'fileName':source.rsplit('/',1)[1]}]
            return {'success':True}
        return {'data':{'records':[{'recordId':'same-remote-id','cells':cloud}]}}
    monkeypatch.setattr(table_sync,'run_dws',dws)
    monkeypatch.setattr(table_sync,'inspect_identity',lambda teacher:{'profile':'test'})
    assert table_sync.process_next()
    assert cloud['key']=='care:'+saved['id'] and cloud['state']=='待补幼儿回应'
    assert '+attachment-put' not in calls
    copy_path='/api/care-media/'+raw['id']
    copy=client.post(copy_path+'/copy',json={'masks':[{'x':0,'y':0,'width':.4,'height':.4}]}).json()
    assert client.post(copy_path+'/review',json={'revision':copy['copy_revision'],'reviewed':True}).status_code==200
    assert table_sync.process_next()
    assert calls.count('+attachment-put')==1
    assert client.get('/api/care?class_id=private-care').json()['records'][0]['sync_state']=='synced'


def test_handbook_uploads_video_and_photo_with_retained_caption(client,db,tmp_path):
    import shutil
    import subprocess

    import pytest

    ffmpeg=shutil.which('ffmpeg')
    if not ffmpeg:
        pytest.skip('ffmpeg required for synthetic video')
    video=tmp_path/'growth.mp4'
    subprocess.run([ffmpeg,'-v','error','-f','lavfi','-i','color=blue:s=48x48:d=1',
                    '-c:v','libx264','-pix_fmt','yuv420p',str(video)],check=True,capture_output=True)
    subject=child(db)
    base=f'/api/growth/{subject.id}/2026-11'
    query='?class_id=demo-class'
    selected=[]
    for filename,content,mime in [('growth.jpg',jpeg_upload(),'image/jpeg'),('growth.mp4',video.read_bytes(),'video/mp4')]:
        upload=client.post(base+'/media'+query,files={'file':(filename,content,mime)})
        assert upload.status_code==201,upload.text
        source=upload.json()
        asset=source['media'][0]
        assert client.get(asset['url']+'?original=true').content==content
        assert client.get(asset['url']).headers['content-type']==mime
        selected.append({'source_id':source['id'],'media_id':asset['id'],'caption':'教师写的说明'})
    output=client.post(base+'/moments/generate'+query,json={'version':0,'moments':selected})
    assert output.status_code==200,output.text
    draft=output.json()['content']
    assert [item['caption'] for item in draft['moments']]==['教师写的说明']*2
    assert client.put(base+'/moments'+query,json={'version':0,'content':draft}).status_code==200
    info=client.get('/api/growth'+query+f'&child_id={subject.id}&period=2026-11').json()
    assert info['sections']['moments']['content']['moments']==draft['moments']
    assert {item['media'][0]['kind'] for item in info['evidence'] if item['kind']=='upload'}=={'image','video'}
    assert client.put(base.replace('2026-11','2026-10')+'/moments'+query,
                      json={'version':0,'content':draft}).status_code==422
    assert client.get('/api/growth'+query.replace('demo-class','other-class')+f'&child_id={subject.id}&period=2026-11').status_code==403
    assert client.post('/api/children/'+subject.id+'/withdraw').status_code==200
    assert client.get(asset['url']).status_code==404


def test_authorized_care_uses_original_media_for_ai_and_one_private_row(client,db,monkeypatch):
    import base64
    from pathlib import Path

    teacher=db.get(Teacher,'demo-teacher')
    room=Classroom(id='original-care',name='测试班')
    subject=Child(id='original-child',class_id=room.id,name='测试小朋友',code='QA2',consent=True)
    teacher.class_ids=[*teacher.class_ids,room.id]
    db.add_all([room,subject]);db.commit()
    fields=care.SYNC_FIELDS+care.SYNC_EXTENSIONS
    for name,value in {
        'app_mode':'local','ai_mode':'live','original_media_class_id':room.id,
        'care_aitable_class_id':room.id,'care_aitable_base_id':'private','care_aitable_teacher_id':teacher.id,
        'care_aitable_enabled':True,'care_aitable_table':json.dumps({'table_id':'care','fields':{i:i for i in fields}}),
    }.items():
        monkeypatch.setattr(settings(),name,value)
    photo=client.post(f'/api/care-media?class_id={room.id}&child_id={subject.id}',
                      files={'file':('original.jpg',jpeg_upload(),'image/jpeg')}).json()
    def model(*args,**kwargs):
        assert kwargs['purpose']=='vision'
        parts=args[1][1]['content']
        picture=next(item for item in parts if item['type']=='image_url')['image_url']['url']
        with Image.open(io.BytesIO(base64.b64decode(picture.split(',',1)[1]))) as decoded:
            assert decoded.getpixel((30,30))[0]>140
        return {'signals':'测试小朋友拿勺','interpretation':'想自己尝试','action':'等待','phrase':'请你试试',
                'followup':'观察下次尝试','evidence_ids':['M1'],'memory_ids':[]}
    monkeypatch.setattr(ai,'chat',model)
    request={'class_id':room.id,'child_id':subject.id,'scene':'进餐','media_ids':[photo['id']]}
    answer=client.post('/api/care/ask',json=request).json()
    assert answer['signals']=='测试小朋友拿勺' and not photo['reviewed'] and answer['evidence'][0]['revision']==''
    saved=client.post('/api/care',json={**request,'day':'2026-11-24','request_key':'raw-sync-qa',
                                        'signals':answer['signals'],'suggestion_id':answer['suggestion_id']}).json()
    cells={}
    events=[]
    def dws(admin,args,**kwargs):
        operation=args[1]
        if args[0]=='drive':
            events.append('scope')
            return ({'success':True,'shareScope':{'visibility':'PRIVATE'}} if args[2]=='get-setting' else
                    {'success':True,'permissions':[{'type':'USER','id':teacher.ding_user_id}]})
        if operation=='field':
            return {'data':{'fields':[{'fieldId':field,'type':'attachment' if field=='attachments' else 'text'}
                                      for field in fields]}}
        if operation=='+record-upsert-by-key':
            assert events[:2]==['scope','scope']
            cells.update(json.loads(args[args.index('--cells')+1]))
        elif operation=='+attachment-put':
            assert args[args.index('--record-id')+1]=='same-row'
            file=Path(args[args.index('--file')+1])
            assert file.read_bytes()==jpeg_upload()
            events.append('attachment')
            cells['attachments']=[{'fileName':file.name}]
        else:
            return {'data':{'records':[{'recordId':'same-row','cells':cells}]}}
        return {'success':True}
    teacher.ding_user_id='test-owner';db.commit()
    monkeypatch.setattr(table_sync,'run_dws',dws)
    monkeypatch.setattr(table_sync,'inspect_identity',lambda teacher:{'profile':'fake'})
    assert table_sync.process_next()
    assert cells['key']=='care:'+saved['id'] and cells['signals']=='测试小朋友拿勺'
    updated=client.patch('/api/care/'+saved['id'],json={**request,'day':'2026-11-24',
        'version':saved['version'],'reaction':'自己拿起勺子'}).json()
    assert table_sync.process_next()
    assert updated['id']==saved['id'] and cells['reaction']=='自己拿起勺子' and events.count('attachment')==1
