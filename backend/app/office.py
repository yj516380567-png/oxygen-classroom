"""Teacher-scoped business facade; also the future WorkBuddy integration boundary."""
import asyncio
from datetime import date, datetime, timedelta, timezone
import hashlib
import io
import json
import logging
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import ai, daily, growth, learning_methods, office_studio, research, task_models, teacher_guidance
from .agent_models import (
    AgentCall,
    CustomKnowledgeEntry,
    FeatureRequest,
    FeltBoardMedia,
    FeltBoardPin,
    HiddenKnowledgeEntry,
    ObservationTaskOptions,
    OfficeTask,
    WorkerHeartbeat,
)
from .media import Storage
from .agent_prompts import REGISTRY, role_prompt, prompt_catalog
from .agent_runtime import scope
from .codex_engine import availability, max_parallel_slots
from .story_pipeline import VERSION as STORY_VERSION, model_for
from .config import original_media_allowed, settings
from .db import SessionLocal, get_db
from .models import AuditEvent, BatchJob, BatchItem, Child, DailyExtraction, Job, Knowledge, Observation, ObservationBatch, SupportAction, Teacher, now, uid
from .security import current_teacher, require_class, require_editor, redact, audit

router = APIRouter(prefix='/api/office')
CAPABILITIES = [
    {'id':'observation','name':'儿童观察','role':'notice','description':'素材→注意→识别→回应→一次审核','action':'observation'},
    {'id':'daily','name':'家园日志','role':'daily','description':'教师实录→字段草稿→审核→生成Word','action':'daily'},
    {'id':'research','name':'班级教研','role':'research','description':'已确认记录→班级发现→课程支持建议','action':'research'},
]

HANDOFFS = {'media':'notice','notice':'guidance','guidance':'assemble','assemble':'review'}

def worker_heartbeat():
    # A separate heartbeat stays responsive while media or model processing blocks a worker.
    while True:
        try:
            with SessionLocal() as db:
                changed = db.execute(update(WorkerHeartbeat).where(WorkerHeartbeat.name == 'office')
                                     .values(updated_at=now()))
                if not changed.rowcount:
                    db.add(WorkerHeartbeat(name='office', updated_at=now()))
                db.commit()
        except Exception as error:
            logging.getLogger(__name__).warning('Office heartbeat will retry (%s)', type(error).__name__)
        time.sleep(8)


def task_data(row):
    return dict(id=row.id, capability=row.capability, instruction=row.instruction,
        status=row.status, result=row.result, error=row.error, version=row.version,
        model_selection=row.result.get('model_selection', {}),
        model_snapshot=row.result.get('model_snapshot', {}),
        created_at=row.created_at.isoformat(), updated_at=row.updated_at.isoformat())


@router.get('/state')
def state(class_id: str, teacher=Depends(current_teacher), db: Session=Depends(get_db)):
    require_class(teacher, class_id)
    task_query = db.query(OfficeTask).filter_by(class_id=class_id, teacher_id=teacher.id).filter(OfficeTask.status!='deleted')
    tasks = task_query.order_by(OfficeTask.created_at.desc()).limit(25).all()
    current_tasks = task_query.filter(OfficeTask.status.in_(['queued','running','review'])).all()
    tasks = list({task.id: task for task in [*tasks, *current_tasks]}.values())
    hidden = db.query(ObservationTaskOptions.batch_id).filter_by(hidden=True)
    batch_query = db.query(ObservationBatch).filter_by(class_id=class_id, deleted_at=None).filter(
        ObservationBatch.id.not_in(hidden.statement))
    batches = batch_query.order_by(ObservationBatch.created_at.desc()).limit(25).all()
    active_batches = batch_query.filter(ObservationBatch.stage.in_(['processing','review','mapping'])).all()
    batches = list({batch.id: batch for batch in [*batches, *active_batches]}.values())
    batch_ids = [b.id for b in batches]
    business_ids = set(batch_ids + [r.id for r in tasks] + [class_id])
    call_query = db.query(AgentCall).filter(AgentCall.class_id==class_id, AgentCall.business_id.in_(business_ids))
    calls = call_query.order_by(AgentCall.created_at.desc()).limit(100).all()
    active_calls = call_query.filter(AgentCall.status.in_(['queued','running'])).all()
    calls = list({call.id: call for call in [*calls, *active_calls]}.values())
    latest_jobs={}
    for job in db.query(BatchJob).filter(BatchJob.batch_id.in_(batch_ids)).order_by(BatchJob.created_at.desc()).all():
        latest_jobs.setdefault(job.batch_id,job)
    for call in calls:
        if call.status not in {'running','queued'}:
            continue
        job=latest_jobs.get(call.business_id)
        if job and (job.status not in {'running','queued'} or job.created_at > call.created_at):
            call.status='cancelled'
        elif call.updated_at.replace(tzinfo=timezone.utc) < now()-timedelta(seconds=settings().codex_timeout*2+120):
            call.status='failed'
            call.error='处理连接已中断，已完成的环节保留，请打开任务重试'
    db.commit()
    roles = [
        {k: v for k, v in r.items() if k not in {'prompt_text'}}
        for r in office_studio.effective_class_agents(db, class_id, include_disabled=False)
    ]
    dynamic_handoffs = dict(HANDOFFS)
    for role in roles:
        if role.get('handoff_to'):
            dynamic_handoffs[role['id']] = role['handoff_to'][0]
    for role in roles:
        identifier=role['id']
        relevant={identifier,'guidance'} if identifier in {'recognize','respond'} else {identifier}
        role_calls=[c for c in calls if c.role in relevant]
        active=[c for c in role_calls if c.status in {'queued','running'}]
        running=next((c for c in active if c.status=='running'),None)
        latest=max(role_calls,key=lambda call:call.updated_at,default=None)
        last_used=next((c.model for c in role_calls if c.model),'')
        failed=latest and latest.status=='failed'
        focus = running or (active[0] if active else latest if failed else None)
        role.update(status='working' if running else 'queued' if active else 'error' if failed else 'idle',
                    active_count=len(active),phase=(running or active[0]).phase if active else '上次处理未完成，可从任务重试' if failed else '随时可以交办',
                    business_id=focus.business_id if focus else None,
                    model=running.model if running else '',last_model=last_used,
                    configured_model=role.get('model_id') or (model_for(identifier) if role.get('is_builtin') else ''),
                    workstation='guidance' if identifier in {'recognize','respond'} else identifier,
                    last_status=latest.status if latest else None)
    batch_rows = []
    for b in batches:
        items = db.query(BatchItem).filter_by(batch_id=b.id).all()
        job = latest_jobs.get(b.id)
        batch_rows.append(dict(id=b.id,title=b.notes[:48] or '观察素材',status=b.stage,
            count=len(b.child_ids)-sum(i.status=='removed' and i.child_id in b.child_ids for i in items), review_count=sum(i.status=='review' for i in items),
            failed_count=sum(i.status=='failed' for i in items),insufficient_count=sum(i.status=='insufficient' for i in items),version=b.version, archived=any(i.status=='confirmed' for i in items),
            progress=job.progress if job else 0, phase='本批学习故事已归档' if b.stage=='confirmed' else job.phase if job else '请添加素材与观察对象',
            job_status=job.status if job else '', error=job.error if job else '',
            created_at=b.created_at.isoformat()))
        if job and job.kind in {'prepare','manual_prepare','full_video'} and job.status in {'queued','running'}:
            media_role = next((r for r in roles if r['id']=='media'), None)
            if media_role and (media_role['status'] in {'idle','error'} or (media_role['status']=='queued' and job.status=='running')):
                media_role.update(status='working' if job.status=='running' else 'queued',phase=job.phase,business_id=b.id)
    hidden_items=db.query(BatchItem.observation_id).filter(
        BatchItem.batch_id.in_(hidden.statement),BatchItem.observation_id.is_not(None))
    pending = db.query(Observation).filter_by(class_id=class_id, stage='review', deleted_at=None).filter(
        Observation.id.not_in(hidden_items.statement)).count()+sum(t.status=='review' for t in tasks)
    heartbeat = db.get(WorkerHeartbeat, 'office')
    seen = heartbeat.updated_at.replace(tzinfo=timezone.utc) if heartbeat else None
    worker = {'online': bool(seen and now()-seen < timedelta(seconds=30)),
              'last_seen': seen.isoformat() if seen else None}
    return dict(engine=availability(), worker=worker, roles=roles, capabilities=CAPABILITIES,
        batches=batch_rows, tasks=[task_data(r) for r in tasks], pending=pending,
        events=[dict(id=c.id,role=c.role,phase=c.phase,status=c.status,model=c.model,
                     usage=c.usage,error=c.error,kind=c.provider,business_id=c.business_id,
                     at=c.updated_at.replace(tzinfo=timezone.utc).isoformat()) for c in calls[:40]],
        handoffs=[dict(id=c.id,source=c.role,target=dynamic_handoffs[c.role],business_id=c.business_id,
                       at=c.updated_at.replace(tzinfo=timezone.utc).isoformat())
                  for c in calls if c.provider=='workflow' and c.status=='succeeded' and c.role in dynamic_handoffs][:30],
        prompt_version=STORY_VERSION, research_version=research.VERSION,
        sample=settings().office_sample or settings().app_mode=='demo',
        limits={'model_tasks':max_parallel_slots(),'local_media_tasks':3,'files':10,'seconds':180,'megabytes':100})


@router.get('/scene-data')
def scene_data(class_id: str, teacher=Depends(current_teacher), db: Session=Depends(get_db)):
    """Only confirmed records with active consent drive the interactive room."""
    require_class(teacher,class_id)
    moment=now()
    archived=db.query(Observation).join(Child,Child.id==Observation.child_id).filter(
        Observation.class_id==class_id,Observation.stage=='confirmed',Observation.deleted_at.is_(None),
        Child.class_id==class_id,Child.consent.is_(True),Child.withdrawn_at.is_(None))
    recent=archived.order_by(Observation.reviewed_at.desc().nulls_last(),
        Observation.observed_at.desc(),Observation.id.desc()).limit(6).all()
    counts={sector['id']:0 for sector in research.SECTORS}
    covers={clue:sector['id'] for sector in research.SECTORS for clue in sector['clues']}
    window=archived.filter(Observation.observed_at>=moment-timedelta(days=30),Observation.observed_at<=moment)
    covered=0
    for (analysis,) in window.with_entities(Observation.analysis).yield_per(100):
        covered+=1
        interpretations=(analysis or {}).get('interpretations') or []
        seen={covers.get(item.get('clue')) for item in interpretations if isinstance(item,dict)}
        for sector_id in seen - {None}:
            counts[sector_id]+=1
    planned=db.query(SupportAction).filter(
        SupportAction.class_id==class_id,SupportAction.status=='planned',
        SupportAction.observation_id.in_(archived.with_entities(Observation.id).statement)).count()
    counts_by_child=dict(archived.with_entities(Observation.child_id,func.count(Observation.id))
        .group_by(Observation.child_id).all())
    children=db.query(Child).filter_by(class_id=class_id,withdrawn_at=None).order_by(Child.code).all()
    current_month=datetime.now(ZoneInfo('Asia/Shanghai')).strftime('%Y-%m')
    period_row=db.get(growth.GrowthPeriod,(class_id,current_month))
    felt_rows=active_felt_pins(db, class_id)
    tv_feed=_build_tv_feed(db, class_id, children, archived)
    return {
        'children_archives':[{'id':child.id,'name':child.name if child.consent else '幼儿 '+child.code,
            'code':child.code,'count':counts_by_child.get(child.id,0),'available':bool(child.consent)} for child in children],
        'archive_total':archived.count(),
        'recent_archives':[{'id':row.id,'title':redact(row.title,db),
            'observed_at':row.observed_at.replace(tzinfo=timezone.utc).isoformat(),
            'archived_at':(row.reviewed_at or row.observed_at).replace(tzinfo=timezone.utc).isoformat()} for row in recent],
        'window_days':30,
        'window_total':covered,
        'followups':planned,
        'month_period':current_month,
        'month_theme':period_row.theme if period_row else '',
        'felt_pins':[felt_pin_view(pin) for pin in felt_rows],
        'tv_feed':tv_feed,
        'sectors':[{key:sector[key] for key in ('id','name','color','clues')} |
                   {'count':counts[sector['id']]} for sector in research.SECTORS],
    }


def _build_tv_feed(db: Session, class_id: str, children: list[Child], archived_query) -> dict:
    """Assemble live 3-channel data for the 3D classroom wall smart TV (radar, moments, daily care challenge)."""
    from . import care_cases
    from .models import Asset, DailyRecord

    originals = original_media_allowed(class_id)
    child_by_id = {c.id: c for c in children}

    # Channel 1: Live care anomaly radar + today's attendance & pending observations
    radar = care_cases.scan_daily_radar(db, class_id, window_days=7)
    latest_day = radar['summary']['latest_day']
    present_today = (
        db.query(DailyRecord)
        .filter_by(class_id=class_id, day=latest_day, attendance='present')
        .count()
    )
    pending_obs = (
        db.query(Observation)
        .join(Child, Child.id == Observation.child_id)
        .filter(
            Observation.class_id == class_id,
            Observation.stage == 'review',
            Observation.deleted_at.is_(None),
            Child.consent.is_(True),
            Child.withdrawn_at.is_(None),
        )
        .count()
    )

    # Channel 2: Confirmed observation photo moments + child quotes for gallery slideshow
    recent_obs = (
        archived_query.order_by(Observation.observed_at.desc(), Observation.id.desc())
        .limit(24)
        .all()
    )
    moments = []
    for obs in recent_obs:
        assets = (
            db.query(Asset)
            .filter_by(observation_id=obs.id, kind='image')
            .order_by(Asset.id.asc())
            .all()
        )
        photo_url = ''
        for asset in assets:
            if not originals and not asset.privacy_reviewed:
                continue
            frames = asset.frames or []
            if frames:
                frame = frames[0]
                if originals and frame.get('raw_key'):
                    photo_url = f'/api/assets/{asset.id}/frames/0?variant=raw'
                    break
                if frame.get('analysis_usable', True) and frame.get('safe_key'):
                    photo_url = f'/api/assets/{asset.id}/frames/0?variant=safe'
                    break
            elif originals:
                photo_url = f'/api/assets/{asset.id}/content'
                break
        if not photo_url:
            continue
        analysis = obs.analysis or {}
        quotes = [
            str(q.get('text') or '').strip()
            for q in (analysis.get('quotes') or [])
            if isinstance(q, dict) and str(q.get('text') or '').strip()
        ]
        notice_txt = str(((analysis.get('story') or {}).get('notice') or obs.notes or '')).strip()
        quote_line = quotes[0] if quotes else notice_txt.splitlines()[0][:64]
        ch = child_by_id.get(obs.child_id)
        moments.append({
            'id': obs.id,
            'child_id': obs.child_id,
            'child_name': ch.name if (ch and ch.consent) else '米芽宝贝',
            'title': obs.title,
            'activity': obs.activity or '区域探索',
            'day': obs.observed_at.astimezone(ZoneInfo('Asia/Shanghai')).strftime('%m-%d'),
            'quote': quote_line[:80],
            'photo_url': photo_url,
        })
        if len(moments) >= 8:
            break

    # Channel 3: Daily Hangzhou / West Lake responsive-care challenge
    cases = care_cases.CLASSIC_CASES
    day_seed = sum(ord(ch) for ch in latest_day)
    picked_case = cases[0] if cases else None
    if cases and len(cases) > 1:
        # Prioritize iconic curtain/meal/nap cases cleanly while rotating daily
        featured = [cases[0], cases[3], cases[5], cases[6], cases[8], cases[1]]
        picked_case = featured[day_seed % len(featured)]

    return {
        'day': latest_day,
        'today_logged': radar['summary']['today_logged'],
        'present_today': present_today,
        'total_children': radar['summary']['total_children'],
        'pending_observations': pending_obs,
        'alert_count': radar['summary']['alert_children'],
        'pending_care_reactions': radar['summary']['pending_reaction_count'],
        'alerts': [
            {
                'child_id': a['child_id'],
                'child_name': a['child_name'],
                'priority': a['priority'],
                'focus': a['suggested_focus'],
                'detail': a['flags'][0]['detail'] if a['flags'] else '',
            }
            for a in radar['alerts'][:4]
        ],
        'moments': moments,
        'challenge': {
            'id': picked_case['id'],
            'code': picked_case['code'],
            'region_tag': picked_case['region_tag'],
            'scene': picked_case['scene'],
            'title': picked_case['title'],
            'behavior_cue': picked_case['behavior_cue'],
            'failed_practice': picked_case['failed_practice'],
            'success_practice': picked_case['success_practice'],
            'key_phrase': picked_case['key_phrase'],
            'decode_note': picked_case['decode_note'],
        } if picked_case else None,
    }


def felt_pin_view(pin: FeltBoardPin):
    return {
        'id': pin.id,
        'kind': pin.kind,
        'wall': getattr(pin, 'wall', None) or 'right',
        'title': pin.title,
        'body': pin.body,
        'color': pin.color,
        'x': pin.x,
        'y': pin.y,
        'scale': float(getattr(pin, 'scale', None) or 1.0),
        'tilt': pin.tilt,
        'media_id': pin.media_id,
        'image_url': f'/api/office/felt-board/media/{pin.media_id}' if pin.media_id else '',
        'link_kind': pin.link_kind,
        'link_id': pin.link_id,
        'created_at': pin.created_at.replace(tzinfo=timezone.utc).isoformat(),
    }


class FeltPinCreate(BaseModel):
    class_id: str
    kind: str = Field(default='note')
    wall: Literal['right', 'left'] = 'right'
    title: str = Field(default='', max_length=120)
    body: str = Field(default='', max_length=1200)
    color: str = Field(default='#FFF9EB', max_length=24)
    x: float = Field(default=0.5, ge=0.04, le=0.96)
    y: float = Field(default=0.5, ge=0.06, le=0.94)
    scale: float = Field(default=1.0, ge=0.55, le=1.85)
    tilt: float = Field(default=0.0, ge=-0.12, le=0.12)
    media_id: str | None = None
    link_kind: str = Field(default='', max_length=24)
    link_id: str = Field(default='', max_length=80)


class FeltPinUpdate(BaseModel):
    wall: Literal['right', 'left'] | None = None
    title: str | None = Field(default=None, max_length=120)
    body: str | None = Field(default=None, max_length=1200)
    color: str | None = Field(default=None, max_length=24)
    x: float | None = Field(default=None, ge=0.04, le=0.96)
    y: float | None = Field(default=None, ge=0.06, le=0.94)
    scale: float | None = Field(default=None, ge=0.55, le=1.85)
    tilt: float | None = Field(default=None, ge=-0.12, le=0.12)
    link_kind: str | None = Field(default=None, max_length=24)
    link_id: str | None = Field(default=None, max_length=80)


MAX_FELT_PINS = 24
MAX_FELT_PIXELS = 40_000_000


def _valid_observation_link(db: Session, class_id: str, link_id: str) -> bool:
    if not link_id:
        return False
    obs = db.get(Observation, link_id)
    if not obs or obs.class_id != class_id or obs.deleted_at is not None:
        return False
    child = db.get(Child, obs.child_id)
    return bool(child and child.class_id == class_id and child.consent and child.withdrawn_at is None)


def active_felt_pins(db: Session, class_id: str) -> list[FeltBoardPin]:
    rows = (
        db.query(FeltBoardPin)
        .filter_by(class_id=class_id)
        .order_by(FeltBoardPin.created_at.desc())
        .limit(MAX_FELT_PINS)
        .all()
    )
    visible: list[FeltBoardPin] = []
    for pin in rows:
        if pin.link_kind == 'observation' and not _valid_observation_link(db, class_id, pin.link_id):
            continue
        visible.append(pin)
    return visible


def _process_felt_image(raw: bytes) -> bytes:
    try:
        with Image.open(io.BytesIO(raw)) as probe:
            w, h = probe.size
            if w <= 0 or h <= 0 or (w * h) > MAX_FELT_PIXELS:
                raise ValueError('图片分辨率过高，请压缩后重新上传')
            image = ImageOps.exif_transpose(probe).convert('RGB')
        image.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
        out = io.BytesIO()
        image.save(out, format='JPEG', quality=86, optimize=True)
        return out.getvalue()
    except Image.DecompressionBombError:
        raise ValueError('图片分辨率过高，请压缩后重新上传') from None
    except (UnidentifiedImageError, OSError):
        raise ValueError('请上传有效的 JPG、PNG 或 WebP 图片') from None


def _detach_orphan_felt_media(db: Session, media_id: str | None) -> str | None:
    """Delete orphan FeltBoardMedia DB row and return its storage key for post-commit cleanup."""
    if not media_id:
        return None
    still_used = db.query(FeltBoardPin.id).filter_by(media_id=media_id).first()
    if still_used:
        return None
    media = db.get(FeltBoardMedia, media_id)
    if not media:
        return None
    key = media.storage_key
    db.delete(media)
    return key


class FeltThemeUpdate(BaseModel):
    class_id: str = Field(min_length=1, max_length=64)
    theme: str = Field(default='', max_length=160)
    theme_intro: str | None = Field(default=None, max_length=2400)


@router.get('/felt-board')
def get_felt_board(class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, class_id)
    current_month = datetime.now(ZoneInfo('Asia/Shanghai')).strftime('%Y-%m')
    pv = growth.period_view(db, class_id, current_month)
    pins = active_felt_pins(db, class_id)
    return {
        'period': current_month,
        'theme': pv['theme'],
        'theme_intro': pv['theme_intro'],
        'pins': [felt_pin_view(pin) for pin in pins],
    }


@router.put('/felt-board/theme')
def update_felt_theme(body: FeltThemeUpdate, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    """Edit the class-wide monthly theme directly from the 3D Felt Wall — 100% single-source synced with GrowthHandbook!"""
    require_class(teacher, body.class_id)
    require_editor(teacher)
    current_month = datetime.now(ZoneInfo('Asia/Shanghai')).strftime('%Y-%m')
    start, end, _ = growth.dates(current_month)
    daily.lock_class(db, body.class_id)
    row = db.get(growth.GrowthPeriod, (body.class_id, current_month))
    if not row:
        row = growth.GrowthPeriod(
            class_id=body.class_id,
            period=current_month,
            start=start.isoformat(),
            end=end.isoformat(),
            theme=body.theme.strip(),
            version=1,
        )
        db.add(row)
    else:
        row.theme = body.theme.strip()
        row.version += 1
    if body.theme_intro is not None:
        intro_key = (body.class_id, growth.CLASS_THEME_CHILD_ID, current_month, 'theme')
        intro_row = db.get(growth.GrowthSection, intro_key)
        intro_text = body.theme_intro.strip()
        if not intro_row:
            intro_row = growth.GrowthSection(
                class_id=body.class_id,
                child_id=growth.CLASS_THEME_CHILD_ID,
                period=current_month,
                section='theme',
                version=1,
                state='confirmed',
                content=growth.Draft(title=row.theme or '本月主题', text=intro_text).model_dump(),
                actor=teacher.id,
                updated_at=now(),
            )
            db.add(intro_row)
        else:
            intro_row.version += 1
            intro_row.state = 'confirmed'
            intro_row.content = growth.Draft(title=row.theme or '本月主题', text=intro_text).model_dump()
            intro_row.actor, intro_row.updated_at = teacher.id, now()
    audit(db, teacher, 'felt_theme_synced', current_month, theme=row.theme)
    db.commit()
    pv = growth.period_view(db, body.class_id, current_month)
    return {'period': current_month, 'theme': pv['theme'], 'theme_intro': pv['theme_intro']}


@router.post('/felt-board/pins')
def create_felt_pin(body: FeltPinCreate, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, body.class_id)
    require_editor(teacher)
    if body.kind not in {'theme', 'photo', 'note', 'record'}:
        raise HTTPException(422, '不支持的毛毡板贴片类型')
    if body.link_kind not in {'', 'observation', 'growth', 'research', 'care', 'daily'}:
        raise HTTPException(422, '不支持的关联页面类型')
    if not body.title.strip() and not body.body.strip() and not body.media_id:
        raise HTTPException(422, '请填写贴片内容或上传照片')
    if body.link_kind == 'observation' and not _valid_observation_link(db, body.class_id, body.link_id):
        raise HTTPException(422, '所选观察记录不可用或幼儿授权已撤回')
    if len(active_felt_pins(db, body.class_id)) >= MAX_FELT_PINS:
        raise HTTPException(422, f'毛毡墙最多张贴 {MAX_FELT_PINS} 张贴片，请先摘下旧贴片')
    if body.media_id:
        media = db.get(FeltBoardMedia, body.media_id)
        if not media or media.class_id != body.class_id:
            raise HTTPException(404, '找不到对应的照片素材')
    pin_id = uid()
    wall = body.wall if body.wall in {'right', 'left'} else 'right'
    pin = FeltBoardPin(
        id=pin_id,
        class_id=body.class_id,
        teacher_id=teacher.id,
        kind=body.kind,
        wall=wall,
        title=body.title.strip(),
        body=body.body.strip(),
        color=body.color or '#FFF9EB',
        x=body.x,
        y=body.y,
        scale=body.scale,
        tilt=body.tilt,
        media_id=body.media_id,
        link_kind=body.link_kind,
        link_id=body.link_id,
    )
    db.add(pin)
    audit(db, teacher, 'felt_pin_created', pin_id, class_id=body.class_id)
    db.commit()
    db.refresh(pin)
    return felt_pin_view(pin)


@router.patch('/felt-board/pins/{pin_id}')
def update_felt_pin(pin_id: str, body: FeltPinUpdate, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_editor(teacher)
    pin = db.get(FeltBoardPin, pin_id)
    if not pin:
        raise HTTPException(404, '找不到该毛毡板贴片')
    require_class(teacher, pin.class_id)
    if body.link_kind is not None and body.link_kind not in {'', 'observation', 'growth', 'research', 'care', 'daily'}:
        raise HTTPException(422, '不支持的关联页面类型')
    next_kind = body.link_kind if body.link_kind is not None else pin.link_kind
    next_id = body.link_id.strip() if body.link_id is not None else pin.link_id
    if next_kind == 'observation' and not _valid_observation_link(db, pin.class_id, next_id):
        raise HTTPException(422, '所选观察记录不可用或幼儿授权已撤回')
    for field in ('wall', 'title', 'body', 'color', 'x', 'y', 'scale', 'tilt', 'link_kind', 'link_id'):
        val = getattr(body, field)
        if val is not None:
            if field == 'wall' and val not in {'right', 'left'}:
                continue
            setattr(pin, field, val.strip() if isinstance(val, str) else val)
    pin.updated_at = now()
    audit(db, teacher, 'felt_pin_updated', pin.id, class_id=pin.class_id)
    db.commit()
    db.refresh(pin)
    return felt_pin_view(pin)


@router.delete('/felt-board/pins/{pin_id}')
def delete_felt_pin(pin_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_editor(teacher)
    pin = db.get(FeltBoardPin, pin_id)
    if not pin:
        raise HTTPException(404, '找不到该毛毡板贴片')
    require_class(teacher, pin.class_id)
    media_id = pin.media_id
    class_id = pin.class_id
    db.delete(pin)
    db.flush()
    orphan_key = _detach_orphan_felt_media(db, media_id)
    audit(db, teacher, 'felt_pin_deleted', pin_id, class_id=class_id)
    db.commit()
    if orphan_key:
        try:
            Storage().delete(orphan_key)
        except Exception:
            logging.getLogger(__name__).warning('Failed to delete orphan felt media %s', orphan_key, exc_info=True)
    return {'ok': True}


@router.post('/felt-board/media')
async def upload_felt_media(class_id: str, file: UploadFile = File(...), teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, class_id)
    require_editor(teacher)
    raw = await file.read(12 * 1024 * 1024 + 1)
    if len(raw) > 12 * 1024 * 1024:
        raise HTTPException(413, '毛毡墙照片须小于 12MB')
    try:
        encoded = await asyncio.to_thread(_process_felt_image, raw)
    except ValueError as err:
        raise HTTPException(422, str(err)) from None
    media_id = uid()
    key = f'felt-board/{class_id}/{media_id}.jpg'
    storage = Storage()
    storage.put(key, encoded, 'image/jpeg')
    row = FeltBoardMedia(
        id=media_id,
        class_id=class_id,
        teacher_id=teacher.id,
        filename=(file.filename or 'photo.jpg')[:200],
        storage_key=key,
        mime='image/jpeg',
        sha256=hashlib.sha256(encoded).hexdigest(),
    )
    try:
        db.add(row)
        audit(db, teacher, 'felt_media_uploaded', media_id, class_id=class_id)
        db.commit()
    except Exception:
        db.rollback()
        try:
            storage.delete(key)
        except Exception:
            logging.getLogger(__name__).warning('Failed to rollback felt media %s', key, exc_info=True)
        raise
    return {'id': media_id, 'url': f'/api/office/felt-board/media/{media_id}'}


@router.get('/felt-board/media/{media_id}')
def get_felt_media(media_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    row = db.get(FeltBoardMedia, media_id)
    if not row:
        raise HTTPException(404, '找不到毛毡墙图片')
    require_class(teacher, row.class_id)
    pins = db.query(FeltBoardPin).filter_by(class_id=row.class_id, media_id=media_id).all()
    if pins:
        visible = any(
            pin.link_kind != 'observation' or _valid_observation_link(db, row.class_id, pin.link_id)
            for pin in pins
        )
        if not visible:
            raise HTTPException(404, '该照片关联的记录已撤回授权或不可见')
    else:
        # Unreferenced staged uploads expire quickly if never attached to a pin
        created = row.created_at
        if created.tzinfo is None:
            created = created.replace(tzinfo=timezone.utc)
        if (datetime.now(timezone.utc) - created) > timedelta(minutes=15):
            raise HTTPException(404, '找不到毛毡墙图片')
    try:
        data = Storage().read(row.storage_key)
    except OSError:
        raise HTTPException(404, '图片文件暂不可读') from None
    return Response(content=data, media_type=row.mime, headers={'Cache-Control': 'private, no-store'})


@router.get('/prompts')
def prompts(class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, class_id)
    base = prompt_catalog()
    agents = office_studio.effective_class_agents(db, class_id, include_disabled=True)
    agent_map = {a['id']: a for a in agents}
    merged_roles = []
    for item in base['roles']:
        ov = agent_map.get(item['id'])
        if ov:
            merged_roles.append({
                **item,
                'name': ov['name'],
                'title': ov['title'],
                'prompt_text': ov['prompt_text'] if ov['has_custom_prompt'] else item['prompt_text'],
                'has_custom_prompt': ov['has_custom_prompt'],
                'handoff_to': ov['handoff_to'],
                'enabled': ov['enabled'],
                'is_builtin': True,
            })
        else:
            merged_roles.append({**item, 'has_custom_prompt': False, 'enabled': True, 'is_builtin': True})
    for a in agents:
        if a['is_builtin']:
            continue
        merged_roles.append({
            'id': a['id'],
            'name': a['name'],
            'title': a['title'],
            'engine': 'custom',
            'inputs': '教师交办任务、前序伙伴交接摘要及本班知识库',
            'prompt_text': a['prompt_text'],
            'has_custom_prompt': True,
            'handoff_to': a['handoff_to'],
            'enabled': a['enabled'],
            'is_builtin': False,
            'model': a['model_id'],
            'execution_kind': '自定义 AI 伙伴',
        })
    return {
        **base,
        'roles': merged_roles,
        'editable': teacher.role in {'teacher', 'admin', 'reviewer'},
    }


@router.get('/models')
def models(class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, class_id)
    return {
        **task_models.catalog(db=db, class_id=class_id),
        'preferences': task_models.preferences(db, teacher.id, class_id),
        'editable': teacher.role in {'teacher', 'admin', 'reviewer'},
    }


class ModelPreferences(BaseModel):
    selection: task_models.Selection


@router.put('/model-preferences')
def save_model_preferences(class_id: str, body: ModelPreferences, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    from .agent_models import TeacherModelPreference
    require_class(teacher, class_id)
    require_editor(teacher)
    selected = task_models.validate(task_models.ALL_ROLES, body.selection, visual=True, db=db, class_id=class_id)
    row = db.get(TeacherModelPreference, (teacher.id, class_id))
    if row is None:
        row = TeacherModelPreference(teacher_id=teacher.id, class_id=class_id)
        db.add(row)
    row.selection = selected
    audit(db, teacher, 'save_model_preferences', class_id)
    db.commit()
    return {'selection': selected}


@router.get('/knowledge')
def knowledge(class_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_class(teacher, class_id)
    hidden = {
        r.entry_id for r in db.query(HiddenKnowledgeEntry).filter_by(class_id=class_id).all()
    }
    entries = db.query(Knowledge).filter(Knowledge.verified.is_(True)).order_by(Knowledge.sector, Knowledge.id).all()
    groups = {sector['id']: sector['name'] for sector in research.SECTORS}
    compass = [
        {'id': entry.id, 'title': entry.title, 'body': entry.quote, 'source': entry.source,
         'locator': entry.locator, 'version': entry.version, 'stages': ['recognize'],
         'group': groups.get(entry.sector, entry.clue), 'custom': False, 'editable': False}
        for entry in entries if entry.id not in hidden
    ]
    guidance = [
        {'id': entry['id'], 'title': entry['title'], 'body': entry['quote'], 'source': entry['source'],
         'locator': entry['locator'], 'url': entry['url'], 'version': teacher_guidance.VERSION,
         'stages': ['respond', 'research'], 'custom': False, 'editable': False}
        for entry in teacher_guidance.ENTRIES if entry['id'] not in hidden
    ]
    raw_methods, raw_books = learning_methods.library()
    methods = [{**m, 'custom': False, 'editable': False} for m in raw_methods if m['id'] not in hidden]
    books = [{**b, 'custom': False, 'editable': False} for b in raw_books if b['id'] not in hidden]
    buckets = {'compass': compass, 'guidance': guidance, 'methods': methods, 'books': books}
    custom_rows = (
        db.query(CustomKnowledgeEntry)
        .filter_by(class_id=class_id)
        .order_by(CustomKnowledgeEntry.created_at.desc())
        .all()
    )
    for crow in custom_rows:
        view = office_studio.custom_knowledge_view(crow)
        target_list = buckets.get(crow.category, guidance)
        target_list.insert(0, view)
    return {
        **buckets,
        'hidden_count': len(hidden),
        'editable': teacher.role in {'teacher', 'admin', 'reviewer'},
    }


class TaskInput(BaseModel):
    class_id: str
    capability: str
    instruction: str=Field(min_length=1,max_length=20000)
    request_key: str=Field(min_length=8,max_length=100)
    day: date=Field(default_factory=date.today)
    model_selection: task_models.Selection | None=None
    source_task_id: str | None=None
    start_day: date | None=None


@router.post('/tasks')
def create_task(body:TaskInput, teacher=Depends(current_teacher), db:Session=Depends(get_db)):
    require_class(teacher,body.class_id); require_editor(teacher)
    if body.capability not in {'daily','research'}:
        raise HTTPException(422,'请从对应功能入口添加素材与确认对象')
    start_day = None
    if body.capability=='research':
        start_day = body.start_day or body.day-timedelta(days=6)
        if not 0 <= (body.day-start_day).days < 366:
            raise HTTPException(422,'请选择有效的教研日期范围，最多一年')
        start_day=start_day.isoformat()
    existing=db.query(OfficeTask).filter_by(teacher_id=teacher.id,request_key=body.request_key).first()
    if existing:
        if existing.status=='deleted':
            raise HTTPException(410,'任务已删除，请重新交办')
        if existing.class_id!=body.class_id or existing.instruction!=body.instruction or existing.capability!=body.capability or existing.result.get('day')!=body.day.isoformat() or existing.result.get('model_selection',{})!=(body.model_selection or {}) or existing.result.get('source_task_id')!=body.source_task_id or (body.start_day and existing.result.get('start_day')!=start_day):
            raise HTTPException(409,'这次交办内容已变化，请重新提交')
        return task_data(existing)
    if body.source_task_id:
        source=own_task(db,teacher,body.source_task_id)
        if source.class_id!=body.class_id or source.capability!=body.capability:
            raise HTTPException(422,'关联任务类别或班级不一致')
    selected=task_models.task_selection(body.capability,body.model_selection)
    snapshot=task_models.resolve(db,teacher,body.class_id,body.capability,selected)
    row=OfficeTask(class_id=body.class_id,teacher_id=teacher.id,request_key=body.request_key,
        capability=body.capability,instruction=body.instruction,result={'day':body.day.isoformat(),
        'model_selection':selected,'model_snapshot':snapshot,'source_task_id':body.source_task_id,
        **({'start_day':start_day} if start_day else {})})
    db.add(row)
    try:
        db.flush(); audit(db,teacher,'office_task_created',row.id,capability=body.capability);db.commit()
    except IntegrityError:
        db.rollback();return create_task(body,teacher,db)
    return task_data(row)


class TaskVersion(BaseModel):
    version:int=Field(ge=1)


class Suggestion(BaseModel):
    title:str=Field(min_length=1,max_length=200)
    action:str=Field(min_length=1,max_length=4000)
    evidence_ids:list[str]=Field(min_length=1,max_length=100)
    question:str=Field(min_length=1,max_length=2000)


class ResearchDraft(TaskVersion):
    summary:str=Field(min_length=1,max_length=6000)
    suggestions:list[Suggestion]=Field(max_length=3)


class InstructionEdit(TaskVersion):
    instruction: str=Field(min_length=1,max_length=12000)


def own_task(db,teacher,identifier):
    row=db.get(OfficeTask,identifier)
    if not row or row.teacher_id!=teacher.id or row.status=='deleted':
        raise HTTPException(404,'找不到此任务')
    require_class(teacher,row.class_id)
    return row


@router.get('/research')
def research_history(class_id:str,offset:int=0,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_class(teacher,class_id)
    rows=(db.query(OfficeTask).filter_by(class_id=class_id,teacher_id=teacher.id,capability='research')
          .filter(OfficeTask.status!='deleted').order_by(OfficeTask.created_at.desc(),OfficeTask.id.desc())
          .offset(max(0,offset)).limit(21).all())
    return {'tasks':[task_data(row) for row in rows[:20]],'has_more':len(rows)>20}


@router.patch('/tasks/{identifier}/draft')
def edit_task(identifier:str,body:ResearchDraft,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_editor(teacher);row=own_task(db,teacher,identifier)
    if row.capability!='research':raise HTTPException(422,'生活实录请从今日班况修改')
    if any(not set(s.evidence_ids).issubset(row.result.get('sources',[])) for s in body.suggestions):
        raise HTTPException(422,'修改后的建议仍需关联原有观察依据')
    result={**row.result,'original_generated':row.result.get('original_generated',{'summary':row.result.get('summary'),'suggestions':row.result.get('suggestions')}),
        'summary':body.summary,'suggestions':[s.model_dump() for s in body.suggestions],'edited_by':teacher.id,'edited_at':now().isoformat()}
    changed=db.execute(update(OfficeTask).where(OfficeTask.id==identifier,OfficeTask.version==body.version,OfficeTask.status.in_(['review','confirmed'])).values(
        result=result,version=body.version+1,updated_at=now()))
    if not changed.rowcount:raise HTTPException(409,'草稿已变化，请刷新后修改')
    audit(db,teacher,'office_research_edited',identifier);db.commit();db.refresh(row);return task_data(row)


def drop_unused_extraction(db, row, extraction_id):
    if not extraction_id:
        return
    applied = db.query(AuditEvent).filter_by(object_id=extraction_id, action='daily_extraction_applied').first()
    if not applied:
        db.query(DailyExtraction).filter_by(id=extraction_id, teacher_id=row.teacher_id, class_id=row.class_id).delete()


@router.patch('/tasks/{identifier}/instruction')
def edit_instruction(identifier:str,body:InstructionEdit,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_editor(teacher)
    row=own_task(db,teacher,identifier)
    if row.capability!='daily' or not body.instruction.strip():
        raise HTTPException(422,'请填写实际情况说明')
    extraction_id=row.result.get('extraction_id')
    result={key:row.result[key] for key in ('day','model_selection','model_snapshot','source_task_id') if key in row.result}
    changed=db.execute(update(OfficeTask).where(OfficeTask.id==identifier,OfficeTask.version==body.version,
        OfficeTask.status.in_(['review','failed','waiting'])).values(instruction=body.instruction,
        result=result,status='queued',error='',lease_token=None,lease_until=None,
        version=body.version+1,updated_at=now()))
    if not changed.rowcount:
        raise HTTPException(409,'任务状态已变化，请刷新后修改')
    drop_unused_extraction(db,row,extraction_id)
    audit(db,teacher,'office_daily_instruction_edited',identifier)
    db.commit();db.refresh(row);return task_data(row)


@router.delete('/tasks/{identifier}')
def delete_task(identifier:str,version:int,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_editor(teacher)
    row=own_task(db,teacher,identifier)
    remove_task(db,teacher,row,version)
    db.commit()
    return {'ok':True}


def remove_task(db,teacher,row,version):
    identifier=row.id
    unused=row.result.get('extraction_id') if row.status!='confirmed' else None
    changed=db.execute(update(OfficeTask).where(OfficeTask.id==identifier,OfficeTask.version==version,
        OfficeTask.status==row.status,OfficeTask.status!='running').values(status='deleted',
        result={},instruction='',error='',lease_token=None,lease_until=None,version=version+1,updated_at=now()))
    if not changed.rowcount:
        raise HTTPException(409,'任务正在处理或已有变更，请刷新后继续')
    drop_unused_extraction(db,row,unused)
    audit(db,teacher,'office_task_deleted',identifier,capability=row.capability)


@router.post('/tasks/{identifier}/retry')
def retry_task(identifier:str,body:TaskVersion,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_editor(teacher);row=own_task(db,teacher,identifier)
    changed=db.execute(update(OfficeTask).where(OfficeTask.id==identifier,OfficeTask.version==body.version,
        OfficeTask.status.in_(['failed','waiting'])).values(status='queued',error='',lease_token=None,lease_until=None,
        version=body.version+1,updated_at=now()))
    if not changed.rowcount:raise HTTPException(409,'任务状态已变化，请刷新')
    db.commit();db.refresh(row);return task_data(row)


@router.post('/tasks/{identifier}/approve')
def approve_task(identifier:str,body:TaskVersion,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_editor(teacher);row=own_task(db,teacher,identifier)
    if row.capability=='research':
        source_meta=row.result.get('source_meta')
        if source_meta is not None:
            referenced={ident for item in row.result.get('suggestions',[]) for ident in item['evidence_ids']}
            referenced.update(source_meta)
            _, current=class_evidence(db,row.class_id,row.result['start_day'],row.result['day'])
            if referenced-{item['id'] for item in current}:
                raise HTTPException(409,'教研依据已有变更或授权已撤回，请使用原时段重新生成')
        else:
            for source in row.result.get('sources',[]):
                observation=db.get(Observation,source)
                child=db.get(Child,observation.child_id) if observation else None
                if not observation or observation.deleted_at or observation.stage!='confirmed' or not child or not child.consent or child.withdrawn_at:
                    raise HTTPException(409,'教研依据已有变更或授权已撤回，请重新整理')
    changed=db.execute(update(OfficeTask).where(OfficeTask.id==identifier,OfficeTask.version==body.version,
        OfficeTask.status=='review').values(status='confirmed',version=body.version+1,updated_at=now()))
    if not changed.rowcount:raise HTTPException(409,'任务已有修改，请刷新后审核')
    if row.capability=='daily':
        from .daily_routes import apply_extraction
        apply_extraction(row.result['extraction_id'],{'versions':row.result['versions']},teacher,db)
    audit(db,teacher,'office_task_approved',identifier);db.commit();db.refresh(row)
    return task_data(row)


class Feedback(BaseModel):
    class_id:str
    text:str=Field(min_length=2,max_length=3000)


@router.post('/feature-requests')
def feedback(body:Feedback,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_editor(teacher);require_class(teacher,body.class_id)
    row=FeatureRequest(class_id=body.class_id,teacher_id=teacher.id,text=body.text)
    db.add(row);db.commit();return {'id':row.id,'status':row.status}


@router.get('/feature-requests')
def feedback_list(class_id:str,teacher=Depends(current_teacher),db:Session=Depends(get_db)):
    require_class(teacher,class_id)
    return [dict(id=r.id,text=r.text,status=r.status) for r in db.query(FeatureRequest).filter_by(class_id=class_id).order_by(FeatureRequest.created_at.desc()).limit(50)]


def claim():
    with SessionLocal() as db:
        eligible=or_(OfficeTask.status=='queued',(OfficeTask.status=='running') & (OfficeTask.lease_until<now()))
        for (identifier,) in db.query(OfficeTask.id).filter(eligible).order_by(OfficeTask.created_at).limit(10).all():
            token=uid()
            changed=db.execute(update(OfficeTask).where(OfficeTask.id==identifier,eligible).values(
                status='running',lease_token=token,lease_until=now()+timedelta(seconds=settings().codex_timeout*3+90),updated_at=now()))
            db.commit()
            if changed.rowcount:return identifier,token
    return None


def run_task(identifier,token):
    with SessionLocal() as db:
        row=db.get(OfficeTask,identifier)
        try:
            teacher=db.get(Teacher,row.teacher_id)
            if not teacher or not teacher.active or row.class_id not in teacher.class_ids:
                raise ValueError('教师权限已变化，请管理员处理')
            day=row.result['day']
            selection=row.result.get('model_selection',{})
            model_snapshot=row.result.get('model_snapshot',selection)
            if row.capability=='daily':
                from .daily_routes import extract_draft, ExtractInput
                # Reuse source/measurement validation rather than create a parallel daily system.
                output=extract_draft(ExtractInput(class_id=row.class_id,day=day,text=row.instruction,class_log=True),teacher,db,
                                     selected_model=model_snapshot.get('daily'),business_id=row.id,
                                     effort=task_models.effort_for('daily',model_snapshot,'low'),
                                     strict_effort=bool(model_snapshot.get('_efforts',{}).get('daily')))
                result={'day':day,'daily':output,'extraction_id':output['extraction_id'],
                    'provider':db.get(DailyExtraction,output['extraction_id']).provenance.get('provider',{}),
                    'versions':{r['child_id']:r['version'] for r in daily.records_for_day(db,row.class_id,day)}}
            else:
                start_day=row.result.get('start_day') or (date.fromisoformat(day)-timedelta(days=6)).isoformat()
                metrics, records=class_evidence(db,row.class_id,start_day,day)
                selected=[]
                for source_kind in ('observation','care','daily'):
                    selected.extend(item for item in [record for record in records if record['kind']==source_kind][:26])
                source_meta={item['id']:{k:item[k] for k in ('record_id','kind','title','day')} for item in selected}
                result={'day':day,'start_day':start_day,'metrics':metrics,'suggestions':[],
                        'sources':list(source_meta),'source_meta':source_meta,
                        'source_titles':{ident:item['title'] for ident,item in source_meta.items()}}
                if not selected:
                    result['summary']='所选日期暂无可用于教研的班级记录。可换一个时段，或补充并确认日常观察。'
                else:
                    topic='\n'.join([row.instruction,*(item['text'] for item in selected)])
                    hidden_kb=office_studio.hidden_knowledge_ids(db,row.class_id)
                    guidance=[g for g in teacher_guidance.context(topic,class_research=True) if g.get('id') not in hidden_kb]
                    methods={'research':[m for m in learning_methods.context('research',topic) if m.get('id') not in hidden_kb]}
                    from . import skills_center
                    research_kb_hits=skills_center.hybrid_retrieve_knowledge(
                        db,
                        row.class_id,
                        topic,
                        mounted_groups=skills_center.mounted_kb_groups_for_role(db, row.class_id, 'research'),
                        limit=5,
                    )
                    class_kb=(
                        [{'id':h['id'],'title':h['title'],'body':h['excerpt'],'source':h['source'],'custom':h['custom']} for h in research_kb_hits]
                        or office_studio.class_custom_knowledge(db,row.class_id,topic,stage='research',limit=4)
                    )
                    inputs={'instruction':row.instruction,'start_day':start_day,'end_day':day,
                            'metrics':metrics,'records':selected,'teacher_guidance':guidance,'method_notes':methods}
                    if class_kb:
                        inputs['class_knowledge']=class_kb
                    content=json.dumps(inputs,ensure_ascii=False)
                    if not original_media_allowed(row.class_id):
                        content=redact(content,db)
                    db.commit()
                    res_title = (row.instruction or topic or '班本教研').strip().replace('\n', ' ')[:24]
                    with scope(
                        row.class_id,
                        row.id,
                        'research',
                        '根据班级记录整理教学支持建议',
                        kb_hits=research_kb_hits,
                        thread_key=f'research:{row.class_id}:{row.id}',
                        thread_category='research',
                        thread_title=f'【班本教研 · {res_title}】',
                    ):
                        output=ai.chat(settings().text_model,[
                            {'role':'system','content':office_studio.effective_role_prompt(db,row.class_id,'research')+'\n'+teacher_guidance.PROMPT+'\n'+learning_methods.PROMPT},
                            {'role':'user','content':content}],
                            codex_model=model_snapshot.get('research'),effort=task_models.effort_for('research',model_snapshot,'high'),
                            strict_effort=bool(model_snapshot.get('_efforts',{}).get('research')))
                    try:
                        draft=ResearchDraft.model_validate({**output,'version':row.version})
                    except ValueError:
                        raise ValueError('教研结果结构不完整，可重试') from None
                    if any(not set(item.evidence_ids).issubset(source_meta) for item in draft.suggestions):
                        raise ValueError('教研建议缺少有效记录依据，请重试')
                    result.update(summary=draft.summary,suggestions=[item.model_dump() for item in draft.suggestions],
                                  guidance_references=guidance,method_references=methods,provider=output.get('_provider',{}))
            result['source_task_id']=row.result.get('source_task_id')
            result['model_selection']=selection
            result['model_snapshot']=model_snapshot
            db.execute(update(OfficeTask).where(OfficeTask.id==identifier,OfficeTask.lease_token==token,OfficeTask.status=='running').values(
                result=result,status='review',error='',version=OfficeTask.version+1,updated_at=now(),lease_until=None))
            db.commit()
        except Exception as error:
            db.rollback()
            message=str(error) if isinstance(error,ValueError) else getattr(error,'detail','本次整理未完成，原始交办已保留，可重试')
            db.execute(update(OfficeTask).where(OfficeTask.id==identifier,OfficeTask.lease_token==token).values(
                status='waiting' if '尚未连接' in message else 'failed',error=message,updated_at=now(),lease_until=None))
            db.commit()


def class_evidence(db,class_id,start_day,end_day):
    children=db.query(Child).filter_by(class_id=class_id,consent=True,withdrawn_at=None).all()
    counts={'observation':0,'care':0,'daily':0}
    covered=0
    items=[]
    for child in children:
        entries=growth.collect_evidence(db,class_id,child.id,start_day,end_day,photos=False)
        covered+=bool(entries)
        for record in entries:
            counts[record['kind']]+=1
            items.append({key:record[key] for key in ('id','record_id','kind','day','title','activity','text')})
    items.sort(key=lambda item:(item['day'],item['id']),reverse=True)
    return {'confirmed_records':counts['observation'],'covered_children':covered,'sources_by_kind':counts},items


def worker_loop(stop):
    with ThreadPoolExecutor(max_workers=4,thread_name_prefix='office') as pool:
        active=[]
        while not stop.wait(.5):
            active=[f for f in active if not f.done()]
            if len(active)<4:
                work=claim()
                if work:active.append(pool.submit(run_task,*work))
