"""Retrieve bounded, attributable history for one authorized child."""

import json
from datetime import date
import re

from . import care, table_sync
from .config import original_media_allowed, settings
from .dingtalk_bridge import BridgeError, inspect_identity, run_dws
from .models import Child, Observation, SupportAction, Teacher


def memory_text(value, db, class_id):
    return str(value or '') if original_media_allowed(class_id) else table_sync.safe_text(value,db,class_id)


def public_source(entry):
    return {key:entry[key] for key in ('id','kind','day','title','source','record_id','url')}


def valid_day(value):
    try:
        return date.fromisoformat(value).isoformat()
    except (TypeError,ValueError):
        return ''


def class_targets(class_id):
    cfg=settings()
    if cfg.app_mode=='demo' or class_id=='demo-class':
        return []
    bound=table_sync.care_binding(class_id)
    result=[]
    if bound and bound.get('enabled') and bound['fields'].get('child'):
        result.append(('care',bound))
    if table_sync.setup_state(class_id)=='ready':
        for kind, target in table_sync.targets().items():
            result.append((kind,{**target,'teacher_id':cfg.aitable_teacher_id,'base_id':cfg.aitable_base_id}))
    return result


def remote_items(db, child, kind, target, connections):
    key=(target['base_id'],target['teacher_id'])
    if key not in connections:
        admin=db.get(Teacher,target['teacher_id'])
        if not admin or not admin.active or admin.role!='admin' or child.class_id not in admin.class_ids:
            raise BridgeError('历史表未授权到本班')
        profile=inspect_identity(admin)['profile']
        care_target=table_sync.care_binding(child.class_id)
        if care_target and care_target['base_id']==target['base_id'] and (care_target.get('form_id') or original_media_allowed(child.class_id)):
            table_sync.verify_class_scope(db,admin,profile,target['base_id'],child.class_id)
        connections[key]=(admin,profile)
    admin,profile=connections[key]
    fields=target['fields']
    columns={
        'care':('key','child','state','day','scene','signals','response','reaction','followup'),
        'observation':('key','child','state','day','title','notice','respond'),
        'action':('key','child','state','day','completed','title','response'),
    }[kind]
    accepted={'care':('已记录','待补幼儿回应'),'observation':('已确认',),'action':('已回访',)}[kind]
    args=['aitable','+record-query','--base-id',target['base_id'],'--table-id',target['table_id'],
          '--field-ids',','.join(fields[key] for key in columns),
          '--sort',json.dumps([{'fieldId':fields['day'],'direction':'desc'}]),'--limit','15']
    rows=[]
    # DingTalk accepts flat filters. Query each eligible state with the same child restriction.
    for state in accepted:
        filters={'operator':'and','operands':[
            {'operator':'eq','operands':[fields['child'],child.code]},
            {'operator':'eq','operands':[fields['state'],state]},
        ]}
        query=[*args,'--filters',json.dumps(filters,ensure_ascii=False)]
        records=table_sync.records(run_dws(admin.id,query,profile=profile,timeout=10),bounded=True)
        rows.extend((state,record) for record in records)
    output=[]
    for state, record in rows:
        cells=record.get('cells') or {}
        values={key:cells.get(fields[key],'') for key in columns}
        if values['child']!=child.code or values['state']!=state:
            continue
        label=values.get('title') or values.get('scene') or '钉钉历史记录'
        content={
            'care':('signals','response','reaction','followup'),
            'observation':('notice','respond'),
            'action':('response',),
        }[kind]
        value='；'.join(f'{key_label(key)}：{values[key]}' for key in content if values.get(key))
        day=valid_day(values.get('completed') or values['day'])
        if not day or not value:
            continue
        key=values['key']
        record_id=key.split(':',1)[1] if isinstance(key,str) and key.startswith(kind+':') else ''
        if kind=='observation' and record_id:
            row=db.get(Observation,record_id)
            if not row or row.deleted_at or row.stage!='confirmed' or row.class_id!=child.class_id or row.child_id!=child.id:
                record_id=''
        if kind=='care' and record_id:
            row, details=db.get(care.CareRecord,record_id), db.get(care.CareDetail,record_id)
            if not row or row.deleted_at or row.class_id!=child.class_id or not details or details.child_id!=child.id:
                record_id=''
        url=record.get('url') or ''
        table_url=target.get('table_url') or target.get('url') or ''
        if not url.startswith('https://alidocs.dingtalk.com/'):
            url=table_url if table_url.startswith('https://alidocs.dingtalk.com/') else ''
        remote_id=record.get('recordId','')
        if not remote_id:
            continue
        output.append({'id':f'ding:{kind}:{remote_id}','kind':kind,'day':day,
            'title':memory_text(label,db,child.class_id)[:150],
            'text':memory_text(value,db,child.class_id)[:850],
            'source':'钉钉多维表','record_id':record_id,'url':url})
    return output


def key_label(field):
    return {'signals':'当时信号','response':'实际回应','reaction':'幼儿回应','followup':'后续观察',
            'notice':'已确认观察','respond':'教师确认的支持建议'}.get(field,field)


def local_items(db, child):
    result=[]
    observations=db.query(Observation).filter_by(class_id=child.class_id,child_id=child.id,
        stage='confirmed',deleted_at=None).order_by(Observation.observed_at.desc()).limit(12).all()
    for row in observations:
        result.append(('observation',row.id,table_sync.day(row.observed_at),row.title,
            (row.analysis.get('story') or {}).get('notice') or row.notes))
    rows=db.query(care.CareRecord).join(care.CareDetail,care.CareDetail.record_id==care.CareRecord.id).filter(
        care.CareDetail.child_id==child.id,care.CareRecord.class_id==child.class_id,
        care.CareRecord.deleted_at.is_(None),care.CareRecord.reaction!='').order_by(
        care.CareRecord.day.desc()).limit(12).all()
    for row in rows:
        result.append(('care',row.id,row.day,row.scene,'；'.join(filter(None,[row.signals,row.response,row.reaction]))))
    for row in db.query(SupportAction).join(Observation,Observation.id==SupportAction.observation_id).filter(
        SupportAction.class_id==child.class_id,SupportAction.child_id==child.id,
        SupportAction.status=='completed',Observation.deleted_at.is_(None),
        Observation.stage=='confirmed').order_by(SupportAction.completed_at.desc()).limit(10):
        result.append(('action',row.id,table_sync.day(row.completed_at),row.title,row.response))
    return [{'id':f'local:{kind}:{ident}','kind':kind,'day':day,
        'title':memory_text(title,db,child.class_id)[:150],
        'text':memory_text(value,db,child.class_id)[:850],
        'source':'工作台记录','record_id':ident,'url':''}
        for kind,ident,day,title,value in result if day and value]


def retrieve(db,class_id,child_id,question='',*,exclude='',before=None):
    child=db.get(Child,child_id) if child_id else None
    if not child or child.class_id!=class_id or not child.consent or child.withdrawn_at:
        return {'status':'unselected','items':[]}
    sources=class_targets(class_id)
    remote=[]
    succeeded=0
    connections={}
    for kind, target in sources:
        try:
            remote.extend(remote_items(db,child,kind,target,connections))
            succeeded+=1
        except (BridgeError,ValueError,KeyError,TypeError,OSError):
            continue
    seen={(item['kind'],item['record_id']) for item in remote if item['record_id']}
    result=remote+[item for item in local_items(db,child) if (item['kind'],item['record_id']) not in seen]
    result=[item for item in result if (not exclude or item['record_id']!=exclude)
            and (not before or item['day']<=before)]
    chars=re.sub(r'[^\u4e00-\u9fff]',' ',question)
    terms={pair for word in chars.split() for pair in (word[n:n+2] for n in range(len(word)-1))}
    def score(item):
        text=item['title']+' '+item['text']
        return (sum(term in text for term in terms),item['source']=='钉钉多维表',item['day'])
    result.sort(key=score,reverse=True)
    status='unbound' if not sources else 'unavailable' if not succeeded else 'partial' if succeeded<len(sources) else 'ready'
    return {'status':status,'items':result[:6]}
