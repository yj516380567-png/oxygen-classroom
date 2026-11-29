"""Open-ended, teacher-paced Multi-Agent Virtual Teaching & Decision Engine.

Supports:
- P0-1/P0-2: Embedded Dual-Buddy quick critique (dual)
- P0-3: 3D Central Square Table Multi-Agent Roundtable (roundtable)
- P1-1: Private Parent Communication Practice Coach (parent_coach, forced visibility='private')
- P1-2: Evidence-linked Individual Child Growth Meeting (child_review)
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import re
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from . import agent_runtime, ai, care, child_memory, growth, office, office_studio, research
from .agent_models import (
    AgentCall,
    DiscussionSession,
    DiscussionTurn,
    FeltBoardPin,
)
from .config import original_media_allowed, settings
from .db import get_db
from .models import (
    Child,
    DailyRecord,
    Knowledge,
    Observation,
    SupportAction,
    now,
    uid,
)
from .security import audit, current_teacher, redact, require_class, require_editor

router = APIRouter(prefix='/api/office/discussions')

VALID_MODES = {'dual', 'roundtable', 'parent_coach', 'child_review', 'sandbox_sim'}
VALID_ANCHORS = {'observation', 'care', 'child', 'theme', 'daily', 'reflection', 'free'}

# Global Anti-Fluff & Objective Reasoning Charter (NO default round cap or word cap!)
ANTI_FLUFF_CHARTER = (
    '【全局讨论宪章 · 零废话、逻辑客观、保留真实分歧】\n'
    '1. 禁止任何客套话、空话、迎合语（如“您提得非常好”“我非常赞同前面伙伴的观点”“综上所述值得继续探索”等）。\n'
    '2. 每一次发言必须严格按清晰逻辑展开：【依据】（引用本班真实记录编号、观察事实或知识库要点）→【判断与分歧】（客观区分“已观察事实”与“待验证假设”，若与其他伙伴或教师预设存在不同专业判断，必须直说分歧点及理由，绝不盲目附和）→【可行动作或待验证点】（具体到明天在班级里怎么做、怎么观察验证）。\n'
    '3. 不限制推理深度与轮次，但禁止车轱辘话重复前轮已经说过的观点；若没有新依据或新视角，直接指出仍缺哪项现场观察事实即可。\n'
    '4. 严格遵守学前教育伦理红线：不做儿童打分、不横向排名、不做心理/医学诊断、不贴负面标签；所有结论最终交由教师判断定夺。'
)

DEFAULT_STANCE_LABELS: dict[str, str] = {
    'notice': '儿童事实观察视角',
    'recognize': '发展线索识别视角',
    'respond': '回应支持与家园视角',
    'research': '班级教研与环境课程视角',
    'daily': '一日生活与家园日志视角',
    'assemble': '叙事整合与证据核验视角',
    'media': '多模态现场细节视角',
    'coordinator': '全局统筹与决策收束视角',
}

PARENT_SCENARIOS: dict[str, dict] = {
    'anxious_conflict': {
        'id': 'anxious_conflict',
        'title': '焦虑型 · 担心孩子被推/吃亏',
        'parent_label': '虚拟家长（担心孩子被欺负）',
        'summary': '孩子回家说搭积木时被同伴抢了玩具，家长语气急切，担心孩子在班里受委屈。',
        'opening': (
            '老师你好，刚接完孩子回家，他说今天在建构区被小朋友推了一下、积木也被抢走了。'
            '他平时性格本来就偏内向，我真挺担心的——当时老师在旁边看到没？以后会不会总吃亏啊？'
        ),
        'persona_prompt': (
            '你正在扮演一位情绪略微焦虑但爱孩子的幼儿园家长。你并非无理取闹，而是因为只听到孩子单方面的片断转述、又看不到教室全貌，'
            '担心孩子受委屈或被贴“胆小”标签。如果老师只讲大道理或敷衍说“没事孩子间正常摩擦”，你会继续追问细节；'
            '如果老师先接住你的担心、给出客观具体的现场经过与接下来的跟进动作，你的语气会逐步缓和并询问在家如何配合。'
        ),
        'initial_need': '家长最核心的诉求不是追究另一个孩子，而是确认“老师看见了我的孩子、孩子在班里是安全的，且后续有人跟进”。',
        'initial_lines': [
            '妈妈先别着急，听孩子这么说您肯定特别心疼，谢谢您第一时间告诉我。',
            '我先跟您如实同步今天建构区我看到的片段，也听听孩子回家还具体说了哪些感受。',
        ],
    },
    'school_readiness': {
        'id': 'school_readiness',
        'title': '幼小衔接 · 追问识字算数',
        'parent_label': '虚拟家长（关注幼小衔接进度）',
        'summary': '家长对比周边培训班，担心幼儿园“只玩游戏不学知识”，追问为什么不早点教写字算数。',
        'opening': (
            '老师，我看小区里同龄孩子都在报幼小衔接班学拼音和20以内加减法了，'
            '咱们班每天好像都是在区域里搭积木、做游戏，我心里真有点发慌，这样到上小学能跟得上吗？'
        ),
        'persona_prompt': (
            '你正在扮演一位面对“幼小衔接”升学焦虑的家长。你对“游戏中的学习”缺乏直观画面感，容易把“没写作业”等同于“没学到东西”。'
            '如果老师只背政策口号说“不能小学化”，你不会信服；如果老师用你家孩子在建构、点名、记录表里的具体行为例子，'
            '说明孩子已经在发展专注力、数量对应、符号表征与任务意识，你会认真追问家里能怎么顺着做。'
        ),
        'initial_need': '家长并不是反对游戏，而是焦虑“看不见孩子在游戏里到底学会了什么”，需要具体可见的成长证据来安心。',
        'initial_lines': [
            '特别理解您的担心，临近衔接阶段看到周围都在报班，做父母的确实容易着急。',
            '其实咱们班的建构和生活环节里藏着很多前书写、数概念和专注力准备，我拿您家宝贝最近的一个具体例子给您看。',
        ],
    },
    'routine_details': {
        'id': 'routine_details',
        'title': '细节敏感 · 午睡进餐追问',
        'parent_label': '虚拟家长（高度关注进餐午睡）',
        'summary': '家长发现孩子连续两天回家说没吃饱/午睡没睡着，非常在意生活照护细节。',
        'opening': (
            '老师打扰一下，今天孩子回家刚进门就喊饿，还说中午青菜没吃、午睡也一直睁着眼睛。'
            '他肠胃本来就娇气，我特别担心在园里是不是没顾上他吃饭和盖被子呀？'
        ),
        'persona_prompt': (
            '你正在扮演一位对孩子吃喝拉撒睡极度细心、容易因生活细节焦虑的家长。你希望知道老师是否真了解你家孩子的饮食/入睡习惯，'
            '而不是模板式回复“今天吃得挺好睡得挺香”。只要老师能说出真实的细节观察并一起约定一个温和的过渡办法，你就会非常配合。'
        ),
        'initial_need': '家长需要确认生活照护不是流水线处理，老师真的记住了孩子的个体习惯和身体节奏。',
        'initial_lines': [
            '谢谢妈妈把回家后的反应告诉我，孩子一进门喊饿您肯定最惦记他的肠胃和休息。',
            '我核对一下今天中午进餐和午睡时他的具体状态，咱们也一起对一下他在家习惯的小信号。',
        ],
    },
}

TURN_JSON_SCHEMA = {
    'type': 'object',
    'properties': {
        'evidence_refs': {'type': 'array', 'items': {'type': 'string'}},
        'position': {'type': 'string'},
        'differs_from': {'type': 'string'},
        'next_checks': {'type': 'array', 'items': {'type': 'string'}},
        'content': {'type': 'string'},
    },
    'required': ['evidence_refs', 'position', 'differs_from', 'next_checks', 'content'],
    'additionalProperties': False,
}

PARENT_OPENING_SCHEMA = {
    'type': 'object',
    'properties': {
        'parent_label': {'type': 'string'},
        'parent_opening': {'type': 'string'},
        'parent_emotion': {'type': 'string'},
        'parent_need': {'type': 'string'},
        'response_review': {'type': 'string'},
        'suggested_lines': {'type': 'array', 'items': {'type': 'string'}},
        'watch_out': {'type': 'string'},
    },
    'required': [
        'parent_label',
        'parent_opening',
        'parent_emotion',
        'parent_need',
        'response_review',
        'suggested_lines',
        'watch_out',
    ],
    'additionalProperties': False,
}

PARENT_COACH_SCHEMA = {
    'type': 'object',
    'properties': {
        'parent_reply': {'type': 'string'},
        'parent_emotion': {'type': 'string'},
        'parent_need': {'type': 'string'},
        'response_review': {'type': 'string'},
        'suggested_lines': {'type': 'array', 'items': {'type': 'string'}},
        'watch_out': {'type': 'string'},
    },
    'required': [
        'parent_reply',
        'parent_emotion',
        'parent_need',
        'response_review',
        'suggested_lines',
        'watch_out',
    ],
    'additionalProperties': False,
}

CONCLUDE_SCHEMA = {
    'type': 'object',
    'properties': {
        'summary': {'type': 'string'},
        'consensus': {'type': 'array', 'items': {'type': 'string'}},
        'preserved_divergences': {'type': 'array', 'items': {'type': 'string'}},
        'action_items': {'type': 'array', 'items': {'type': 'string'}},
        'talk_card': {
            'type': 'object',
            'properties': {
                'opening': {'type': 'string'},
                'fact_bridge': {'type': 'string'},
                'home_action': {'type': 'string'},
                'boundary_note': {'type': 'string'},
            },
            'required': ['opening', 'fact_bridge', 'home_action', 'boundary_note'],
            'additionalProperties': False,
        },
    },
    'required': ['summary', 'consensus', 'preserved_divergences', 'action_items', 'talk_card'],
    'additionalProperties': False,
}


def _strip_str(value):
    return value.strip() if isinstance(value, str) else value


class DiscussionCreate(BaseModel):
    class_id: str
    mode: Literal['dual', 'roundtable', 'parent_coach', 'child_review', 'sandbox_sim'] = 'roundtable'
    visibility: Literal['class', 'private'] = 'class'
    anchor_kind: Literal['observation', 'care', 'child', 'theme', 'daily', 'reflection', 'free'] = 'free'
    anchor_id: str = Field(default='', max_length=80)
    topic: str = Field(default='', max_length=300)
    persona_preset: str = Field(default='', max_length=48)
    participant_ids: list[str] = Field(default_factory=list, max_length=6)
    extra_context: str = Field(default='', max_length=3000)
    auto_start: bool = True

    @field_validator('class_id', 'anchor_id', 'topic', 'persona_preset', 'extra_context', mode='before')
    @classmethod
    def strip_fields(cls, v):
        return _strip_str(v)


class DiscussionStepInput(BaseModel):
    teacher_message: str = Field(default='', max_length=4000)
    participant_ids: list[str] | None = Field(default=None, max_length=6)

    @field_validator('teacher_message', mode='before')
    @classmethod
    def strip_msg(cls, v):
        return _strip_str(v)


class DiscussionConcludeInput(BaseModel):
    teacher_decision: str = Field(default='', max_length=4000)
    adopted_points: list[str] = Field(default_factory=list, max_length=20)
    writeback_kind: Literal['none', 'felt_pin', 'talk_card', 'support_note'] = 'none'
    felt_wall: Literal['right', 'left'] = 'right'
    felt_title: str = Field(default='', max_length=120)

    @field_validator('teacher_decision', 'felt_title', mode='before')
    @classmethod
    def strip_fields(cls, v):
        return _strip_str(v)


# =============================================================================
# Agent Resolution (Built-in + Custom + 4 Kindergarten Role Presets)
# =============================================================================


def _resolve_participants(db: Session, class_id: str, mode: str, requested_ids: list[str]) -> list[dict]:
    class_agents = office_studio.effective_class_agents(db, class_id, include_disabled=False)
    by_id = {a['id']: a for a in class_agents}
    # Presets are directly usable in discussions even before adding to the 3D room
    for preset in office_studio.KINDERGARTEN_ROLE_PRESETS:
        by_id.setdefault(preset['id'], {
            **preset,
            'is_builtin': False,
            'is_preset': True,
            'enabled': True,
            'model_id': '',
        })

    clean_ids = list(dict.fromkeys(str(x).strip() for x in requested_ids if str(x).strip()))
    if not clean_ids:
        if mode == 'dual':
            clean_ids = ['notice', 'respond']
        elif mode == 'child_review':
            clean_ids = ['recognize', 'research', 'respond']
        elif mode == 'parent_coach':
            clean_ids = ['respond']
        else:
            clean_ids = ['notice', 'research', 'preset_child_voice', 'preset_safety_policy']

    resolved: list[dict] = []
    for aid in clean_ids:
        agent = by_id.get(aid)
        if not agent:
            raise HTTPException(422, f'找不到所选讨论伙伴：{aid}')
        resolved.append({
            **agent,
            'stance_label': agent.get('stance_label') or DEFAULT_STANCE_LABELS.get(aid) or agent.get('title') or '班本专业视角',
        })
    if mode != 'parent_coach' and len(resolved) < 1:
        raise HTTPException(422, '请至少选择 1 位讨论伙伴')
    return resolved[:6]


# =============================================================================
# Unified Real-DB Context Assembler (Strict Consent & Privacy Boundaries)
# =============================================================================


def _short_id(raw_id: str, prefix: str) -> str:
    clean = (raw_id or '').strip()
    return f'#{prefix}-{clean[:6].upper()}' if clean else f'#{prefix}'


def _child_label(child: Child, *, force_code: bool = False) -> str:
    if force_code or not child.consent:
        return f'幼儿 {child.code}'
    return f'{child.name}（{child.code}）'


def _assert_child_consented(child: Child | None) -> Child:
    if not child:
        raise HTTPException(404, '找不到该幼儿记录')
    if not child.consent or child.withdrawn_at is not None:
        raise HTTPException(422, '该幼儿尚未完成家长知情同意或已撤回授权，暂不可用于多伙伴讨论')
    return child


def assemble_context(
    db: Session,
    class_id: str,
    anchor_kind: str,
    anchor_id: str,
    topic: str,
    extra_context: str = '',
) -> dict:
    """Assemble grounded, consent-verified, class-scoped DB context for a discussion."""
    evidences: list[dict] = []
    summary_lines: list[str] = []
    sector_counts: dict[str, int] = {s['id']: 0 for s in research.SECTORS}
    clue_to_sector = {clue: s['id'] for s in research.SECTORS for clue in s['clues']}
    child_meta: dict | None = None
    low_evidence = False
    query_parts = [topic, extra_context]

    if anchor_kind == 'observation' and anchor_id:
        obs = db.query(Observation).filter_by(id=anchor_id, class_id=class_id, deleted_at=None).first()
        if not obs:
            raise HTTPException(404, '找不到对应的观察记录')
        child = _assert_child_consented(db.query(Child).filter_by(id=obs.child_id, class_id=class_id).first())
        child_meta = {'id': child.id, 'name': child.name, 'code': child.code}
        ref = _short_id(obs.id, 'OBS')
        analysis = obs.analysis or {}
        notice_txt = str(analysis.get('notice') or obs.notes or '')[:420]
        interps = [
            f"{i.get('clue', '')}：{i.get('evidence', '')}"
            for i in (analysis.get('interpretations') or [])
            if isinstance(i, dict)
        ][:4]
        evidences.append({
            'ref': ref,
            'kind': 'observation',
            'id': obs.id,
            'date': obs.observed_at.strftime('%Y-%m-%d') if hasattr(obs.observed_at, 'strftime') else '',
            'title': obs.title or '观察记录',
            'activity': obs.activity or '',
            'snippet': notice_txt or '（待补充现场描述）',
            'clues': interps,
        })
        summary_lines.append(
            f'当前观察记录 {ref}（{obs.activity} · {obs.title}，对象：{_child_label(child)}）：{notice_txt}'
        )
        if interps:
            summary_lines.append('已有发展线索：' + '；'.join(interps))
        query_parts.extend([obs.title or '', obs.activity or '', notice_txt])

        # Linked support actions
        actions = db.query(SupportAction).filter_by(observation_id=obs.id, class_id=class_id).all()
        for act in actions[:4]:
            aref = _short_id(act.id, 'SUP')
            evidences.append({
                'ref': aref,
                'kind': 'support_action',
                'id': act.id,
                'title': act.title,
                'snippet': f'{act.suggestion}（状态：{act.status}）'[:260],
            })
            summary_lines.append(f'跟进支持 {aref}：{act.title} — {act.suggestion}')

        # Recent child longitudinal memory (confirmed only)
        recent_obs = (
            db.query(Observation)
            .filter_by(class_id=class_id, child_id=child.id, stage='confirmed', deleted_at=None)
            .filter(Observation.id != obs.id)
            .order_by(Observation.observed_at.desc())
            .limit(4)
            .all()
        )
        for prev in recent_obs:
            pref = _short_id(prev.id, 'OBS')
            prev_notice = str((prev.analysis or {}).get('notice') or prev.notes or '')[:220]
            evidences.append({
                'ref': pref,
                'kind': 'observation',
                'id': prev.id,
                'date': prev.observed_at.strftime('%Y-%m-%d') if hasattr(prev.observed_at, 'strftime') else '',
                'title': prev.title,
                'activity': prev.activity,
                'snippet': prev_notice,
            })
            summary_lines.append(f'过往确认观察 {pref}（{prev.observed_at.strftime("%m-%d")} · {prev.title}）：{prev_notice}')

    elif anchor_kind == 'care' and anchor_id:
        rec = db.query(care.CareRecord).filter_by(id=anchor_id, class_id=class_id, deleted_at=None).first()
        if not rec:
            raise HTTPException(404, '找不到对应的回应式照护记录')
        detail = db.get(care.CareDetail, rec.id)
        if detail and detail.child_id:
            child = db.query(Child).filter_by(id=detail.child_id, class_id=class_id).first()
            if child:
                _assert_child_consented(child)
                child_meta = {'id': child.id, 'name': child.name, 'code': child.code}
        cref = _short_id(rec.id, 'CARE')
        method = care.METHODS.get(rec.scene, care.METHODS['其他'])
        evidences.append({
            'ref': cref,
            'kind': 'care',
            'id': rec.id,
            'date': rec.day,
            'title': f'{rec.scene}（{rec.age}）',
            'snippet': f'问题：{rec.question}；观察信号：{rec.signals}；当前回应：{rec.response}'[:360],
        })
        evidences.append({
            'ref': '#3R-GUIDE',
            'kind': 'knowledge',
            'id': 'care_3r',
            'title': f'3R回应式照护 · {method[0]}',
            'snippet': f'{method[1]} 建议：{method[2]}',
        })
        summary_lines.append(f'回应式照护记录 {cref}（{rec.day} · {rec.scene}）：{rec.question}')
        if rec.signals:
            summary_lines.append(f'已观察到的儿童信号：{rec.signals}')
        if rec.response:
            summary_lines.append(f'教师当前回应草稿：{rec.response}')
        summary_lines.append(f'3R 方法参考（{method[0]}）：{method[1]}')
        query_parts.extend([rec.scene, rec.question, rec.signals, rec.response])

    elif anchor_kind == 'child' and anchor_id:
        child = _assert_child_consented(db.query(Child).filter_by(id=anchor_id, class_id=class_id).first())
        child_meta = {'id': child.id, 'name': child.name, 'code': child.code}
        cutoff = now() - timedelta(days=90)
        obs_rows = (
            db.query(Observation)
            .filter(
                Observation.class_id == class_id,
                Observation.child_id == child.id,
                Observation.stage == 'confirmed',
                Observation.deleted_at.is_(None),
                Observation.observed_at >= cutoff,
            )
            .order_by(Observation.observed_at.desc())
            .limit(16)
            .all()
        )
        # If none within 90 days, widen gracefully to all confirmed observations for this child
        if not obs_rows:
            obs_rows = (
                db.query(Observation)
                .filter_by(class_id=class_id, child_id=child.id, stage='confirmed', deleted_at=None)
                .order_by(Observation.observed_at.desc())
                .limit(12)
                .all()
            )
        low_evidence = len(obs_rows) < 2
        for obs in obs_rows:
            ref = _short_id(obs.id, 'OBS')
            analysis = obs.analysis or {}
            notice_txt = str(analysis.get('notice') or obs.notes or '')[:260]
            clues: list[str] = []
            seen_sectors: set[str] = set()
            for item in (analysis.get('interpretations') or []):
                if isinstance(item, dict) and item.get('clue'):
                    clues.append(str(item['clue']))
                    sec = clue_to_sector.get(item['clue'])
                    if sec:
                        seen_sectors.add(sec)
            for sec in seen_sectors:
                sector_counts[sec] += 1
            evidences.append({
                'ref': ref,
                'kind': 'observation',
                'id': obs.id,
                'date': obs.observed_at.strftime('%Y-%m-%d') if hasattr(obs.observed_at, 'strftime') else '',
                'title': obs.title,
                'activity': obs.activity,
                'snippet': notice_txt,
                'clues': clues[:4],
            })
            summary_lines.append(
                f'{ref}（{obs.observed_at.strftime("%Y-%m-%d")} · {obs.activity} · {obs.title}）：{notice_txt}'
                + (f' [线索：{", ".join(clues[:3])}]' if clues else '')
            )
            query_parts.extend([obs.title, obs.activity, notice_txt])

        # Linked support actions
        sup_rows = (
            db.query(SupportAction)
            .filter_by(class_id=class_id, child_id=child.id)
            .order_by(SupportAction.due_at.desc())
            .limit(6)
            .all()
        )
        for sup in sup_rows:
            sref = _short_id(sup.id, 'SUP')
            evidences.append({
                'ref': sref,
                'kind': 'support_action',
                'id': sup.id,
                'title': sup.title,
                'snippet': f'{sup.suggestion}（状态：{sup.status}；反馈：{sup.response or "待跟进"}）'[:260],
            })
            summary_lines.append(f'支持跟进 {sref}：{sup.title}（{sup.status}）{sup.response[:120]}')

        # Linked responsive care records
        care_ids = [
            row[0]
            for row in db.query(care.CareDetail.record_id).filter_by(child_id=child.id).limit(6).all()
        ]
        if care_ids:
            care_rows = (
                db.query(care.CareRecord)
                .filter(
                    care.CareRecord.class_id == class_id,
                    care.CareRecord.deleted_at.is_(None),
                    care.CareRecord.id.in_(care_ids),
                )
                .order_by(care.CareRecord.created_at.desc())
                .limit(4)
                .all()
            )
            for cr in care_rows:
                cref = _short_id(cr.id, 'CARE')
                evidences.append({
                    'ref': cref,
                    'kind': 'care',
                    'id': cr.id,
                    'date': cr.day,
                    'title': f'照护 · {cr.scene}',
                    'snippet': f'{cr.signals or cr.question} → {cr.response}'[:240],
                })
                summary_lines.append(f'回应式照护 {cref}（{cr.day} · {cr.scene}）：{cr.signals or cr.question}')

        # Recent growth manual excerpts
        g_rows = (
            db.query(growth.GrowthSection)
            .filter_by(class_id=class_id, child_id=child.id)
            .order_by(growth.GrowthSection.updated_at.desc())
            .limit(3)
            .all()
        )
        for gr in g_rows:
            g_text = json.dumps(gr.content or {}, ensure_ascii=False)[:180]
            summary_lines.append(f'成长手册片段（{gr.period}/{gr.section}）：{g_text}')

        if low_evidence:
            summary_lines.append(
                '【证据不足提醒】当前该幼儿已确认观察记录少于 2 条，禁止过度推论或下阶段性定论，请优先明确下周补充观察焦点。'
            )

    else:
        # theme / daily / reflection / free — assemble class theme, felt pins, recent confirmed observations & daily summary
        current_month = datetime.now(ZoneInfo('Asia/Shanghai')).strftime('%Y-%m')
        period = db.get(growth.GrowthPeriod, (class_id, current_month))
        if period and period.theme:
            evidences.append({
                'ref': f'#THEME-{current_month}',
                'kind': 'theme',
                'id': current_month,
                'title': f'本月主题：{period.theme}',
                'snippet': f'{period.start} 至 {period.end}',
            })
            summary_lines.append(f'本班当月主题（{current_month}）：{period.theme}')
            query_parts.append(period.theme)

        pins = (
            db.query(FeltBoardPin)
            .filter_by(class_id=class_id)
            .order_by(FeltBoardPin.updated_at.desc())
            .limit(6)
            .all()
        )
        for pin in pins:
            if pin.title or pin.body:
                pref = _short_id(pin.id, 'PIN')
                evidences.append({
                    'ref': pref,
                    'kind': 'felt_pin',
                    'id': pin.id,
                    'title': pin.title or '毛毡墙贴纸',
                    'snippet': (pin.body or '')[:200],
                })
                summary_lines.append(f'毛毡墙 {pref}（{"左墙" if pin.wall == "left" else "右墙"}）：{pin.title} {pin.body[:120]}')

        recent_obs = (
            db.query(Observation)
            .join(Child, Child.id == Observation.child_id)
            .filter(
                Observation.class_id == class_id,
                Observation.stage == 'confirmed',
                Observation.deleted_at.is_(None),
                Child.class_id == class_id,
                Child.consent.is_(True),
                Child.withdrawn_at.is_(None),
            )
            .order_by(Observation.observed_at.desc())
            .limit(6)
            .all()
        )
        for obs in recent_obs:
            ref = _short_id(obs.id, 'OBS')
            notice_txt = str((obs.analysis or {}).get('notice') or obs.notes or '')[:180]
            evidences.append({
                'ref': ref,
                'kind': 'observation',
                'id': obs.id,
                'date': obs.observed_at.strftime('%Y-%m-%d') if hasattr(obs.observed_at, 'strftime') else '',
                'title': obs.title,
                'activity': obs.activity,
                'snippet': notice_txt,
            })
            summary_lines.append(f'班级近期观察 {ref}（{obs.activity} · {obs.title}）：{notice_txt}')

        if anchor_kind == 'daily':
            latest_daily = (
                db.query(DailyRecord)
                .filter_by(class_id=class_id)
                .order_by(DailyRecord.day.desc())
                .limit(6)
                .all()
            )
            if latest_daily:
                day_str = latest_daily[0].day
                present = sum(1 for r in latest_daily if r.attendance == 'present')
                notes_excerpt = '；'.join(r.notes[:80] for r in latest_daily if r.notes)[:260]
                summary_lines.append(
                    f'近期家园日志（{day_str}，抽样 {len(latest_daily)} 条，到园 {present}）：{notes_excerpt or "常规运行中"}'
                )

    if extra_context:
        summary_lines.append(f'教师补充背景：{extra_context}')

    # Class knowledge snippets (honoring HiddenKnowledgeEntry + CustomKnowledgeEntry)
    query_text = ' '.join(p for p in query_parts if p).strip()
    kb_snippets = office_studio._collect_class_knowledge_snippets(db, class_id, query_text)
    for idx, kb in enumerate(kb_snippets[:4], start=1):
        kref = f'#KB-{idx}'
        evidences.append({
            'ref': kref,
            'kind': 'knowledge',
            'id': kb.get('id', f'kb_{idx}'),
            'title': kb['title'],
            'snippet': f'{kb["body"][:200]}（出处：{kb["source"]}）',
        })
        summary_lines.append(f'知识库参考 {kref}【{kb["title"]}】：{kb["body"][:180]}')

    return {
        'anchor_kind': anchor_kind,
        'anchor_id': anchor_id,
        'child': child_meta,
        'low_evidence': low_evidence,
        'sector_counts': [
            {'id': s['id'], 'name': s['name'], 'color': s['color'], 'count': sector_counts[s['id']]}
            for s in research.SECTORS
        ],
        'evidences': evidences[:18],
        'context_text': '\n'.join(summary_lines)[:6000],
    }


# =============================================================================
# Turn & Session Serialization
# =============================================================================


def turn_view(turn: DiscussionTurn) -> dict:
    return {
        'id': turn.id,
        'seq': turn.seq,
        'round_no': turn.round_no,
        'speaker_kind': turn.speaker_kind,
        'speaker_id': turn.speaker_id,
        'speaker_name': turn.speaker_name,
        'stance_label': turn.stance_label,
        'content': turn.content,
        'structured': turn.structured or {},
        'model_used': turn.model_used,
        'created_at': turn.created_at.replace(tzinfo=timezone.utc).isoformat()
        if hasattr(turn.created_at, 'isoformat')
        else '',
    }


def session_view(session: DiscussionSession, turns: list[DiscussionTurn]) -> dict:
    return {
        'id': session.id,
        'class_id': session.class_id,
        'teacher_id': session.teacher_id,
        'mode': session.mode,
        'visibility': session.visibility,
        'anchor_kind': session.anchor_kind,
        'anchor_id': session.anchor_id,
        'topic': session.topic,
        'persona_preset': session.persona_preset,
        'participant_ids': session.participant_ids or [],
        'context_snapshot': session.context_snapshot or {},
        'rolling_summary': session.rolling_summary or '',
        'decision': session.decision or {},
        'status': session.status,
        'round_count': session.round_count,
        'turns': [turn_view(t) for t in turns],
        'created_at': session.created_at.replace(tzinfo=timezone.utc).isoformat()
        if hasattr(session.created_at, 'isoformat')
        else '',
        'updated_at': session.updated_at.replace(tzinfo=timezone.utc).isoformat()
        if hasattr(session.updated_at, 'isoformat')
        else '',
    }


def _require_session_access(db: Session, session_id: str, teacher) -> DiscussionSession:
    session = db.get(DiscussionSession, session_id)
    if not session:
        raise HTTPException(404, '找不到该教研讨论会话')
    require_class(teacher, session.class_id)
    # Strict personal reflection / parent coach privacy isolation!
    if session.visibility == 'private' and session.teacher_id != teacher.id:
        raise HTTPException(403, '该会话属于教师个人私密练习或反思空间，仅本人可见')
    return session


# =============================================================================
# Model Invocation + Crisp Evidence-Grounded Assisted Fallback
# =============================================================================


def _should_use_live_builtin() -> bool:
    cfg = settings()
    if cfg.ai_mode == 'live':
        return True
    if cfg.text_provider == 'moonshot' and cfg.moonshot_api_key:
        return True
    if cfg.text_provider == 'dashscope' and cfg.dashscope_api_key:
        return True
    return False


def _invoke_json(
    db: Session,
    class_id: str,
    model_id: str,
    messages: list[dict],
    schema: dict,
    *,
    session_id: str = '',
    role_id: str = 'research',
    phase: str = '多伙伴讨论',
    effort: str = 'medium',
    allow_assisted_fallback: bool = True,
) -> tuple[dict | None, str, dict]:
    """Call custom provider or built-in live AI model (Codex/Moonshot/DashScope).

    When AI_MODE=live, NEVER silently fall back to canned template text!
    Only use assisted fallback when AI_MODE != 'live' (e.g. offline test mode).
    """
    # Release any pending SQLite write lock BEFORE invoking external AI / agent_runtime
    # (codex_engine & custom provider helpers open their own SessionLocal connections).
    if db.new or db.dirty or db.deleted or db.in_transaction():
        db.commit()

    clean_model = (model_id or '').strip()
    if clean_model.startswith('custom:'):
        res = office_studio.call_custom_provider_by_ref(clean_model, messages, class_id=class_id, json_mode=True)
        prov = res.pop('_provider', {})
        return res, str(prov.get('model') or clean_model)[:100], prov.get('usage') or {}

    is_live = _should_use_live_builtin()
    if not is_live and allow_assisted_fallback:
        return None, 'assisted-evidence', {}

    rt_topic = ''
    if session_id:
        sess_row = db.get(DiscussionSession, session_id)
        if sess_row and sess_row.topic:
            rt_topic = sess_row.topic.strip().replace('\n', ' ')[:24]
    rt_title = f'【圆桌教研 · {rt_topic or phase[:20]}】'
    try:
        with agent_runtime.scope(
            class_id=class_id,
            business_id=session_id or class_id,
            role=role_id[:30],
            phase=phase[:100],
            thread_key=f'roundtable:{session_id or class_id}',
            thread_category='roundtable',
            thread_title=rt_title,
        ):
            out = ai.chat(
                settings().text_model,
                messages,
                schema=schema,
                effort=effort,
                codex_model=clean_model or None,
            )
        prov = out.pop('_provider', {})
        return out, str(prov.get('model') or clean_model or settings().text_model)[:100], prov.get('usage') or {}
    except ai.AnalysisError as err:
        # In live AI mode, NEVER disguise an AI outage/error as fake template text!
        if is_live or not allow_assisted_fallback:
            raise HTTPException(503, f'模型生成未完成：{err}') from None
        return None, 'assisted-evidence', {}


def _compact_history_if_needed(session: DiscussionSession, turns: list[DiscussionTurn]) -> str:
    """Silently compact older rounds once round_count >= 6 while preserving all teacher interjections."""
    if session.round_count < 6 or len(turns) <= 10:
        return session.rolling_summary or ''
    cutoff_round = session.round_count - 2
    older = [t for t in turns if t.round_no <= cutoff_round]
    if not older:
        return session.rolling_summary or ''
    lines: list[str] = []
    for t in older[-16:]:
        if t.speaker_kind == 'teacher':
            lines.append(f'R{t.round_no} 教师插话：{t.content[:160]}')
        else:
            pos = (t.structured or {}).get('position') or t.content[:120]
            diff = (t.structured or {}).get('differs_from') or ''
            lines.append(f'R{t.round_no} {t.speaker_name}：{pos[:120]}' + (f'（分歧：{diff[:80]}）' if diff else ''))
    session.rolling_summary = '\n'.join(lines)[:2400]
    return session.rolling_summary


def _format_recent_transcript(session: DiscussionSession, turns: list[DiscussionTurn]) -> str:
    parts: list[str] = []
    if session.rolling_summary:
        parts.append(f'【前期轮次客观摘要】\n{session.rolling_summary}')
    recent = turns[-8:] if len(turns) > 8 else turns
    if recent:
        lines = []
        for t in recent:
            tag = '教师' if t.speaker_kind == 'teacher' else f'{t.speaker_name}（{t.stance_label}）'
            lines.append(f'[第{t.round_no}轮 · {tag}] {t.content[:420]}')
        parts.append('【近期讨论记录】\n' + '\n'.join(lines))
    return '\n\n'.join(parts)


def _synthesize_local_agent_turn(
    session: DiscussionSession,
    agent: dict,
    round_no: int,
    prev_round_turns: list[DiscussionTurn],
    teacher_msg: str,
) -> dict:
    """Zero-fluff, evidence-grounded assisted synthesis when no live cloud API key is configured."""
    snap = session.context_snapshot or {}
    evidences = snap.get('evidences') or []
    refs = [e['ref'] for e in evidences[:3] if isinstance(e, dict) and e.get('ref')]
    if not refs:
        refs = ['#CLASS-CONTEXT']
    first_ev = evidences[0] if evidences else {}
    topic = session.topic or first_ev.get('title') or '当前班级情境'
    aid = agent['id']
    prev_speaker = prev_round_turns[-1] if prev_round_turns else None

    teacher_note = f'结合老师刚补充的“{teacher_msg[:80]}”，' if teacher_msg else ''
    low_ev_note = '（注：当前已确认观察不足2条，以下仅作待验证观察假设）' if snap.get('low_evidence') else ''

    differs = ''
    if prev_speaker and prev_speaker.speaker_kind == 'agent':
        prev_name = prev_speaker.speaker_name
        if aid in {'respond', 'preset_parent_view'}:
            differs = f'与{prev_name}侧重现场等待不同，本轮需把“安全边界明确+情绪命名”前置，避免摩擦升级或信息断层。'
        elif aid in {'preset_safety_policy'}:
            differs = f'对{prev_name}的放手探索方案补充边界条件：须先排除材料/视线死角与潜在隐性标签化表述。'
        elif aid in {'preset_life_teacher'}:
            differs = f'相比{prev_name}的理想课程视角，须先核算过渡时段主配保三岗的实际人手与收纳负担。'
        elif aid in {'preset_child_voice'}:
            differs = f'提醒{prev_name}：不要急于由成人定规则，先检验规则是否挤压了孩子原本在探索的目标。'
        elif aid in {'research'}:
            differs = f'在{prev_name}单次回应之外，更应看连续一周的环境材料配置是否反复触发同类卡点。'

    if aid == 'notice':
        pos = (
            f'{teacher_note}围绕「{topic}」，当前已有事实聚焦在 {refs[0]} 所示的可见行为与情境触发点；'
            f'建议在直接介入或下结论前，先留出 20—30 秒低干扰观察孩子是否自发协商或调整策略{low_ev_note}。'
        )
        checks = [
            '记录触发前 1 分钟的材料数量、空间距离与同伴动作，区分偶发冲突与重复模式',
            '观察孩子在成人停顿等待后，是否出现替代动作、求助目光或语言表达',
        ]
    elif aid == 'recognize':
        pos = (
            f'{teacher_note}对照 {",".join(refs[:2])}，儿童行为背后呈现的是发展线索与策略尝试，而非单一能力高低；'
            f'第 {round_no} 轮应把焦点放在跨情境的变化轨迹（动作持续时间、工具迁移、社会性回应）{low_ev_note}。'
        )
        checks = [
            '对比最近两次不同区域（如建构/户外/生活）中同一线索是否迁移出现',
            '保留原始动作描述与孩子原话，避免用“内向/不专注”等概括性标签替代事实',
        ]
    elif aid == 'respond':
        pos = (
            f'{teacher_note}基于 {refs[0]}，若出现情绪升温或重复卡点，建议用“先共情描述事实 + 给两个可选方案”的脚手架支持，'
            f'同步准备一句面向家长的事实化沟通句，减少信息差带来的焦虑。'
        )
        checks = [
            '现场使用描述性语言（如“你们都想用长积木，先看看还能怎么轮流或拼在一起”）',
            '离园或家园反馈时只陈述客观片段与具体跟进计划，不下定性评价',
        ]
    elif aid == 'research':
        pos = (
            f'{teacher_note}从班级环境与课程脉络看（依据 {",".join(refs[:2])}），单靠口头提醒成本高；'
            f'更治本的做法是微调区域材料投放结构、动线留白或增加一套可共享的视觉提示卡。'
        )
        checks = [
            '盘点核心紧缺材料是否补充 1—2 份同类替代品，观察争抢频次是否自然下降',
            '将下周微调后的区域照片与结果钉上毛毡墙，3 天后复盘效果',
        ]
    elif aid == 'preset_child_voice':
        pos = (
            f'{teacher_note}从幼儿主体体验看（结合 {refs[0]}），孩子抗拒或争执往往源于“我的计划被打断”或“等待太久”；'
            f'把一个可自主决定的小选项还给孩子，往往比增加成人禁令更有效。'
        )
        checks = [
            '活动过渡前提前 3 分钟给可见/可听预告，允许孩子保存未完成作品',
            '问孩子一句开放式问题：“你刚才想把这里搭成什么？还缺什么材料？”',
        ]
    elif aid == 'preset_life_teacher':
        pos = (
            f'{teacher_note}从主班、配班、保育三岗落地看，围绕「{topic}」须先定清谁盯现场、谁带大部队过渡、材料如何 3 分钟复位，'
            f'避免好想法因人手紧而第二天坚持不下去。'
        )
        checks = [
            '明确高峰转换时段的 1 个主责人 + 1 个补位点，减少全班集中排队等待',
            '把高频整理步骤做成图示贴在柜面，让幼儿也能参与收纳归位',
        ]
    elif aid == 'preset_safety_policy':
        pos = (
            f'{teacher_note}核查合规与安全底线（依据 {refs[0]}）：一是确认动线与器材无磕碰/视线盲区；'
            f'二是确认方案与沟通表述不含横向比较、打分排队或变相小学化训练；三是展示材料须核对家长授权。'
        )
        checks = [
            '检查高频冲突或新调整区域是否在教师自然扫视范围内',
            '复核对外展示或家园话术，确保零排名、零标签、仅用已获授权记录',
        ]
    elif aid == 'preset_parent_view':
        pos = (
            f'{teacher_note}站在家庭关切看，家长面对「{topic}」最怕听到笼统的“挺好的/正常的”；'
            f'只要给出 1 个真实场景片段 + 1 项园内具体跟进动作 + 1 件在家零负担的配合小事，信任度会明显提升。'
        )
        checks = [
            '把专业术语转译为家长听得懂的生活化表达（如用“轮流等待与协商”代替抽象指标）',
            '明确下一次向家长反馈具体进展的时间点（例如本周五离园时）',
        ]
    else:
        pos = (
            f'{teacher_note}基于 {refs[0]} 与本角色专业关注点「{agent.get("title", "")}」，'
            f'第 {round_no} 轮建议先锁住核心事实边界，再落地一项可验证的小步调整{low_ev_note}。'
        )
        checks = [
            f'围绕「{topic}」验证当前角色关注的 1 个关键假设并记录变化',
            '汇总本轮可行动作交由教师最终取舍',
        ]

    content_lines = [
        f'【依据】引用 {"、".join(refs)}（{first_ev.get("title") or topic}）'
        + (f'；已纳入教师第 {round_no} 轮补充信息' if teacher_msg else '') + '。',
        f'【判断与分歧】{pos}' + (f' 分歧点：{differs}' if differs else ''),
        '【可行动作 / 待验证点】\n' + '\n'.join(f'- {c}' for c in checks),
    ]
    return {
        'evidence_refs': refs,
        'position': pos,
        'differs_from': differs,
        'next_checks': checks,
        'content': '\n'.join(content_lines),
    }


def _synthesize_parent_coach_turn(scenario: dict, round_no: int, teacher_msg: str) -> dict:
    """Realistic simulated parent response + Director Li live whisper coaching card."""
    msg = (teacher_msg or '').strip()
    has_empathy = any(k in msg for k in ('理解', '着急', '担心', '心疼', '谢谢', '明白', '辛苦', '别急'))
    has_fact = any(k in msg for k in ('看到', '今天', '建构', '午睡', '进餐', '当时', '具体', '观察', '细节', '片段'))
    has_action = any(k in msg for k in ('明天', '接下来', '一起', '跟进', '反馈', '留意', '方案', '办法', '调整'))
    has_blunt = any(k in msg for k in ('正常', '没事', '别想太多', '规定', '不让', '太敏感'))

    if has_empathy and (has_fact or has_action) and not has_blunt:
        parent_reply = (
            '听您这么一说我心里踏实多了，原来您一直留意着他的状态。'
            '那我们在家里平时可以怎么顺着您的方法引导他，不至于给孩子帮倒忙呢？'
        )
        emotion = '逐步缓和 · 愿意配合'
        review = '本轮先接住了家长情绪，并给出了具体事实或跟进动作，有效降低了防御感。'
        watch_out = '接下来给出 1 件家庭里每天只需 3 分钟就能做的小事即可，避免布置繁重任务。'
        suggested = [
            '家里完全不用刻意说教，晚上聊天时可以顺口问一句“今天最开心/最难的瞬间是什么”，把表达权交给他。',
            '这周三和周五离园时我会再跟您同步一次他的最新变化，咱们随时对齐。',
        ]
    elif has_blunt or (not has_empathy and round_no <= 3):
        parent_reply = (
            '道理我都懂，我也不是不讲理，但孩子回家委屈成那样，我就是想知道老师当时到底看到了什么、'
            '后面有没有具体办法，不想只听一句“孩子之间很正常”。'
        )
        emotion = '仍有顾虑 · 追问细节'
        review = '回复偏理智说明或略显笼统，家长尚未感受到自己的担忧被真正听见。'
        watch_out = '避免直接用“正常/没事/规定”收尾，先用一句共情复述家长最在乎的感受，再给具体观察事实。'
        suggested = [
            '您说得太对了，换作是我听到孩子回家这么说肯定也坐不住，我把当时我亲眼看到的经过如实跟您还原一下。',
            '除了说明今天的情况，明天这个时段我会重点站在他附近观察支持，下午离园给您具体反馈。',
        ]
    else:
        parent_reply = (
            '嗯，这个情况我大概明白了。那接下来这两天老师您方便多帮我留意一下吗？'
            '我怕他不好意思主动开口找老师帮忙。'
        )
        emotion = '转向理性 · 期待具体跟进'
        review = '语气平稳专业；如果再补上一个清晰的“何时反馈+如何观察”时间锚点，家长会更安心。'
        watch_out = '给出明确可兑现的跟进动作，不要做出难以执行的大包大揽承诺。'
        suggested = [
            '没问题，明天我会跟他提前约定一个小暗号（比如拍拍我的手），让他知道随时可以向老师求助。',
            '这两天我记下他的真实反应，周五接娃时花 2 分钟和您面对面对一下进展。',
        ]

    return {
        'parent_reply': parent_reply,
        'parent_emotion': emotion,
        'parent_need': scenario['initial_need'],
        'response_review': review,
        'suggested_lines': suggested,
        'watch_out': watch_out,
    }


def _execute_round(
    db: Session,
    session: DiscussionSession,
    teacher_message: str = '',
    override_participants: list[str] | None = None,
) -> list[DiscussionTurn]:
    turns = (
        db.query(DiscussionTurn)
        .filter_by(session_id=session.id)
        .order_by(DiscussionTurn.seq.asc())
        .all()
    )
    next_seq = (turns[-1].seq if turns else 0) + 1
    next_round = session.round_count + 1
    partial = [turn for turn in turns if turn.round_no == next_round]
    teacher_already_saved = any(
        turn.speaker_kind == 'teacher' and turn.content == teacher_message for turn in partial
    )
    created_turns: list[DiscussionTurn] = []

    if override_participants is not None and session.mode != 'parent_coach':
        resolved_override = _resolve_participants(db, session.class_id, session.mode, override_participants)
        session.participant_ids = [a['id'] for a in resolved_override]

    # 1. Parent Communication Practice Mode
    if session.mode == 'parent_coach':
        is_custom_scenario = session.persona_preset == 'custom'
        scenario = PARENT_SCENARIOS.get(session.persona_preset) or {
            'id': 'custom',
            'title': session.topic or '自定义家长沟通情境',
            'parent_label': '虚拟家长（自定义情境）',
            'summary': session.topic or '教师自定义的家园沟通模拟场景',
            'opening': f'老师你好，我想跟你沟通一下关于「{session.topic or "孩子今天在园情况"}」的事，心里挺担心的。',
            'persona_prompt': (
                f'你正在扮演一位围绕「{session.topic or "孩子在园情况"}」来找老师沟通的真实幼儿园家长。'
                '你关心孩子、有真实的情绪起伏和生活顾虑；请直接针对老师说的每一句具体原话做出自然、真实的回应。'
            ),
            'initial_need': '家长希望确认老师真正关注并了解自己的孩子，且能给出客观事实与可落地的跟进办法。',
            'initial_lines': [
                '妈妈/爸爸先别着急，谢谢您第一时间告诉我，我非常理解您的担心。',
                '我先跟您如实同步今天在班里看到的具体情况，咱们一起商量一个让孩子舒服的办法。',
            ],
        }
        ctx_text = (session.context_snapshot or {}).get('context_text', '')
        redact_needed = not original_media_allowed(session.class_id)

        if next_round == 1 and not teacher_message:
            opening_text = scenario['opening']
            parent_label = scenario['parent_label']
            parent_emotion = '急切关切'
            parent_need = scenario['initial_need']
            response_review = '演练刚开始：建议先共情接住情绪，再同步客观事实与下一步行动，避免用“正常现象/吃亏是福”等套话敷衍。'
            suggested_lines = scenario['initial_lines']
            watch_out = '不急于辩解，不给孩子贴标签，不说教。'
            opening_model = 'assisted-opening'

            if _should_use_live_builtin() or is_custom_scenario:
                open_sys = (
                    f'{ANTI_FLUFF_CHARTER}\n\n'
                    f'【家长沟通开场生成】你需要生成这场演练的第 1 轮：\n'
                    f'1. 模拟家长自然真实的微信/当面开场白（口语化、有具体情绪与细节，像真实家长说话，绝不书面化）：{scenario["persona_prompt"]}\n'
                    f'2. 场外沟通教练（励主任）开场前瞻拆解：指出家长真实诉求、给老师开场建议、2条可直接说出口的共情开场句、1条避坑提醒。\n'
                    f'严格返回 JSON。'
                )
                open_user = (
                    f'【演练主题】{scenario["title"]} — {scenario["summary"]}\n'
                    + (f'【关联班级真实观察背景】\n{ctx_text}\n' if ctx_text else '')
                    + '请生成第 1 轮家长开场白与场外教练提示。'
                )
                if redact_needed:
                    open_sys = redact(open_sys, db)
                    open_user = redact(open_user, db)
                parsed_open, opening_model, open_usage = _invoke_json(
                    db,
                    session.class_id,
                    '',
                    [{'role': 'system', 'content': open_sys}, {'role': 'user', 'content': open_user}],
                    PARENT_OPENING_SCHEMA,
                    session_id=session.id,
                    role_id='respond',
                    phase='家长陪练 · 生成开场情境',
                    effort='low',
                )
                if parsed_open:
                    parent_label = str(parsed_open.get('parent_label') or parent_label)[:60]
                    opening_text = str(parsed_open.get('parent_opening') or opening_text).strip()
                    parent_emotion = str(parsed_open.get('parent_emotion') or parent_emotion)[:40]
                    parent_need = str(parsed_open.get('parent_need') or parent_need).strip()
                    response_review = str(parsed_open.get('response_review') or response_review).strip()
                    suggested_lines = list(parsed_open.get('suggested_lines') or suggested_lines)[:3]
                    watch_out = str(parsed_open.get('watch_out') or watch_out).strip()
                else:
                    open_usage = {}
            else:
                open_usage = {}

            p_turn = DiscussionTurn(
                id=uid(),
                session_id=session.id,
                seq=next_seq,
                round_no=1,
                speaker_kind='agent',
                speaker_id='virtual_parent',
                speaker_name=parent_label,
                stance_label=parent_emotion,
                content=opening_text,
                structured={'emotion': parent_emotion, 'scenario_id': scenario['id']},
                model_used=opening_model,
                usage=open_usage,
            )
            c_turn = DiscussionTurn(
                id=uid(),
                session_id=session.id,
                seq=next_seq + 1,
                round_no=1,
                speaker_kind='coach',
                speaker_id='respond',
                speaker_name='励主任 · 场外沟通教练',
                stance_label='实时陪练建议',
                content=f'【家长背后真实诉求】{parent_need}\n【推荐开场句】\n- ' + '\n- '.join(suggested_lines),
                structured={
                    'parent_need': parent_need,
                    'response_review': response_review,
                    'suggested_lines': suggested_lines,
                    'watch_out': watch_out,
                },
                model_used=opening_model,
                usage=open_usage,
            )
            db.add_all([p_turn, c_turn])
            created_turns.extend([p_turn, c_turn])
            session.round_count = 1
            session.updated_at = now()
            return created_turns

        if not teacher_message:
            raise HTTPException(422, '请输入或语音说出你的回应内容，再继续下一轮演练')

        if not teacher_already_saved:
            t_turn = DiscussionTurn(
                id=uid(),
                session_id=session.id,
                seq=next_seq,
                round_no=next_round,
                speaker_kind='teacher',
                speaker_id=session.teacher_id,
                speaker_name='我（教师演练）',
                stance_label='教师现场回应',
                content=teacher_message,
                structured={},
                model_used='teacher',
            )
            db.add(t_turn)
            from .table_sync import enqueue_discussion
            enqueue_discussion(db, session, [t_turn])
            turns.append(t_turn)
            created_turns.append(t_turn)
            next_seq += 1

        _compact_history_if_needed(session, turns)
        transcript = _format_recent_transcript(session, turns)
        sys_prompt = (
            f'{ANTI_FLUFF_CHARTER}\n\n'
            f'【双角色实时演练指令】你需要同时输出两个完全动态生成的内容，严禁复读前轮原话或套用固定模板：\n'
            f'1. 模拟家长回复（{scenario["parent_label"]}）：{scenario["persona_prompt"]}\n'
            f'   - 必须直接针对老师刚才说的具体原话做出真情实感的口语回应！若老师敷衍、说教、态度生硬（例如说“吃亏是福”“正常现象”等），家长要直接戳破并表达不满或升级追问；若老师重复发同样的话，家长要直接指出“老师您怎么一直在重复这句话”。\n'
            f'   - 若老师真诚共情、还原事实并给出明确跟进方案，家长语气要自然缓和并转向商量配合。\n'
            f'2. 场外沟通教练（励主任）实时客观拆解：直指老师刚才这句具体原话为什么有效或为什么踩雷、家长此刻真实诉求、2条可直接替代说出口的高情商落地句、以及1条避坑提醒。\n'
            f'请严格返回 JSON。'
        )
        user_prompt = (
            f'【演练情境】{scenario["title"]} — {scenario["summary"]}\n'
            + (f'【班级相关参考背景】\n{ctx_text}\n' if ctx_text else '')
            + f'{transcript}\n\n老师刚刚最新说的话是：「{teacher_message}」。请紧扣这句话生成第 {next_round} 轮真实家长反应与教练拆解。'
        )
        if redact_needed:
            sys_prompt = redact(sys_prompt, db)
            user_prompt = redact(user_prompt, db)

        parsed, model_used, usage = _invoke_json(
            db,
            session.class_id,
            '',
            [{'role': 'system', 'content': sys_prompt}, {'role': 'user', 'content': user_prompt}],
            PARENT_COACH_SCHEMA,
            session_id=session.id,
            role_id='respond',
            phase=f'家长陪练第{next_round}轮 · 模拟回应与教练拆解',
            effort='low',
        )
        if not parsed:
            parsed = _synthesize_parent_coach_turn(scenario, next_round, teacher_message)

        p_turn = DiscussionTurn(
            id=uid(),
            session_id=session.id,
            seq=next_seq,
            round_no=next_round,
            speaker_kind='agent',
            speaker_id='virtual_parent',
            speaker_name=scenario['parent_label'],
            stance_label=parsed.get('parent_emotion') or scenario['title'],
            content=parsed.get('parent_reply') or '',
            structured={'emotion': parsed.get('parent_emotion', ''), 'scenario_id': scenario['id']},
            model_used=model_used,
            usage=usage,
        )
        c_lines = parsed.get('suggested_lines') or []
        c_turn = DiscussionTurn(
            id=uid(),
            session_id=session.id,
            seq=next_seq + 1,
            round_no=next_round,
            speaker_kind='coach',
            speaker_id='respond',
            speaker_name='励主任 · 场外沟通教练',
            stance_label='实时拆解与话术建议',
            content=(
                f'【真实诉求】{parsed.get("parent_need", "")}\n'
                f'【本轮拆解】{parsed.get("response_review", "")}\n'
                f'【推荐共情与落地句】\n' + '\n'.join(f'- {line}' for line in c_lines)
            ),
            structured={
                'parent_need': parsed.get('parent_need', ''),
                'response_review': parsed.get('response_review', ''),
                'suggested_lines': c_lines,
                'watch_out': parsed.get('watch_out', ''),
            },
            model_used=model_used,
            usage=usage,
        )
        db.add_all([p_turn, c_turn])
        created_turns.extend([p_turn, c_turn])
        session.round_count = next_round
        session.updated_at = now()
        return created_turns

    # A retry resumes the unfinished round instead of duplicating saved turns.
    if teacher_message and not teacher_already_saved:
        t_turn = DiscussionTurn(
            id=uid(),
            session_id=session.id,
            seq=next_seq,
            round_no=next_round,
            speaker_kind='teacher',
            speaker_id=session.teacher_id,
            speaker_name='教师插话',
            stance_label='一线判断与补充信息',
            content=teacher_message,
            structured={},
            model_used='teacher',
        )
        db.add(t_turn)
        from .table_sync import enqueue_discussion
        enqueue_discussion(db, session, [t_turn])
        turns.append(t_turn)
        created_turns.append(t_turn)
        next_seq += 1

    participants = _resolve_participants(db, session.class_id, session.mode, session.participant_ids or [])
    _compact_history_if_needed(session, turns)

    redact_default = not original_media_allowed(session.class_id)
    ctx_text = (session.context_snapshot or {}).get('context_text', '')
    ev_refs = [e.get('ref', '') for e in (session.context_snapshot or {}).get('evidences', []) if e.get('ref')]
    round_agent_turns = [turn for turn in partial if turn.speaker_kind == 'agent']
    completed = {turn.speaker_id for turn in round_agent_turns}

    for agent in participants:
        if agent['id'] in completed:
            continue
        is_custom_model = (agent.get('model_id') or '').startswith('custom:')
        must_redact = redact_default or is_custom_model
        transcript = _format_recent_transcript(session, turns)

        sys_prompt = (
            f'{ANTI_FLUFF_CHARTER}\n\n'
            f'你是氧气教室中的「{agent["name"]}」（专业视角：{agent["stance_label"]} / {agent.get("title", "")}）。\n'
            f'{agent.get("prompt_text") or "请从本岗位真实职责出发给出客观、具体、可执行的分析与建议。"}\n'
            f'请严格返回 JSON：{{"evidence_refs": ["引用的记录编号如#OBS-..."], "position": "一句话核心客观判断", '
            f'"differs_from": "若与前序伙伴存在真实分歧请直说，无实质分歧则留空字符串", '
            f'"next_checks": ["1~3条具体可执行动作或待观察验证点"], '
            f'"content": "按【依据】【判断与分歧】【可行动作】整理的完整发言（无废话）"}}。'
        )
        user_prompt = (
            f'【讨论议题】{session.topic or "班级现场教研决策"}\n'
            f'【当前轮次】第 {next_round} 轮（本讨论不设固定轮次上限，由教师决定是否深挖或收束，请聚焦新视角与新推进）\n'
            f'【可用证据编号】{", ".join(ev_refs) if ev_refs else "暂无编号记录"}\n'
            f'【班级真实上下文】\n{ctx_text or "暂无历史记录，请明确列出需要补充观察的事实"}\n\n'
            f'{transcript}\n\n'
            f'现在轮到「{agent["name"]}」发言。请直接切入要点，绝不说客套话。'
        )
        if must_redact:
            sys_prompt = redact(sys_prompt, db)
            user_prompt = redact(user_prompt, db)

        parsed, model_used, usage = _invoke_json(
            db,
            session.class_id,
            agent.get('model_id') or '',
            [{'role': 'system', 'content': sys_prompt}, {'role': 'user', 'content': user_prompt}],
            TURN_JSON_SCHEMA,
            session_id=session.id,
            role_id=agent['id'],
            phase=f'圆桌第{next_round}轮 · {agent["name"]}',
            effort='low',
        )
        if not parsed:
            parsed = _synthesize_local_agent_turn(session, agent, next_round, round_agent_turns, teacher_message)

        a_turn = DiscussionTurn(
            id=uid(),
            session_id=session.id,
            seq=next_seq,
            round_no=next_round,
            speaker_kind='agent',
            speaker_id=agent['id'],
            speaker_name=agent['name'],
            stance_label=agent['stance_label'],
            content=str(parsed.get('content') or parsed.get('position') or '').strip(),
            structured={
                'evidence_refs': list(parsed.get('evidence_refs') or [])[:6],
                'position': str(parsed.get('position') or '').strip(),
                'differs_from': str(parsed.get('differs_from') or '').strip(),
                'next_checks': list(parsed.get('next_checks') or [])[:5],
            },
            model_used=model_used,
            usage=usage,
        )
        db.add(a_turn)
        from .table_sync import enqueue_discussion
        enqueue_discussion(db, session, [a_turn])
        db.commit()
        turns.append(a_turn)
        round_agent_turns.append(a_turn)
        created_turns.append(a_turn)
        next_seq += 1

    session.round_count = next_round
    session.updated_at = now()
    return created_turns


# =============================================================================
# REST Endpoints
# =============================================================================


@router.get('/scenarios')
def list_parent_scenarios(class_id: str, teacher=Depends(current_teacher)):
    require_class(teacher, class_id)
    return {
        'scenarios': [
            {
                'id': s['id'],
                'title': s['title'],
                'parent_label': s['parent_label'],
                'summary': s['summary'],
            }
            for s in PARENT_SCENARIOS.values()
        ]
    }


@router.get('')
def list_discussions(
    class_id: str,
    mode: str | None = None,
    anchor_kind: str | None = None,
    anchor_id: str | None = None,
    limit: int = 20,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_class(teacher, class_id)
    q = db.query(DiscussionSession).filter(DiscussionSession.class_id == class_id)
    if mode:
        q = q.filter(DiscussionSession.mode == mode)
    if anchor_kind:
        q = q.filter(DiscussionSession.anchor_kind == anchor_kind)
    if anchor_id:
        q = q.filter(DiscussionSession.anchor_id == anchor_id)
    rows = q.order_by(DiscussionSession.updated_at.desc()).limit(min(max(limit, 1), 60)).all()
    # Strict privacy filter: private sessions ONLY visible to creator
    visible = [r for r in rows if r.visibility != 'private' or r.teacher_id == teacher.id]
    return {
        'sessions': [
            {
                'id': r.id,
                'mode': r.mode,
                'visibility': r.visibility,
                'anchor_kind': r.anchor_kind,
                'anchor_id': r.anchor_id,
                'topic': r.topic,
                'persona_preset': r.persona_preset,
                'participant_ids': r.participant_ids or [],
                'status': r.status,
                'round_count': r.round_count,
                'has_decision': bool((r.decision or {}).get('summary')),
                'updated_at': r.updated_at.replace(tzinfo=timezone.utc).isoformat()
                if hasattr(r.updated_at, 'isoformat')
                else '',
            }
            for r in visible
        ]
    }


@router.post('')
def create_discussion(
    body: DiscussionCreate,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_class(teacher, body.class_id)
    require_editor(teacher)

    # Hard privacy rule: parent_coach & personal reflection are ALWAYS private!
    visibility = 'private' if (body.mode == 'parent_coach' or body.anchor_kind == 'reflection') else body.visibility
    participants = _resolve_participants(db, body.class_id, body.mode, body.participant_ids)
    context_snapshot = assemble_context(
        db,
        body.class_id,
        body.anchor_kind,
        body.anchor_id,
        body.topic,
        body.extra_context,
    )

    if body.mode == 'parent_coach':
        if body.persona_preset == 'custom':
            scenario_id = 'custom'
        elif body.persona_preset in PARENT_SCENARIOS:
            scenario_id = body.persona_preset
        else:
            scenario_id = 'anxious_conflict'
    else:
        scenario_id = ''
    default_topic = body.topic
    if not default_topic:
        if body.mode == 'parent_coach':
            default_topic = PARENT_SCENARIOS[scenario_id]['title'] if scenario_id in PARENT_SCENARIOS else '自定义家长沟通演练'
        elif body.anchor_kind == 'child' and context_snapshot.get('child'):
            default_topic = f'{context_snapshot["child"]["name"]} · 个体成长观察会'
        elif context_snapshot.get('evidences'):
            default_topic = context_snapshot['evidences'][0].get('title') or '班级现场教研讨论'
        else:
            default_topic = '班级多伙伴圆桌教研'

    session = DiscussionSession(
        id=uid(),
        class_id=body.class_id,
        teacher_id=teacher.id,
        mode=body.mode,
        visibility=visibility,
        anchor_kind=body.anchor_kind,
        anchor_id=body.anchor_id,
        topic=default_topic[:300],
        persona_preset=scenario_id,
        participant_ids=[p['id'] for p in participants],
        context_snapshot=context_snapshot,
        rolling_summary='',
        decision={},
        status='open',
        round_count=0,
    )
    db.add(session)
    db.commit()

    new_turns = _execute_round(db, session) if body.auto_start else []

    audit(
        db,
        teacher,
        'discussion_created',
        session.id,
        class_id=body.class_id,
        mode=session.mode,
        visibility=session.visibility,
    )
    from .table_sync import enqueue_discussion
    enqueue_discussion(db, session, [turn for turn in new_turns if turn.speaker_kind not in {'agent', 'teacher'}])
    db.commit()

    turns = (
        db.query(DiscussionTurn)
        .filter_by(session_id=session.id)
        .order_by(DiscussionTurn.seq.asc())
        .all()
    )
    return session_view(session, turns)


@router.get('/{session_id}')
def get_discussion(session_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    session = _require_session_access(db, session_id, teacher)
    turns = (
        db.query(DiscussionTurn)
        .filter_by(session_id=session.id)
        .order_by(DiscussionTurn.seq.asc())
        .all()
    )
    return session_view(session, turns)


@router.post('/{session_id}/step')
def step_discussion(
    session_id: str,
    body: DiscussionStepInput,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    session = _require_session_access(db, session_id, teacher)
    if session.status == 'concluded':
        # Allow teacher to reopen naturally if they still want to dig deeper!
        session.status = 'open'
    new_turns = _execute_round(
        db,
        session,
        teacher_message=body.teacher_message,
        override_participants=body.participant_ids,
    )
    from .table_sync import enqueue_discussion
    enqueue_discussion(db, session, [turn for turn in new_turns if turn.speaker_kind not in {'agent', 'teacher'}])
    audit(db, teacher, 'discussion_stepped', session.id, class_id=session.class_id, round=session.round_count)
    db.commit()
    all_turns = (
        db.query(DiscussionTurn)
        .filter_by(session_id=session.id)
        .order_by(DiscussionTurn.seq.asc())
        .all()
    )
    return {
        'session': session_view(session, all_turns),
        'new_turns': [turn_view(t) for t in new_turns],
    }


def _synthesize_local_conclusion(
    session: DiscussionSession,
    turns: list[DiscussionTurn],
    body: DiscussionConcludeInput,
) -> dict:
    adopted = [p.strip() for p in body.adopted_points if p.strip()]
    divergences = [
        f'{t.speaker_name}：{(t.structured or {}).get("differs_from")}'
        for t in turns
        if t.speaker_kind == 'agent' and (t.structured or {}).get('differs_from')
    ][:4]
    if not adopted:
        for t in reversed(turns):
            if t.speaker_kind == 'agent':
                for chk in (t.structured or {}).get('next_checks') or []:
                    if chk not in adopted:
                        adopted.append(chk)
                    if len(adopted) >= 4:
                        break
            if len(adopted) >= 4:
                break

    if session.mode == 'parent_coach':
        scenario = PARENT_SCENARIOS.get(session.persona_preset) or PARENT_SCENARIOS['anxious_conflict']
        evidences = (session.context_snapshot or {}).get('evidences') or []
        last_coach = next((t for t in reversed(turns) if t.speaker_kind == 'coach'), None)
        coach_tips = (last_coach.structured or {}).get('suggested_lines') if last_coach else []
        opening = scenario['initial_lines'][0]
        if body.teacher_decision:
            fact_bridge = body.teacher_decision
        elif evidences and evidences[0].get('snippet'):
            raw_act = (evidences[0].get('activity') or '').strip()
            act_label = raw_act if raw_act and raw_act not in {'待教师核对', '其他活动'} else '班里'
            fact_bridge = f'今天在{act_label}，我观察到的具体经过是：{evidences[0]["snippet"][:140]}'
        else:
            fact_bridge = (
                scenario['initial_lines'][1]
                if len(scenario['initial_lines']) > 1
                else '我先跟您如实同步今天在班里观察到的具体片段，也听听孩子回家还说了哪些感受。'
            )
        home_action = (
            coach_tips[0]
            if coach_tips and coach_tips[0] != opening
            else (
                coach_tips[1]
                if len(coach_tips) > 1
                else '这两天我会重点在班里观察并支持他，周五离园时跟您面对面对齐最新变化。'
            )
        )
        return {
            'summary': f'已完成「{scenario["title"]}」{session.round_count} 轮沟通演练，已提炼温和且有事实依据的最终沟通话术卡。',
            'consensus': ['先接住家长担忧情绪，再同步客观现场片段', '给出明确可落地的园内跟进动作与反馈时间'],
            'preserved_divergences': [],
            'action_items': adopted or [home_action],
            'talk_card': {
                'opening': opening,
                'fact_bridge': fact_bridge,
                'home_action': home_action,
                'boundary_note': '全程就事论事、不做横向对比、不给孩子贴标签。',
            },
        }

    summary = (
        body.teacher_decision
        or f'围绕「{session.topic}」经 {session.round_count} 轮多视角探讨，由教师定夺采纳以下落地支持动作，同时保留关键分歧供后续现场观察验证。'
    )
    return {
        'summary': summary,
        'consensus': adopted[:3] or ['以可见观察事实为依据，先小步微调环境与互动方式再观察验证'],
        'preserved_divergences': divergences,
        'action_items': adopted[:5] or ['明天在对应区域/环节验证 1 项低干扰支持动作并记录儿童真实反应'],
        'talk_card': {
            'opening': '',
            'fact_bridge': '',
            'home_action': '',
            'boundary_note': '',
        },
    }


@router.post('/{session_id}/conclude')
def conclude_discussion(
    session_id: str,
    body: DiscussionConcludeInput,
    teacher=Depends(current_teacher),
    db: Session = Depends(get_db),
):
    require_editor(teacher)
    session = _require_session_access(db, session_id, teacher)
    turns = (
        db.query(DiscussionTurn)
        .filter_by(session_id=session.id)
        .order_by(DiscussionTurn.seq.asc())
        .all()
    )

    transcript = _format_recent_transcript(session, turns)
    redact_needed = not original_media_allowed(session.class_id)
    sys_prompt = (
        f'{ANTI_FLUFF_CHARTER}\n\n'
        f'现在教师决定收束本次讨论。请把前面多轮对话中教师采纳的要点整理为极简、可落地的最终决议，'
        f'明确保留尚未完全一致的分歧点（供后续观察检验）。若 mode=parent_coach，请重点生成可直接发给家长的温和话术卡 talk_card。'
        f'严格返回 JSON。'
    )
    user_prompt = (
        f'【模式】{session.mode}\n'
        f'【议题】{session.topic}\n'
        f'【教师自定结论】{body.teacher_decision or "未另写，请基于已勾选要点整合"}\n'
        f'【教师勾选采纳要点】{json.dumps(body.adopted_points, ensure_ascii=False)}\n\n'
        f'{transcript}'
    )
    if redact_needed:
        sys_prompt = redact(sys_prompt, db)
        user_prompt = redact(user_prompt, db)

    parsed, _, _ = _invoke_json(
        db,
        session.class_id,
        '',
        [{'role': 'system', 'content': sys_prompt}, {'role': 'user', 'content': user_prompt}],
        CONCLUDE_SCHEMA,
        session_id=session.id,
        role_id='coordinator',
        phase='收束讨论决议',
        effort='low',
    )
    decision = parsed or _synthesize_local_conclusion(session, turns, body)
    decision['teacher_decision'] = body.teacher_decision
    decision['adopted_points'] = body.adopted_points
    decision['writeback_kind'] = body.writeback_kind
    decision['concluded_at'] = now().isoformat()

    created_pin = None
    if body.writeback_kind == 'felt_pin' and session.visibility != 'private':
        existing_count = db.query(FeltBoardPin).filter_by(class_id=session.class_id).count()
        if existing_count >= 24:
            raise HTTPException(422, '双面毛毡墙已满 24 张贴纸，请先清理后再上墙')
        pin_title = (body.felt_title or f'教研决议 · {session.topic}')[:120]
        bullets = '\n'.join(f'• {item}' for item in (decision.get('action_items') or [])[:4])
        pin_body = f'{decision.get("summary", "")}\n{bullets}'.strip()[:1200]
        pin_row = FeltBoardPin(
            id=uid(),
            class_id=session.class_id,
            teacher_id=teacher.id,
            kind='note',
            wall=body.felt_wall,
            title=pin_title,
            body=pin_body,
            color='#FFF8E7',
            x=0.22 + (existing_count % 3) * 0.27,
            y=0.24 + ((existing_count // 3) % 3) * 0.24,
            scale=1.05,
            tilt=0.0,
            link_kind='discussion',
            link_id=session.id,
        )
        db.add(pin_row)
        db.flush()
        created_pin = office.felt_pin_view(pin_row)
        decision['felt_pin_id'] = pin_row.id

    session.decision = decision
    session.status = 'concluded'
    session.updated_at = now()
    from .table_sync import enqueue_discussion
    enqueue_discussion(db, session)
    audit(
        db,
        teacher,
        'discussion_concluded',
        session.id,
        class_id=session.class_id,
        writeback=body.writeback_kind,
    )
    db.commit()

    return {
        'session': session_view(session, turns),
        'decision': decision,
        'felt_pin': created_pin,
    }


@router.delete('/{session_id}')
def delete_discussion(session_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    require_editor(teacher)
    session = _require_session_access(db, session_id, teacher)
    cid = session.class_id
    turns = db.query(DiscussionTurn).filter_by(session_id=session.id)
    from .table_sync import enqueue_discussion
    enqueue_discussion(db, session, turns, withdrawn=True)
    turns.delete(synchronize_session=False)
    db.delete(session)
    audit(db, teacher, 'discussion_deleted', session_id, class_id=cid)
    db.commit()
    return {'ok': True}
