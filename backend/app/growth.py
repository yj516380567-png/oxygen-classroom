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
# Monthly theme is class-wide (filled ONCE per class per month, shared by all children & synced to the 3D Felt Wall!).
# Each child only maintains their own 2 personal monthly sections: moments & review.
MONTH = {'moments':'多元的成长瞬间','review':'月度综合评价'}
MONTH_ALL = {'theme':'主题', **MONTH}
CLASS_THEME_CHILD_ID = '__class__'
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
    theme_intro: str = Field(default='',max_length=2400)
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


class AutoMapInput(BaseModel):
    scope: Literal['child', 'class'] = 'child'
    child_id: str | None = None
    use_ai: bool = True
    overwrite_drafts: bool = True


class MappedSectionAI(BaseModel):
    section: str
    title: str = ''
    text: str = ''
    source_ids: list[str] = Field(default_factory=list)


class FullMapAI(BaseModel):
    sections: list[MappedSectionAI] = Field(default_factory=list)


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
    intro_row=db.get(GrowthSection,(class_id,CLASS_THEME_CHILD_ID,period,'theme'))
    theme_intro=''
    if intro_row and isinstance(intro_row.content, dict):
        theme_intro=str(intro_row.content.get('text') or '').strip()
    return {'id':period,'start':row.start if row else start.isoformat(),'end':row.end if row else end.isoformat(),
            'theme':row.theme if row else '', 'theme_intro':theme_intro, 'version':row.version if row else 0,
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
    analysis=row.analysis or {}
    story=analysis.get('story') or {}
    quotes=[str(q.get('text') or '').strip() for q in (analysis.get('quotes') or []) if isinstance(q, dict) and str(q.get('text') or '').strip()]
    clues=[str(i.get('clue') or '').strip() for i in (analysis.get('interpretations') or []) if isinstance(i, dict) and str(i.get('clue') or '').strip()]
    media=[]
    transcripts=[]
    has_video=False
    originals=original_media_allowed(row.class_id)
    assets=observation_assets(db,row) if include_photos else []
    for asset in assets:
        if asset.kind=='video':
            has_video=True
            if originals:
                media.append({'id':asset.id,'kind':'video','url':f'/api/assets/{asset.id}/content',
                              'poster':f'/api/assets/{asset.id}/frames/0?variant=raw' if asset.frames else ''})
        for seg in (asset.transcript or []):
            if isinstance(seg, dict) and str(seg.get('text') or '').strip():
                transcripts.append(str(seg['text']).strip())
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
    notice_txt = str(story.get('notice') or row.notes or '').strip()
    recognize_txt = str(story.get('recognize') or '').strip()
    respond_txt = str(story.get('respond') or '').strip()
    transcript_txt = ' '.join(transcripts)[:400]
    rich_parts = [notice_txt]
    if quotes and quotes[0] not in notice_txt:
        rich_parts.append(f'幼儿原话：“{quotes[0]}”')
    if transcript_txt and transcript_txt[:24] not in notice_txt:
        rich_parts.append(f'视频/音频实录：{transcript_txt}')
    return {'id':'observation:'+row.id,'record_id':row.id,'kind':'observation',
            'day':day(row.observed_at),'title':row.title,'text':'\n'.join(p for p in rich_parts if p)[:1600],
            'recognize':recognize_txt[:600],'respond':respond_txt[:500],'quotes':quotes[:3],
            'clues':clues[:4],'has_video':has_video,'transcript':transcript_txt,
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
        if row.section not in MONTH_ALL:
            continue
        content=Draft.model_validate(row.content)
        text='；'.join(filter(None,[content.text,*[d.text for d in content.domains.values()],*[m.caption for m in content.moments]]))
        if text:
            result.append({'id':f'month:{row.period}:{row.section}','record_id':row.period,
                'kind':'month','day':period.end if period else dates(row.period)[1].isoformat(),
                'title':f'{row.period} {MONTH_ALL[row.section]}','text':text[:1600],'activity':'','photos':[]})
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
        terms={
            'family':('家庭','家园亲子','亲子','妈妈','爸爸','家人','回家','入园','离园','告别','角色区','过家家','安抚','小熊'),
            'fitness':('体测','身高','体重','立定跳远','坐位体前屈','双脚跳','折返跑','网球掷远'),
            'outdoors':('绿野小驴友','徒步','远足','户外','自然角','落叶','枫叶','松果','阳光','平衡木','草地','散步','生态瓶','苔藓'),
            'work':('作品','绘画','美工区','搭建作品','建构区','拓印','水彩','蜡笔','拼贴','手工','彩虹桥','轨道','小屋','书签','长卷','积木'),
            'projects':('项目活动','项目探究','项目学习','探究','豆芽','蜗牛','放大镜','天平','测量','寻宝','地图','坡道','透明片','光影','实验','对比','观察表','向日葵'),
        }[section]
        return [item for item in items if any(word in f"{item.get('activity','')} {item.get('title','')} {item.get('text','')} {item.get('recognize','')}" for word in terms)]
    return items


def valid_version(row,version):
    if (row.version if row else 0)!=version:
        raise HTTPException(409,'这份内容已有更新，请刷新后再操作')


def section_key(class_id,child_id,period,section):
    _,_,sections=dates(period)
    valid = MONTH_ALL if sections is MONTH else sections
    if section not in valid:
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
            period_label = str(period.get('label') or period.get('id') or '本期')[:24]
            with scope(
                child.class_id,
                child.id,
                'respond',
                f'起草成长手册 · {heading}',
                thread_key=f'growth:{child.id}:{period.get("id", "current")}',
                thread_category='growth',
                thread_title=f'【成长册 · 幼儿{child.code} · {period_label}】',
            ):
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
                if not moments and section in {'work','story','trail','change','projects','outdoors','family','summary'}:
                    matched_entries = [supplied[ref] for ref in model.source_ids if ref in supplied]
                    moments = _moments_from_sources(matched_entries or chosen, 4)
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
        auto_r = _auto_review_from_evidence(items, heading, child.name)
        auto_r.manual = manual
        return auto_r, 'material'
    auto_sec = _auto_map_section(section, items, heading, child.name, period.get('theme', ''))
    if auto_sec is not None:
        auto_sec.manual = manual
        return auto_sec, 'material'
    title=period['theme'] if section=='theme' and period['theme'] else heading
    text='\n'.join(f'{item["day"]} · {item["text"][:420]}' for item in sources)
    return Draft(title=title,text=text,manual=manual,source_ids=[x['id'] for x in sources]),'material'


def _auto_moments_from_evidence(evidence: list[dict], heading: str) -> Draft:
    moments = []
    for entry in candidate_sources('moments', evidence)[:6]:
        media = entry.get('media') or entry.get('photos') or []
        if not media:
            continue
        asset = media[0]
        moments.append(
            Moment(
                source_id=entry['id'],
                caption=entry['text'][:1200],
                photo_id=asset['id'] if asset.get('kind') != 'video' else '',
                media_id=asset['id'],
            )
        )
    return Draft(title=heading, moments=moments)


def _auto_review_from_evidence(evidence: list[dict], heading: str, child_name: str = '') -> Draft:
    domain_keywords = {
        '健康': ('户外', '平衡', '动作', '午睡', '午餐', '进餐', '体温', '饮水', '一日生活', '如厕', '肌肉', '精细'),
        '科学': ('自然', '探究', '放大镜', '建构', '桥', '轨道', '天平', '豆芽', '蜗牛', '坡道', '透明片', '地图', '测量', '好奇'),
        '语言': ('阅读', '绘本', '故事', '表达', '倾听', '讲述', '原话', '分享', '续编'),
        '艺术': ('美工', '画', '拓印', '蜡笔', '水彩', '拼贴', '树叶', '松果', '颜色', '感受', '表现', '音乐'),
        '社会': ('合作', '同伴', '角色', '协商', '情绪', '安抚', '分享', '整理', '图书管理员', '毛毡墙', '适应', '入托'),
    }
    domains: dict[str, DomainNote] = {}
    used_ids: list[str] = []
    for name in DOMAINS:
        kws = domain_keywords[name]
        matched = [
            e for e in evidence
            if e.get('kind') != 'upload'
            and any(k in f"{e.get('activity', '')} {e.get('title', '')} {e.get('text', '')}" for k in kws)
        ][:3]
        if matched:
            snippets = [f"「{m['title']}」：{m['text'][:110]}" for m in matched]
            domains[name] = DomainNote(text='；'.join(snippets)[:1400], source_ids=[m['id'] for m in matched])
            used_ids.extend(m['id'] for m in matched)
        else:
            domains[name] = DomainNote()
    if not used_ids and evidence:
        top = [e for e in evidence if e.get('kind') != 'upload'][:3]
        used_ids = [e['id'] for e in top]
    unique_ids = list(dict.fromkeys(used_ids))[:12]
    obs_titles = [e['title'] for e in evidence if e.get('kind') == 'observation'][:3]
    summary = (
        f"本月围绕班级主题，{child_name or '幼儿'}在{'、'.join(f'《{t}》' for t in obs_titles)}等活动中展现出真实而专注的成长足迹，以下结合具体观察与生活实录呈现五大领域表现。"
        if obs_titles
        else "结合本月一日生活与观察记录整理月度综合表现。"
    )
    return Draft(title=heading, text=summary, source_ids=unique_ids, domains=domains)


def _moments_from_sources(sources: list[dict], limit: int = 4) -> list[Moment]:
    out: list[Moment] = []
    seen: set[str] = set()
    for entry in sources:
        if entry['id'] in seen:
            continue
        media = entry.get('media') or entry.get('photos') or []
        if not media:
            continue
        asset = media[0]
        seen.add(entry['id'])
        caption = f"《{entry['title']}》：{entry['text'][:240]}" if entry.get('title') else entry['text'][:240]
        out.append(
            Moment(
                source_id=entry['id'],
                caption=caption[:1200],
                photo_id=asset['id'] if asset.get('kind') != 'video' else '',
                media_id=asset['id'],
            )
        )
        if len(out) >= limit:
            break
    return out


def _auto_map_section(
    section: str,
    evidence: list[dict],
    heading: str,
    child_name: str = '',
    period_theme: str = '',
) -> Draft | None:
    """Intelligently map real observations, video analyses, care & daily logs into ANY month/term section."""
    if section == 'moments':
        d = _auto_moments_from_evidence(evidence, heading)
        return d if d.moments else None
    if section == 'review':
        if not any(e.get('kind') != 'upload' for e in evidence):
            return None
        return _auto_review_from_evidence(evidence, heading, child_name)

    matched = candidate_sources(section, evidence)
    if not matched:
        return None

    who = child_name or '宝贝'
    if section == 'work':
        picks = matched[:4]
        lines = [
            f"· {e['day']}《{e['title']}》（{e.get('activity') or '创作'}）：{e['text'].splitlines()[0][:160]}"
            + (f" —— 发展亮点：{e['recognize'][:110]}" if e.get('recognize') else '')
            for e in picks
        ]
        text = f"本学期，{who}在美工与建构创作中留下了许多富有想象力的作品：\n" + '\n'.join(lines)
        return Draft(
            title=f'{who}的{heading}',
            text=text[:4500],
            source_ids=[e['id'] for e in picks],
            moments=_moments_from_sources(picks, 4),
        )

    if section == 'story':
        picks = matched[:3]
        blocks = []
        for idx, e in enumerate(picks, 1):
            part = [f"【学习故事 {idx} · {e['day']}《{e['title']}》】", f"看见：{e['text'][:280]}"]
            if e.get('quotes'):
                part.append(f"原话实录：“{e['quotes'][0]}”")
            if e.get('recognize'):
                part.append(f"读懂：{e['recognize'][:220]}")
            if e.get('respond'):
                part.append(f"支持：{e['respond'][:200]}")
            blocks.append('\n'.join(part))
        return Draft(
            title=f'{who}的{heading}',
            text='\n\n'.join(blocks)[:4500],
            source_ids=[e['id'] for e in picks],
            moments=_moments_from_sources(picks, 4),
        )

    if section == 'trail':
        chron = sorted(matched, key=lambda x: (x.get('day') or '', x['id']))
        picks = chron[:8]
        lines = [
            f"· {e['day']} · [{e.get('activity') or e['title']}] {e['title']}：{e['text'].splitlines()[0][:140]}"
            for e in picks
        ]
        text = f"按时间轴回望本学期，{who}一步步踏实走过的成长足迹：\n" + '\n'.join(lines)
        return Draft(
            title=f'{who}的{heading}',
            text=text[:4500],
            source_ids=[e['id'] for e in picks],
            moments=_moments_from_sources(list(reversed(picks)), 4),
        )

    if section == 'change':
        chron = sorted(matched, key=lambda x: (x.get('day') or '', x['id']))
        early = chron[0]
        late = chron[-1]
        picks = [early] if early['id'] == late['id'] else [early, late]
        care_hits = [e for e in chron if e['kind'] == 'care'][:2]
        for ch in care_hits:
            if ch['id'] not in {p['id'] for p in picks}:
                picks.append(ch)
        if early['id'] != late['id']:
            text = (
                f"从学期前期到近期，可以清晰看见{who}点点滴滴的成长变化：\n"
                f"· 学期初段（{early['day']} · {early['title']}）：{early['text'].splitlines()[0][:160]}\n"
                f"· 近期表现（{late['day']} · {late['title']}）：{late['text'].splitlines()[0][:180]}\n"
                + (f"· 回应照护中的突破：{care_hits[0]['text'][:160]}\n" if care_hits else '')
                + f"整体来看，{who}在自主尝试、情绪调节与同伴互动的节奏上都更加舒展自信。"
            )
        else:
            text = f"本学期重点成长印记（{late['day']} · {late['title']}）：{late['text'][:280]}"
        return Draft(
            title=f'{who} · {heading}',
            text=text[:4500],
            source_ids=[e['id'] for e in picks][:10],
            moments=_moments_from_sources(picks, 3),
        )

    if section == 'projects':
        picks = matched[:4]
        lines = [
            f"· {e['day']}《{e['title']}》：{e['text'].splitlines()[0][:170]}"
            + (f"（原话：“{e['quotes'][0]}”）" if e.get('quotes') else '')
            for e in picks
        ]
        theme_line = f"围绕班级主题「{period_theme}」，" if period_theme else "在班级项目探究中，"
        text = f"{theme_line}{who}持续投入观察与验证：\n" + '\n'.join(lines)
        return Draft(
            title=f'{who}的{heading}',
            text=text[:4500],
            source_ids=[e['id'] for e in picks],
            moments=_moments_from_sources(picks, 4),
        )

    if section == 'outdoors':
        picks = matched[:4]
        lines = [
            f"· {e['day']}《{e['title']}》：{e['text'].splitlines()[0][:170]}"
            for e in picks
        ]
        text = f"走出教室拥抱自然与阳光，{who}在户外与自然角留下了这些鲜活发现：\n" + '\n'.join(lines)
        return Draft(
            title=f'{who} · {heading}',
            text=text[:4500],
            source_ids=[e['id'] for e in picks],
            moments=_moments_from_sources(picks, 4),
        )

    if section == 'family':
        picks = matched[:4]
        lines = [
            f"· {e['day']}（{e['title']}）：{e['text'].splitlines()[0][:170]}"
            for e in picks
        ]
        text = f"家园携手与温暖依恋的珍贵瞬间：\n" + '\n'.join(lines)
        return Draft(
            title=f'{who} · {heading}',
            text=text[:4500],
            source_ids=[e['id'] for e in picks],
            moments=_moments_from_sources(picks, 3),
        )

    if section == 'fitness':
        picks = matched[:4]
        lines = [f"· {e['day']}（{e['title']}）：{e['text'].splitlines()[0][:160]}" for e in picks]
        text = "以下为本学期已记录的体测与运动实测摘录（具体身高/体重数值如尚未录入，请在下方补充实测数据）：\n" + '\n'.join(lines)
        return Draft(title=heading, text=text[:4500], source_ids=[e['id'] for e in picks])

    # Default / summary (期末综述): weave observations + care + monthly review + daily life
    obs_picks = [e for e in matched if e['kind'] == 'observation'][:4]
    month_picks = [e for e in matched if e['kind'] == 'month'][:2]
    care_picks = [e for e in matched if e['kind'] == 'care'][:2]
    daily_picks = [e for e in matched if e['kind'] == 'daily'][:2]
    used = [*obs_picks, *month_picks, *care_picks, *daily_picks][:10]
    titles = '、'.join(f'《{e["title"]}》' for e in obs_picks[:3])
    parts = [
        f"这一学期，{who}在氧气教室的一日生活与自由探索中稳步舒展。"
        + (f"从{titles}等真实观察片段中，我们看见了孩子专注而独特的学习方式。" if titles else ""),
    ]
    if obs_picks and obs_picks[0].get('recognize'):
        parts.append(f"核心发展亮点：{obs_picks[0]['recognize'][:220]}")
    if care_picks:
        parts.append(f"一日照护与情绪成长：在「{care_picks[0]['title']}」等日常回应中，{care_picks[0]['text'][:150]}")
    if month_picks:
        parts.append(f"月度成长汇总印证：{month_picks[0]['text'][:180]}")
    elif daily_picks:
        parts.append(f"日常班况印象：{daily_picks[0]['text'][:140]}")
    parts.append(f"愿新学期里，我们继续跟随{who}的好奇微光，在温暖陪伴中迎接更多自主成长的惊喜。")
    return Draft(
        title=f'{who} · {heading}',
        text='\n'.join(parts)[:4500],
        source_ids=[e['id'] for e in used],
        moments=_moments_from_sources(obs_picks, 3),
    )


def _ai_full_map_child(
    db: Session,
    child: Child,
    current: dict,
    evidence: list[dict],
    target_sections: list[str],
) -> tuple[dict[str, Draft], str]:
    """Use AI to map ALL target sections of one child's handbook in a single call, with verified source_ids."""
    config = settings()
    mapped: dict[str, Draft] = {}
    mode = 'auto'
    if config.ai_mode == 'live' and config.app_mode != 'demo' and target_sections:
        originals = original_media_allowed(child.class_id)
        def safe(t: str) -> str:
            return t if originals else safe_text(t, db, child.class_id)

        non_upload = [e for e in evidence if e.get('kind') != 'upload' and not e.get('waiting')][:24]
        ai_sections = [s for s in target_sections if s not in {'fitness', 'moments', 'review'}]
        if non_upload and ai_sections:
            payload = {
                '周期': current['id'],
                '班级主题': safe(current.get('theme', '')),
                '待映射栏目': {s: current['sections'][s] for s in ai_sections},
                '全量原始记录（含观察/视频实录/照护/班况/月度手册）': [
                    {
                        'id': e['id'],
                        'day': e['day'],
                        'kind': e['kind'],
                        'activity': e.get('activity', ''),
                        'title': safe(e['title']),
                        'text': safe(e['text'][:420]),
                        'recognize': safe(e.get('recognize', '')[:220]),
                    }
                    for e in non_upload
                ],
            }
            messages = [
                {
                    'role': 'system',
                    'content': (
                        '你是幼儿园成长手册智能整理助理。根据提供的本学期/本月真实观察记录、视频实录、照护记录和生活日志，'
                        '自动把最贴切的素材分别映射到各个栏目，生成自然温暖、有行为细节的中文初稿，避免老师重复填写。'
                        '规则：1) 严格以输入事实为据，绝不编造未发生事件或体测数值；2) 每栏必须附带真实匹配的 source_ids；'
                        '3) 某栏目若确实缺乏对应资料，请不要强行凑数（跳过该栏即可）。'
                    ),
                },
                {'role': 'user', 'content': json.dumps(payload, ensure_ascii=False)},
            ]
            db.rollback()
            try:
                cur_label = str(current.get('label') or current.get('id') or '本期')[:24]
                with scope(
                    child.class_id,
                    child.id,
                    'assemble',
                    f'AI 一键映射成长手册（{current["id"]}）',
                    thread_key=f'growth:{child.id}:{current["id"]}',
                    thread_category='growth',
                    thread_title=f'【成长册 · 幼儿{child.code} · {cur_label}】',
                ):
                    res = ai.chat(
                        config.text_model,
                        messages,
                        schema=FullMapAI.model_json_schema(),
                        purpose='text',
                        effort='medium',
                        codex_model=config.codex_guidance_model,
                    )
                res.pop('_provider', None)
                parsed = FullMapAI.model_validate(res)
                by_id = {e['id']: e for e in non_upload}
                for item in parsed.sections:
                    sec = item.section
                    if sec not in ai_sections or not item.text.strip():
                        continue
                    valid_ids = [sid for sid in dict.fromkeys(item.source_ids) if sid in by_id][:12]
                    if not valid_ids:
                        continue
                    matched_entries = [by_id[sid] for sid in valid_ids]
                    mapped[sec] = Draft(
                        title=safe(item.title).strip()[:160] or f"{child.name} · {current['sections'][sec]}",
                        text=safe(item.text).strip()[:4500],
                        source_ids=valid_ids,
                        moments=_moments_from_sources(matched_entries, 4),
                    )
                if mapped:
                    mode = 'ai'
            except (ValidationError, ai.AnalysisError, OSError):
                db.rollback()

    # Fill any remaining unmapped sections deterministically from real evidence
    for sec in target_sections:
        if sec in mapped:
            continue
        fallback = _auto_map_section(sec, evidence, current['sections'][sec], child.name, current.get('theme', ''))
        if fallback is not None:
            mapped[sec] = fallback
    return mapped, mode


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
        child_obj = care_media.child_for(db,class_id,child_id)
        evidence = source_pool(db,class_id,child_id,period)
        sections_out = {}
        for section in current['sections']:
            existing_row = next((row for row in rows if row.section==section and row.child_id==child_id), None)
            if existing_row:
                sections_out[section] = section_view(existing_row)
            else:
                auto_draft = _auto_map_section(
                    section, evidence, current['sections'][section], child_obj.name, current.get('theme', '')
                )
                if auto_draft is not None:
                    sections_out[section] = {
                        'version': 0,
                        'content': auto_draft.model_dump(),
                        'state': 'draft',
                        'auto_synced': True,
                    }
                else:
                    sections_out[section] = section_view(None)
        payload.update(sections=sections_out, evidence=evidence)
    return payload


@router.post('/auto-map')
def auto_map_handbook(
    class_id: str,
    period: str,
    body: AutoMapInput,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    """One-click AI/smart extraction from observations, video analyses, care & daily logs into ALL sections."""
    require_class(teacher, class_id)
    require_editor(teacher)
    current = period_view(db, class_id, period)
    daily.lock_class(db, class_id)
    if body.scope == 'child':
        if not body.child_id:
            raise HTTPException(422, '请先选择幼儿')
        targets = [care_media.child_for(db, class_id, body.child_id)]
    else:
        targets = [child for child in eligible_children(db, class_id) if child.consent]

    section_keys = list(current['sections'].keys())
    mapped_children = 0
    mapped_sections = 0
    mapped_media = 0
    skipped_confirmed = 0
    used_mode = 'auto'

    for child in targets:
        evidence = source_pool(db, class_id, child.id, period)
        if not evidence:
            continue
        existing_rows = {
            r.section: r
            for r in db.query(GrowthSection).filter_by(class_id=class_id, child_id=child.id, period=period).all()
        }
        eligible_sections = []
        for sec in section_keys:
            row = existing_rows.get(sec)
            if row and row.state == 'confirmed':
                skipped_confirmed += 1
                continue
            if row and not body.overwrite_drafts:
                continue
            eligible_sections.append(sec)
        if not eligible_sections:
            continue

        if body.scope == 'child' and body.use_ai:
            mapped_map, used_mode = _ai_full_map_child(db, child, current, evidence, eligible_sections)
        else:
            mapped_map = {}
            for sec in eligible_sections:
                draft_obj = _auto_map_section(sec, evidence, current['sections'][sec], child.name, current.get('theme', ''))
                if draft_obj is not None:
                    mapped_map[sec] = draft_obj

        child_touched = False
        for sec, draft_obj in mapped_map.items():
            row = existing_rows.get(sec)
            if row and row.state == 'confirmed':
                continue
            if not row:
                row = GrowthSection(
                    class_id=class_id,
                    child_id=child.id,
                    period=period,
                    section=sec,
                    version=1,
                    state='draft',
                    content=draft_obj.model_dump(),
                    actor=teacher.id,
                    updated_at=now(),
                )
                db.add(row)
            else:
                row.content = draft_obj.model_dump()
                row.version += 1
                row.actor = teacher.id
                row.updated_at = now()
            mapped_sections += 1
            mapped_media += len(draft_obj.moments)
            child_touched = True
        if child_touched:
            mapped_children += 1

    audit(
        db,
        teacher,
        'growth_handbook_auto_mapped',
        period,
        scope=body.scope,
        mode=used_mode,
        children=mapped_children,
        sections=mapped_sections,
    )
    db.commit()
    return {
        'ok': True,
        'mode': used_mode,
        'period': period,
        'scope': body.scope,
        'mapped_children': mapped_children,
        'mapped_sections': mapped_sections,
        'mapped_media': mapped_media,
        'skipped_confirmed': skipped_confirmed,
    }


@router.post('/sync-month')
def sync_month_from_observations(class_id:str, period:str, teacher=Depends(current_teacher), db:Session=Depends(get_db)):
    """Sync all children's confirmed observations & photos of the month into GrowthHandbook without overwriting confirmed edits."""
    require_class(teacher, class_id)
    require_editor(teacher)
    current = period_view(db, class_id, period)
    if current['type'] != 'month':
        raise HTTPException(422, '仅支持按月份同步观察记录到月度手册')
    daily.lock_class(db, class_id)
    active = [child for child in eligible_children(db, class_id) if child.consent]
    synced_children = 0
    synced_moments = 0
    for child in active:
        evidence = source_pool(db, class_id, child.id, period)
        if not evidence:
            continue
        touched = False
        # 1. Sync moments (append newly confirmed photo observations without erasing teacher edits!)
        m_key = (class_id, child.id, period, 'moments')
        m_row = db.get(GrowthSection, m_key)
        auto_m = _auto_moments_from_evidence(evidence, MONTH['moments'])
        if auto_m.moments:
            if not m_row:
                m_row = GrowthSection(
                    class_id=class_id, child_id=child.id, period=period, section='moments',
                    version=1, state='draft', content=auto_m.model_dump(), actor=teacher.id, updated_at=now(),
                )
                db.add(m_row)
                synced_moments += len(auto_m.moments)
                touched = True
            else:
                cur_draft = Draft.model_validate(m_row.content)
                seen_src = {m.source_id for m in cur_draft.moments}
                additions = [m for m in auto_m.moments if m.source_id not in seen_src]
                if additions:
                    cur_draft.moments = [*cur_draft.moments, *additions][:12]
                    m_row.content = cur_draft.model_dump()
                    m_row.version += 1
                    m_row.actor = teacher.id
                    m_row.updated_at = now()
                    synced_moments += len(additions)
                    touched = True
        # 2. Pre-fill review draft if empty
        r_key = (class_id, child.id, period, 'review')
        r_row = db.get(GrowthSection, r_key)
        if not r_row and any(e.get('kind') != 'upload' for e in evidence):
            auto_r = _auto_review_from_evidence(evidence, MONTH['review'], child.name)
            db.add(
                GrowthSection(
                    class_id=class_id, child_id=child.id, period=period, section='review',
                    version=1, state='draft', content=auto_r.model_dump(), actor=teacher.id, updated_at=now(),
                )
            )
            touched = True
        if touched:
            synced_children += 1
    audit(db, teacher, 'growth_month_synced', period, children=synced_children, moments=synced_moments)
    db.commit()
    return {'ok': True, 'synced_children': synced_children, 'synced_moments': synced_moments}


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
    if sections is MONTH:
        intro_key=(class_id,CLASS_THEME_CHILD_ID,period,'theme')
        intro_row=db.get(GrowthSection,intro_key)
        intro_text=body.theme_intro.strip()
        if intro_text or intro_row:
            if not intro_row:
                intro_row=GrowthSection(
                    class_id=class_id,child_id=CLASS_THEME_CHILD_ID,period=period,section='theme',
                    version=1,state='confirmed',
                    content=Draft(title=row.theme or '本月主题',text=intro_text).model_dump(),
                    actor=teacher.id,updated_at=now(),
                )
                db.add(intro_row)
            else:
                intro_row.version+=1
                intro_row.state='confirmed'
                intro_row.content=Draft(title=row.theme or '本月主题',text=intro_text).model_dump()
                intro_row.actor,intro_row.updated_at=teacher.id,now()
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
            or any(d.text.strip() for d in data.domains.values()) or (section=='theme' and data.title.strip()!=MONTH_ALL['theme'] and data.title.strip())):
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
