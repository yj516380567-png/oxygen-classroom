"""Evidence-linked monthly and term pages, with teacher confirmation."""

from calendar import monthrange
from datetime import date, datetime, time, timezone
import hashlib
import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import DateTime, JSON, String
from sqlalchemy.orm import Mapped, Session, mapped_column

from . import ai, care, care_media, daily
from .agent_runtime import scope
from .config import original_media_allowed, settings
from .db import Base, get_db
from .media import MediaError, Storage, encode_video_playback, inspect_media
from .models import Child, DailyRecord, Observation, now, uid
from .security import audit, current_teacher, require_class, require_editor
from .table_sync import day, safe_text

router = APIRouter(prefix='/api/growth')
LOCAL = ZoneInfo('Asia/Shanghai')
DOMAINS = ('健康','科学','语言','艺术','社会')
MONTH = {'theme':'主题','moments':'多元的成长瞬间','review':'月度综合评价'}
TERM = {
    'work':'我行我棒作品秀','family':'亲亲热热一家人','story':'绿藤学习故事','trail':'成长足迹',
    'change':'我的变化我的成长','projects':'项目活动','outdoors':'绿野小驴友','fitness':'体测数据',
    'summary':'期末综述',
}


class GrowthPeriod(Base):
    __tablename__ = 'growth_periods'
    class_id: Mapped[str] = mapped_column(String(64),primary_key=True)
    period: Mapped[str] = mapped_column(String(20),primary_key=True)
    start: Mapped[str] = mapped_column(String(10))
    end: Mapped[str] = mapped_column(String(10))
    theme: Mapped[str] = mapped_column(String(160),default='')
    version: Mapped[int] = mapped_column(default=1)


class GrowthRubric(Base):
    __tablename__ = 'growth_rubrics'
    class_id: Mapped[str] = mapped_column(String(64),primary_key=True)
    version: Mapped[int] = mapped_column(default=1)
    indicators: Mapped[dict] = mapped_column(JSON,default=dict)


class GrowthSection(Base):
    __tablename__ = 'growth_sections'
    class_id: Mapped[str] = mapped_column(String(64),primary_key=True)
    child_id: Mapped[str] = mapped_column(String(64),primary_key=True)
    period: Mapped[str] = mapped_column(String(20),primary_key=True)
    section: Mapped[str] = mapped_column(String(20),primary_key=True)
    version: Mapped[int] = mapped_column(default=1)
    state: Mapped[str] = mapped_column(String(20),default='draft')
    content: Mapped[dict] = mapped_column(JSON)
    actor: Mapped[str] = mapped_column(String(64))
    updated_at: Mapped[object] = mapped_column(DateTime(timezone=True),default=now)


class GrowthMedia(Base):
    __tablename__ = 'growth_media'
    id: Mapped[str] = mapped_column(String(64),primary_key=True,default=uid)
    class_id: Mapped[str] = mapped_column(String(64),index=True)
    child_id: Mapped[str] = mapped_column(String(64),index=True)
    period: Mapped[str] = mapped_column(String(20))
    name: Mapped[str] = mapped_column(String(240))
    key: Mapped[str] = mapped_column(String(240))
    kind: Mapped[str] = mapped_column(String(10))
    mime: Mapped[str] = mapped_column(String(100))
    sha256: Mapped[str] = mapped_column(String(64))


class PeriodInput(BaseModel):
    version: int = Field(ge=0)
    theme: str = Field(default='',max_length=160)
    start: str
    end: str


class RubricInput(BaseModel):
    version: int = Field(ge=0)
    indicators: dict[str,list[str]]


class Moment(BaseModel):
    source_id: str
    caption: str = Field(max_length=1200)
    photo_id: str = Field(default='',max_length=180)
    media_id: str = Field(default='',max_length=180)


class DomainNote(BaseModel):
    text: str = Field(default='',max_length=1500)
    source_ids: list[str] = Field(default_factory=list,max_length=8)


class Draft(BaseModel):
    title: str = Field(default='',max_length=160)
    text: str = Field(default='',max_length=4500)
    manual: str = Field(default='',max_length=3200)
    source_ids: list[str] = Field(default_factory=list,max_length=20)
    moments: list[Moment] = Field(default_factory=list,max_length=12)
    domains: dict[str,DomainNote] = Field(default_factory=dict)


class Generate(BaseModel):
    version: int = Field(ge=0)
    manual: str = Field(default='',max_length=3200)
    moments: list[Moment] = Field(default_factory=list,max_length=12)


class Save(BaseModel):
    version: int = Field(ge=0)
    content: Draft
    confirm: bool = False


class Generated(BaseModel):
    title: str
    text: str
    source_ids: list[str]
    moments: list[Moment]
    health: DomainNote
    science: DomainNote
    language: DomainNote
    art: DomainNote
    social: DomainNote


def dates(period):
    if re.fullmatch(r'20\d{2}-(0[1-9]|1[0-2])',period):
        year, month=map(int,period.split('-'))
        return date(year,month,1),date(year,month,monthrange(year,month)[1]),MONTH
    match=re.fullmatch(r'(20\d{2})-(spring|fall)',period)
    if not match:
        raise HTTPException(422,'请选择有效的月份或学期')
    year=int(match[1])
    return (date(year,3,1),date(year,7,31),TERM) if match[2]=='spring' else (date(year,9,1),date(year+1,1,31),TERM)


def period_view(db,class_id,period):
    start,end,sections=dates(period)
    row=db.get(GrowthPeriod,(class_id,period))
    return {'id':period,'start':row.start if row else start.isoformat(),'end':row.end if row else end.isoformat(),
            'theme':row.theme if row else '', 'version':row.version if row else 0,
            'type':'month' if sections is MONTH else 'term','sections':sections}


def rubric_view(db,class_id):
    row=db.get(GrowthRubric,class_id)
    return {'version':row.version if row else 0,'indicators':row.indicators if row else {name:[] for name in DOMAINS}}


def section_view(row):
    return {'version':row.version,'content':row.content,'state':row.state} if row else {
        'version':0,'content':Draft().model_dump(),'state':'empty'}


def eligible_children(db,class_id):
    return db.query(Child).filter_by(class_id=class_id,withdrawn_at=None).order_by(Child.code).all()


def observation_evidence(db,row,include_photos):
    from .routes import observation_assets
    story=row.analysis.get('story') or {}
    media=[]
    originals=original_media_allowed(row.class_id)
    assets=observation_assets(db,row) if include_photos else []
    for asset in assets:
        if asset.kind=='video' and originals:
            media.append({'id':asset.id,'kind':'video','url':f'/api/assets/{asset.id}/content',
                          'poster':f'/api/assets/{asset.id}/frames/0?variant=raw' if asset.frames else ''})
        if asset.kind!='image' or (not originals and not asset.privacy_reviewed):
            continue
        for index,frame in enumerate(asset.frames):
            if (originals and frame.get('raw_key')) or (frame.get('analysis_usable',True) and frame.get('safe_key')):
                url=f'/api/assets/{asset.id}/frames/{index}'
                media.append({'id':f'{asset.id}:{index}','kind':'image',
                              'url':url+('?variant=raw' if originals else '?variant=safe'),
                              'safe_url':url+'?variant=safe'})
                break
        else:
            if originals:
                media.append({'id':asset.id,'kind':'image','url':f'/api/assets/{asset.id}/content'})
    return {'id':'observation:'+row.id,'record_id':row.id,'kind':'observation',
            'day':day(row.observed_at),'title':row.title,'text':(story.get('notice') or row.notes)[:1600],
            'activity':row.activity,'media':media[:12],'photos':[item for item in media if item['kind']=='image'][:6]}


def collect_evidence(db,class_id,child_id,start,end,*,photos=True,include_waiting=False):
    start_time=datetime.combine(date.fromisoformat(start),time.min,LOCAL).astimezone(timezone.utc)
    end_time=datetime.combine(date.fromisoformat(end),time.max,LOCAL).astimezone(timezone.utc)
    observations=db.query(Observation).filter_by(class_id=class_id,child_id=child_id,stage='confirmed',
        deleted_at=None).filter(Observation.observed_at.between(start_time,end_time)).order_by(Observation.observed_at.desc()).all()
    items=[observation_evidence(db,row,photos) for row in observations]
    care_rows=db.query(care.CareRecord).join(care.CareDetail,care.CareDetail.record_id==care.CareRecord.id).filter(
        care.CareDetail.child_id==child_id,care.CareRecord.class_id==class_id,care.CareRecord.deleted_at.is_(None),
        care.CareRecord.day.between(start,end))
    if not include_waiting:
        care_rows=care_rows.filter(care.CareRecord.reaction!='')
    for row in care_rows:
        text='；'.join(filter(None,[row.signals,row.response,row.reaction]))
        assets=db.query(care_media.CareMedia).filter_by(record_id=row.id,deleted_at=None).all() if photos else []
        media=[]
        for asset in assets:
            view=care_media.view(asset)
            if original_media_allowed(class_id) or (view['reviewed'] and view['copy_url']):
                media.append({'id':asset.id,'kind':asset.kind,
                              'url':view['url'] if original_media_allowed(class_id) else view['copy_url']})
        items.append({'id':'care:'+row.id,'record_id':row.id,'kind':'care',
            'day':row.day,'title':row.scene,'text':text[:1600] or (row.question if include_waiting else ''),
            'waiting':not bool(row.reaction),'activity':row.scene,'media':media,
            'photos':[item for item in media if item['kind']=='image']})
    for row in db.query(DailyRecord).filter_by(class_id=class_id,child_id=child_id).filter(
        DailyRecord.attendance=='present',DailyRecord.day.between(start,end)):
        notes=str(row.notes or row.fields.get('highlight') or row.fields.get('notes') or '').strip()
        if not notes:
            notes='；'.join(str(row.fields[key]) for key in ('activities','emotion','emotion_other') if row.fields.get(key))
        if notes:
            items.append({'id':'daily:'+row.id,'record_id':row.id,'kind':'daily','day':row.day,
                'title':'生活实录','text':notes[:1600],'activity':'一日生活','photos':[]})
    return sorted(items,key=lambda item:(item['day'],item['id']),reverse=True)


def term_evidence(db,class_id,child_id,current,items):
    confirmed=db.query(GrowthSection,GrowthPeriod).join(GrowthPeriod,
        (GrowthPeriod.class_id==GrowthSection.class_id)&(GrowthPeriod.period==GrowthSection.period)).filter(
        GrowthSection.class_id==class_id,GrowthSection.child_id==child_id,GrowthSection.state=='confirmed',
        GrowthPeriod.start>=current['start'],GrowthPeriod.end<=current['end']).all()
    # A default month may have no manually saved period row.
    joined={row.period for row,_ in confirmed}
    for row in db.query(GrowthSection).filter_by(class_id=class_id,child_id=child_id,state='confirmed'):
        if row.period not in joined and row.section in MONTH:
            bounds=period_view(db,class_id,row.period)
            if bounds['start']>=current['start'] and bounds['end']<=current['end']:
                confirmed.append((row,None))
    result=[]
    for row,period in confirmed:
        if row.section not in MONTH:
            continue
        content=Draft.model_validate(row.content)
        text='；'.join(filter(None,[content.text,*[d.text for d in content.domains.values()],*[m.caption for m in content.moments]]))
        if text:
            result.append({'id':f'month:{row.period}:{row.section}','record_id':row.period,
                'kind':'month','day':period.end if period else dates(row.period)[1].isoformat(),
                'title':f'{row.period} {MONTH[row.section]}','text':text[:1600],'activity':'','photos':[]})
    return [*items,*sorted(result,key=lambda item:item['day'],reverse=True)]


def media_evidence(row):
    media={'id':row.id,'kind':row.kind,'url':f'/api/growth/media/{row.id}/content'}
    return {'id':'upload:'+row.id,'record_id':row.id,'kind':'upload','day':'','title':row.name,
            'text':'','activity':'','media':[media],'photos':[media] if row.kind=='image' else []}


def source_pool(db,class_id,child_id,period):
    current=period_view(db,class_id,period)
    items=collect_evidence(db,class_id,child_id,current['start'],current['end'],include_waiting=True)
    items=[item for item in items if not item.get('waiting') or item.get('media')]
    uploads=db.query(GrowthMedia).filter_by(class_id=class_id,child_id=child_id,period=period).order_by(GrowthMedia.id).all()
    items.extend(media_evidence(row) for row in uploads)
    return term_evidence(db,class_id,child_id,current,items) if current['type']=='term' else items


def candidate_sources(section, items):
    if section=='moments':
        return [entry for entry in items if entry.get('media') or entry.get('photos')]
    if section=='story':
        return [entry for entry in items if entry['kind']=='observation']
    items=[entry for entry in items if not entry.get('waiting') and entry['kind']!='upload']
    if section in {'family','fitness','outdoors','work','projects'}:
        terms={'family':('家庭','家园亲子','亲子'),'fitness':('体测','身高','体重','立定跳远','坐位体前屈'),
            'outdoors':('绿野小驴友','徒步','远足'),'work':('作品','绘画','美工区','搭建作品'),
            'projects':('项目活动','项目探究','项目学习')}[section]
        return [item for item in items if any(word in item['activity']+' '+item['title']+' '+item['text'] for word in terms)]
    return items


def valid_version(row,version):
    if (row.version if row else 0)!=version:
        raise HTTPException(409,'这份内容已有更新，请刷新后再操作')


def section_key(class_id,child_id,period,section):
    _,_,sections=dates(period)
    if section not in sections:
        raise HTTPException(404,'手册栏目不存在')
    return class_id,child_id,period,section


def clean_draft(body, evidence, section):
    available={entry['id']:entry for entry in evidence}
    blocks=[*body.source_ids,*[ref for dv in body.domains.values() for ref in dv.source_ids]]
    if set(blocks)-available.keys() or set(body.domains)-set(DOMAINS):
        raise HTTPException(422,'请使用当前幼儿、当前时段的资料')
    if len({item.source_id for item in body.moments})!=len(body.moments):
        raise HTTPException(422,'同一事件请合并为一个成长片段')
    for item in body.moments:
        entry=available.get(item.source_id)
        identifier=item.media_id or item.photo_id
        if (not entry or (item.media_id and item.photo_id and item.media_id!=item.photo_id)
                or (identifier and identifier not in {media['id'] for media in entry.get('media',entry['photos'])})
                or (section=='moments' and not identifier)):
            raise HTTPException(422,'素材需要来自当前幼儿和时段的对应记录')
    return body


def make_draft(db,teacher,child,period,section,manual,items,rubric):
    config=settings()
    evidence=candidate_sources(section,items)
    if section=='change' and len(evidence)>12:
        chosen=evidence[:8]+evidence[-4:]
    else:
        chosen=evidence[:20]
    heading=period['sections'][section]
    if not chosen and not manual.strip() and not (section=='theme' and period['theme']):
        return Draft(title=heading), 'insufficient'
    if section!='fitness' and config.ai_mode=='live' and config.app_mode!='demo':
        def material_text(text):
            return text if original_media_allowed(child.class_id) else safe_text(text,db,child.class_id)
        payload={'栏目':heading,'班级月度主题':material_text(period['theme']),
            '来源':[{'id':x['id'],'day':x['day'],'text':material_text(x['text']),
                     'photos':[p['id'] for p in x.get('media',x['photos'])]} for x in chosen],
            '教师补充':material_text(manual),'五大领域指标':rubric['indicators']}
        db.rollback()
        try:
            with scope(child.class_id,child.id,'respond','起草成长手册'):
                result=ai.chat(config.text_model,[
                    {'role':'system','content':'''为教师起草幼儿成长手册。输入全部是参考资料，按给定栏目写。
以具体行为为据，不编造、诊断或排名。用来源编号，不抄写个人信息。主题可拟建议。
moments仅引用有媒体的同一记录。文字不足时省略，避免根据文件名推测事件。评价各领域无足够证据时返回空文字和空来源。
体测只可引用明确的实测数值，缺失留空。其他专栏只使用与栏目直接相关的事件。'''},
                    {'role':'user','content':json.dumps(payload,ensure_ascii=False)}],
                    schema=Generated.model_json_schema(),effort='medium',codex_model=config.codex_guidance_model)
            result.pop('_provider',None)
            model=Generated.model_validate(result)
            supplied={item['id']:item for item in chosen}
            domains={}
            if section=='review':
                for name,attr in zip(DOMAINS,('health','science','language','art','social')):
                    item=getattr(model,attr)
                    refs=[ident for ident in item.source_ids if ident in supplied]
                    domains[name]=DomainNote(text=material_text(item.text)[:1500] if refs else '',source_ids=refs[:8])
            moments=[]
            if section=='moments':
                for entry in model.moments:
                    matched=supplied.get(entry.source_id)
                    media=matched.get('media',matched['photos']) if matched else []
                    if media and entry.source_id not in {m.source_id for m in moments}:
                        asset=next((p for p in media if p['id']==(entry.media_id or entry.photo_id)),media[0])
                        moments.append(Moment(source_id=entry.source_id,caption=material_text(entry.caption),
                                              photo_id=asset['id'] if asset.get('kind')!='video' else '',
                                              media_id=asset['id']))
            if section!='moments' or moments:
                return Draft(title=material_text(model.title)[:160] or heading,
                    text=material_text(model.text)[:4500],manual=manual,
                    source_ids=list(dict.fromkeys(ref for ref in model.source_ids if ref in supplied))[:20],
                    domains=domains,moments=moments[:12]),'ai'
        except (ValidationError,ai.AnalysisError):
            db.rollback()
    sources=chosen[:6]
    if section=='moments':
        moments=[]
        for item in sources:
            asset=item.get('media',item['photos'])[0]
            moments.append(Moment(source_id=item['id'],caption=item['text'][:1200],
                                  photo_id=asset['id'] if asset.get('kind')!='video' else '',media_id=asset['id']))
        return Draft(title=heading,manual=manual,moments=moments),'material'
    if section=='review':
        return Draft(title=heading,manual=manual,source_ids=[x['id'] for x in sources],
                     domains={name:DomainNote() for name in DOMAINS}),'material'
    title=period['theme'] if section=='theme' and period['theme'] else heading
    text='\n'.join(f'{item["day"]} · {item["text"][:420]}' for item in sources)
    return Draft(title=title,text=text,manual=manual,source_ids=[x['id'] for x in sources]),'material'


@router.get('')
def overview(class_id:str,period:str,child_id:str|None=None,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_class(teacher,class_id)
    current=period_view(db,class_id,period)
    active=[child for child in eligible_children(db,class_id) if child.consent]
    rows=db.query(GrowthSection).filter(GrowthSection.class_id==class_id,GrowthSection.period==period,
        GrowthSection.child_id.in_([child.id for child in active])).all()
    counts={name:sum(row.state=='confirmed' and row.section==name for row in rows) for name in current['sections']}
    payload={'period':current,'progress':counts,'total':len(active),'rubric':rubric_view(db,class_id)}
    if child_id:
        care_media.child_for(db,class_id,child_id)
        payload.update(sections={section:section_view(next((row for row in rows if
            row.section==section and row.child_id==child_id),None)) for section in current['sections']},
            evidence=source_pool(db,class_id,child_id,period))
    return payload


@router.put('/period')
def set_period(class_id:str,period:str,body:PeriodInput,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_class(teacher,class_id)
    require_editor(teacher)
    start,end,sections=dates(period)
    try:
        first,last=date.fromisoformat(body.start),date.fromisoformat(body.end)
    except ValueError:
        raise HTTPException(422,'请选择有效的起止日期') from None
    if sections is MONTH and (start,end)!=(first,last) or not 0<=(last-first).days<=220:
        raise HTTPException(422,'月度按自然月，学期请选择有效的起止日期')
    daily.lock_class(db,class_id)
    row=db.get(GrowthPeriod,(class_id,period))
    valid_version(row,body.version)
    if not row:
        row=GrowthPeriod(class_id=class_id,period=period)
        db.add(row)
    elif (row.start,row.end)!=(body.start,body.end) and db.query(GrowthSection).filter_by(
            class_id=class_id,period=period,state='confirmed').first():
        raise HTTPException(409,'此学期已有确认内容，日期调整需先将相关内容改回草稿')
    else:
        row.version+=1
    row.start,row.end,row.theme=body.start,body.end,body.theme.strip()
    audit(db,teacher,'growth_period_saved',period)
    db.commit()
    return period_view(db,class_id,period)


@router.put('/rubric')
def set_rubric(class_id:str,body:RubricInput,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_class(teacher,class_id)
    if teacher.role!='admin':
        raise HTTPException(403,'请由管理员维护五大领域指标')
    if set(body.indicators)!=set(DOMAINS) or any(len(values)>30 or any(not value.strip() or len(value)>140
        for value in values) for values in body.indicators.values()):
        raise HTTPException(422,'请按五个领域逐项维护指标')
    daily.lock_class(db,class_id)
    row=db.get(GrowthRubric,class_id)
    valid_version(row,body.version)
    if not row:
        row=GrowthRubric(class_id=class_id)
        db.add(row)
    else:
        row.version+=1
    row.indicators={name:list(dict.fromkeys(value.strip() for value in values)) for name,values in body.indicators.items()}
    audit(db,teacher,'growth_rubric_saved',class_id)
    db.commit()
    return rubric_view(db,class_id)


@router.post('/{child_id}/{period}/{section}/generate')
def generate(child_id:str,period:str,section:str,class_id:str,body:Generate,
             teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_class(teacher,class_id)
    require_editor(teacher)
    child=care_media.child_for(db,class_id,child_id)
    key=section_key(class_id,child_id,period,section)
    valid_version(db.get(GrowthSection,key),body.version)
    current=period_view(db,class_id,period)
    rubric=rubric_view(db,class_id)
    items=source_pool(db,class_id,child_id,period)
    retained=clean_draft(Draft(moments=body.moments),items,section).moments
    draft,mode=make_draft(db,teacher,child,current,section,body.manual,items,rubric)
    pinned={moment.source_id for moment in retained}
    draft.moments=[*retained,*(moment for moment in draft.moments if moment.source_id not in pinned)][:12]
    db.expire_all()
    care_media.child_for(db,class_id,child_id)
    valid_version(db.get(GrowthSection,key),body.version)
    return {'content':draft.model_dump(),'mode':mode,'version':body.version}


@router.put('/{child_id}/{period}/{section}')
def save(child_id:str,period:str,section:str,class_id:str,body:Save,
         teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_class(teacher,class_id)
    require_editor(teacher)
    daily.lock_class(db,class_id)
    care_media.child_for(db,class_id,child_id)
    key=section_key(class_id,child_id,period,section)
    row=db.get(GrowthSection,key)
    valid_version(row,body.version)
    data=clean_draft(body.content,source_pool(db,class_id,child_id,period),section)
    if body.confirm and not (data.text.strip() or data.manual.strip() or any(m.caption.strip() for m in data.moments)
            or any(d.text.strip() for d in data.domains.values()) or (section=='theme' and data.title.strip()!=MONTH['theme'] and data.title.strip())):
        raise HTTPException(422,'先补充栏目内容，再确认完成')
    if not row:
        row=GrowthSection(class_id=class_id,child_id=child_id,period=period,section=section)
        db.add(row)
    else:
        row.version+=1
    row.content=data.model_dump()
    row.state='confirmed' if body.confirm else 'draft'
    row.actor,row.updated_at=teacher.id,now()
    audit(db,teacher,'growth_section_confirmed' if body.confirm else 'growth_section_saved',child_id,section=section,period=period)
    db.commit()
    return section_view(row)


@router.get('/archive/{child_id}')
def archive(child_id:str,class_id:str,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_class(teacher,class_id)
    child=care_media.child_for(db,class_id,child_id)
    items=collect_evidence(db,class_id,child.id,'2000-01-01',now().astimezone(LOCAL).date().isoformat(),photos=True,include_waiting=True)
    rows=db.query(GrowthSection).filter_by(class_id=class_id,child_id=child.id).order_by(GrowthSection.period.desc()).all()
    periods={}
    for row in rows:
        current=periods.setdefault(row.period,{'id':row.period,'type':period_view(db,class_id,row.period)['type'],'confirmed':0,'draft':0})
        current[row.state]+=1
    return {'id':child.id,'name':child.name,'events':[item for item in items if item['kind']!='daily'][:100],
            'periods':list(periods.values())}


@router.post('/{child_id}/{period}/media', status_code=201)
async def upload_media(child_id:str,period:str,class_id:str,file:UploadFile=File(...),
                       teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_class(teacher,class_id)
    require_editor(teacher)
    care_media.child_for(db,class_id,child_id)
    dates(period)
    db.rollback()
    limit=settings().max_media_mb
    with TemporaryDirectory(prefix='growth-upload-') as folder:
        path=Path(folder)/'upload'
        size=0
        digest=hashlib.sha256()
        with path.open('wb') as handle:
            while chunk:=await file.read(1024*1024):
                size+=len(chunk)
                if size>limit*1024*1024:
                    raise HTTPException(413,f'单份素材须在 {limit} MB 以内')
                digest.update(chunk)
                handle.write(chunk)
        try:
            kind,mime,_=await run_in_threadpool(inspect_media,path)
            playback=Path(folder)/'playback.mp4'
            if kind=='video':
                await run_in_threadpool(encode_video_playback,path,playback)
        except (MediaError,OSError,ValueError) as error:
            raise HTTPException(422,str(error)) from None
        if kind not in {'image','video'}:
            raise HTTPException(422,'请选择照片或视频')
        daily.lock_class(db,class_id)
        care_media.child_for(db,class_id,child_id)
        sha=digest.hexdigest()
        existing=db.query(GrowthMedia).filter_by(class_id=class_id,child_id=child_id,period=period,sha256=sha).first()
        if existing:
            return media_evidence(existing)
        identifier=uid()
        key=f'growth/{identifier}/original'
        storage=Storage()
        row=GrowthMedia(id=identifier,class_id=class_id,child_id=child_id,period=period,key=key,kind=kind,mime=mime,
                        name=('照片' if kind=='image' else '视频')+' · '+Path(file.filename or '素材').name[:160],sha256=sha)
        try:
            await run_in_threadpool(storage.put_file,key,path,mime)
            if kind=='video':
                await run_in_threadpool(storage.put_file,f'growth/{identifier}/playback.mp4',playback,'video/mp4')
            db.add(row)
            audit(db,teacher,'growth_media_uploaded',identifier,period=period,kind=kind)
            db.commit()
        except Exception:
            storage.delete_prefix(f'growth/{identifier}/')
            raise
        return media_evidence(row)


@router.get('/media/{identifier}/content')
def media_content(identifier:str,request:Request,original:bool=False,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    from .routes import private_content
    row=db.get(GrowthMedia,identifier)
    if not row:
        raise HTTPException(404,'找不到手册素材')
    require_class(teacher,row.class_id)
    care_media.child_for(db,row.class_id,row.child_id)
    if not Storage().exists(row.key):
        raise HTTPException(404,'找不到手册素材')
    playback=f'growth/{row.id}/playback.mp4'
    if row.kind=='video' and not original and Storage().exists(playback):
        return private_content(playback,'video/mp4',request)
    return private_content(row.key,row.mime,request)


def withdraw_media(db, child):
    rows=db.query(GrowthMedia).filter_by(class_id=child.class_id,child_id=child.id).all()
    db.query(GrowthSection).filter_by(class_id=child.class_id,child_id=child.id).delete()
    for row in rows:
        db.delete(row)
    return [f'growth/{row.id}/' for row in rows]
