"""Office telemetry contains business milestones, never hidden reasoning."""
from sqlalchemy import Boolean, Float, String, Text, JSON, DateTime, Integer, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column
from .db import Base
from .models import now, uid


class WorkerHeartbeat(Base):
    __tablename__ = 'office_worker_heartbeats'
    name: Mapped[str] = mapped_column(String(30), primary_key=True)
    updated_at: Mapped[object] = mapped_column(DateTime(timezone=True))


class AgentCall(Base):
    __tablename__ = 'agent_calls'
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    business_id: Mapped[str] = mapped_column(String(64), index=True)
    role: Mapped[str] = mapped_column(String(30))
    phase: Mapped[str] = mapped_column(String(100))
    status: Mapped[str] = mapped_column(String(30), default='queued')
    provider: Mapped[str] = mapped_column(String(50), default='codex')
    model: Mapped[str] = mapped_column(String(100), default='')
    usage: Mapped[dict] = mapped_column(JSON, default=dict)
    error: Mapped[str] = mapped_column(Text, default='')
    prompt_snapshot: Mapped[str] = mapped_column(Text, default='')
    kb_hits: Mapped[list] = mapped_column(JSON, default=list)
    response_text: Mapped[str] = mapped_column(Text, default='')
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


class SkillConfig(Base):
    """Class-scoped clean natural-language Skill definition & explicit knowledge mounting."""
    __tablename__ = 'office_skill_configs'
    __table_args__ = (UniqueConstraint('class_id', 'skill_id'),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    skill_id: Mapped[str] = mapped_column(String(48), index=True)
    name: Mapped[str] = mapped_column(String(60))
    title: Mapped[str] = mapped_column(String(120), default='')
    prompt_text: Mapped[str] = mapped_column(Text, default='')
    mounted_kb_groups: Mapped[list] = mapped_column(JSON, default=list)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    updated_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


class AgentChatThread(Base):
    """Persistent multi-session conversation thread inside Oxygen Classroom."""
    __tablename__ = 'agent_chat_threads'
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    teacher_id: Mapped[str] = mapped_column(String(64), index=True)
    skill_id: Mapped[str] = mapped_column(String(48), default='curator', index=True)
    title: Mapped[str] = mapped_column(String(160), default='新对话')
    mounted_kb_groups: Mapped[list] = mapped_column(JSON, default=list)
    pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    anchor_kind: Mapped[str] = mapped_column(String(32), default='free')
    anchor_id: Mapped[str] = mapped_column(String(80), default='')
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


class AgentChatMessage(Base):
    """Individual user or assistant turn with explicit KB citation hits and Codex call link."""
    __tablename__ = 'agent_chat_messages'
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    thread_id: Mapped[str] = mapped_column(String(64), index=True)
    role: Mapped[str] = mapped_column(String(16), default='user')
    skill_id: Mapped[str] = mapped_column(String(48), default='')
    content: Mapped[str] = mapped_column(Text, default='')
    kb_hits: Mapped[list] = mapped_column(JSON, default=list)
    codex_call_id: Mapped[str] = mapped_column(String(64), default='')
    metadata_json: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


class OfficeTask(Base):
    __tablename__ = 'office_tasks'
    __table_args__ = (UniqueConstraint('teacher_id', 'request_key'),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    teacher_id: Mapped[str] = mapped_column(String(64))
    request_key: Mapped[str] = mapped_column(String(100))
    capability: Mapped[str] = mapped_column(String(30))
    instruction: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(30), default='queued', index=True)
    result: Mapped[dict] = mapped_column(JSON, default=dict)
    error: Mapped[str] = mapped_column(Text, default='')
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)
    lease_until: Mapped[object | None] = mapped_column(DateTime(timezone=True))
    lease_token: Mapped[str | None] = mapped_column(String(64))


class FeatureRequest(Base):
    __tablename__ = 'office_feature_requests'
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    teacher_id: Mapped[str] = mapped_column(String(64))
    text: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(30), default='collected')
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


class ObservationTaskOptions(Base):
    __tablename__ = 'observation_task_options'
    batch_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    model_selection: Mapped[dict] = mapped_column(JSON, default=dict)
    model_snapshot: Mapped[dict] = mapped_column(JSON, default=dict)
    hidden: Mapped[bool] = mapped_column(default=False)


class TeacherModelPreference(Base):
    __tablename__ = 'teacher_model_preferences'
    teacher_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    class_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    selection: Mapped[dict] = mapped_column(JSON, default=dict)


class CodexThreadBinding(Base):
    """Maps an Oxygen Classroom business session to a persistent Codex desktop thread."""
    __tablename__ = 'codex_thread_bindings'
    scope_key: Mapped[str] = mapped_column(String(160), primary_key=True)
    class_id: Mapped[str] = mapped_column(String(64), default='', index=True)
    category: Mapped[str] = mapped_column(String(32), default='chat', index=True)
    title: Mapped[str] = mapped_column(String(180), default='')
    codex_thread_id: Mapped[str] = mapped_column(String(96), default='')
    turn_count: Mapped[int] = mapped_column(Integer, default=0)
    rollover_seq: Mapped[int] = mapped_column(Integer, default=1)
    model: Mapped[str] = mapped_column(String(100), default='')
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


class FeltBoardMedia(Base):
    __tablename__ = 'office_felt_media'
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    teacher_id: Mapped[str] = mapped_column(String(64))
    filename: Mapped[str] = mapped_column(String(240), default='photo.jpg')
    storage_key: Mapped[str] = mapped_column(String(240))
    mime: Mapped[str] = mapped_column(String(100), default='image/jpeg')
    sha256: Mapped[str] = mapped_column(String(64), default='')
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


class FeltBoardPin(Base):
    __tablename__ = 'office_felt_pins'
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    teacher_id: Mapped[str] = mapped_column(String(64))
    kind: Mapped[str] = mapped_column(String(20), default='note')
    wall: Mapped[str] = mapped_column(String(16), default='right')
    title: Mapped[str] = mapped_column(String(120), default='')
    body: Mapped[str] = mapped_column(Text, default='')
    color: Mapped[str] = mapped_column(String(24), default='#FFF9EB')
    x: Mapped[float] = mapped_column(Float, default=0.5)
    y: Mapped[float] = mapped_column(Float, default=0.5)
    scale: Mapped[float] = mapped_column(Float, default=1.0)
    tilt: Mapped[float] = mapped_column(Float, default=0.0)
    media_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    link_kind: Mapped[str] = mapped_column(String(24), default='')
    link_id: Mapped[str] = mapped_column(String(80), default='')
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


class CustomModelProvider(Base):
    """Class-scoped OpenAI-compatible custom model API configuration."""
    __tablename__ = 'office_custom_providers'
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    teacher_id: Mapped[str] = mapped_column(String(64))
    name: Mapped[str] = mapped_column(String(100))
    base_url: Mapped[str] = mapped_column(String(400))
    api_key: Mapped[str] = mapped_column(Text, default='')
    model_id: Mapped[str] = mapped_column(String(160))
    supports_vision: Mapped[bool] = mapped_column(Boolean, default=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


class CustomAgent(Base):
    """Class-scoped custom 3D classroom AI agent or override of a built-in agent."""
    __tablename__ = 'office_custom_agents'
    __table_args__ = (UniqueConstraint('class_id', 'slug'),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    teacher_id: Mapped[str] = mapped_column(String(64))
    slug: Mapped[str] = mapped_column(String(64), index=True)
    is_builtin: Mapped[bool] = mapped_column(Boolean, default=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    name: Mapped[str] = mapped_column(String(60))
    title: Mapped[str] = mapped_column(String(120), default='自定义教室伙伴')
    prompt_text: Mapped[str] = mapped_column(Text, default='')
    handoff_to: Mapped[list] = mapped_column(JSON, default=list)
    model_id: Mapped[str] = mapped_column(String(160), default='')
    avatar_color: Mapped[str] = mapped_column(String(24), default='#8ea298')
    avatar_style: Mapped[str] = mapped_column(String(24), default='neat')
    seat_x: Mapped[float] = mapped_column(Float, default=-1.5)
    seat_z: Mapped[float] = mapped_column(Float, default=3.2)
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


class CustomKnowledgeEntry(Base):
    """Class-scoped teacher-authored knowledge base entry."""
    __tablename__ = 'office_custom_knowledge'
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    teacher_id: Mapped[str] = mapped_column(String(64))
    category: Mapped[str] = mapped_column(String(24), default='guidance')
    title: Mapped[str] = mapped_column(String(200))
    group_name: Mapped[str] = mapped_column(String(100), default='班本资料')
    body: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String(300), default='班级教研积累')
    locator: Mapped[str] = mapped_column(String(160), default='')
    stages: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


class HiddenKnowledgeEntry(Base):
    """Tracks built-in knowledge items hidden by a class without affecting other classes."""
    __tablename__ = 'office_hidden_knowledge'
    class_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    entry_id: Mapped[str] = mapped_column(String(100), primary_key=True)
    teacher_id: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


class DiscussionSession(Base):
    """Open-ended, teacher-paced multi-agent virtual teaching & decision session."""
    __tablename__ = 'office_discussion_sessions'
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    teacher_id: Mapped[str] = mapped_column(String(64), index=True)
    mode: Mapped[str] = mapped_column(String(24), default='roundtable', index=True)  # dual|roundtable|parent_coach|child_review|sandbox_sim
    visibility: Mapped[str] = mapped_column(String(16), default='class', index=True)  # class|private
    anchor_kind: Mapped[str] = mapped_column(String(24), default='free')  # observation|care|child|theme|daily|free
    anchor_id: Mapped[str] = mapped_column(String(80), default='')
    topic: Mapped[str] = mapped_column(String(300), default='')
    persona_preset: Mapped[str] = mapped_column(String(48), default='')
    participant_ids: Mapped[list] = mapped_column(JSON, default=list)
    context_snapshot: Mapped[dict] = mapped_column(JSON, default=dict)
    rolling_summary: Mapped[str] = mapped_column(Text, default='')
    decision: Mapped[dict] = mapped_column(JSON, default=dict)
    status: Mapped[str] = mapped_column(String(20), default='open')  # open|concluded
    round_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


class DiscussionTurn(Base):
    """Single objective turn inside a multi-agent discussion or parent coaching practice."""
    __tablename__ = 'office_discussion_turns'
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    session_id: Mapped[str] = mapped_column(String(64), index=True)
    seq: Mapped[int] = mapped_column(Integer, default=1)
    round_no: Mapped[int] = mapped_column(Integer, default=1)
    speaker_kind: Mapped[str] = mapped_column(String(16), default='agent')  # agent|teacher|coach
    speaker_id: Mapped[str] = mapped_column(String(64), default='')
    speaker_name: Mapped[str] = mapped_column(String(80), default='')
    stance_label: Mapped[str] = mapped_column(String(80), default='')
    content: Mapped[str] = mapped_column(Text, default='')
    structured: Mapped[dict] = mapped_column(JSON, default=dict)
    model_used: Mapped[str] = mapped_column(String(100), default='')
    usage: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


class SkillFeedbackEvent(Base):
    """Explicit chat corrections and implicit review-table edit diffs awaiting evening reflection."""
    __tablename__ = 'skill_feedback_events'
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    teacher_id: Mapped[str] = mapped_column(String(64), index=True)
    skill_id: Mapped[str] = mapped_column(String(48), index=True)
    source_kind: Mapped[str] = mapped_column(String(32), default='chat_explicit', index=True)
    thread_id: Mapped[str] = mapped_column(String(64), default='', index=True)
    message_id: Mapped[str] = mapped_column(String(64), default='', index=True)
    business_id: Mapped[str] = mapped_column(String(64), default='', index=True)
    tags: Mapped[list] = mapped_column(JSON, default=list)
    comment: Mapped[str] = mapped_column(Text, default='')
    ai_excerpt: Mapped[str] = mapped_column(Text, default='')
    teacher_corrected_excerpt: Mapped[str] = mapped_column(Text, default='')
    consumed_by_run_id: Mapped[str] = mapped_column(String(64), default='', index=True)
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


class SkillEvolutionProposal(Base):
    """Human-approved prompt refinement proposal generated during evening self-reflection."""
    __tablename__ = 'skill_evolution_proposals'
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    run_id: Mapped[str] = mapped_column(String(64), index=True)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    skill_id: Mapped[str] = mapped_column(String(48), index=True)
    status: Mapped[str] = mapped_column(String(24), default='pending', index=True)
    signal_fingerprint: Mapped[str] = mapped_column(String(64), default='', index=True)
    trigger_mode: Mapped[str] = mapped_column(String(24), default='evening')
    issue_summary: Mapped[str] = mapped_column(Text, default='')
    evidence_items: Mapped[list] = mapped_column(JSON, default=list)
    change_rationale: Mapped[str] = mapped_column(Text, default='')
    expected_effect: Mapped[str] = mapped_column(Text, default='')
    risk_level: Mapped[str] = mapped_column(String(20), default='low')
    before_prompt: Mapped[str] = mapped_column(Text, default='')
    proposed_prompt: Mapped[str] = mapped_column(Text, default='')
    final_prompt: Mapped[str] = mapped_column(Text, default='')
    diff_lines: Mapped[list] = mapped_column(JSON, default=list)
    codex_call_id: Mapped[str] = mapped_column(String(64), default='')
    codex_thread_id: Mapped[str] = mapped_column(String(96), default='')
    model_used: Mapped[str] = mapped_column(String(100), default='')
    dingtalk_status: Mapped[str] = mapped_column(String(32), default='not_requested')
    dingtalk_receipt: Mapped[dict] = mapped_column(JSON, default=dict)
    reviewed_by: Mapped[str] = mapped_column(String(64), default='')
    reviewed_by_name: Mapped[str] = mapped_column(String(100), default='')
    review_note: Mapped[str] = mapped_column(Text, default='')
    reviewed_at: Mapped[object | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


class SkillPromptRevision(Base):
    """Immutable snapshot of every Skill prompt version to support one-click rollback."""
    __tablename__ = 'skill_prompt_revisions'
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    skill_id: Mapped[str] = mapped_column(String(48), index=True)
    version_no: Mapped[int] = mapped_column(Integer, default=1)
    prompt_text: Mapped[str] = mapped_column(Text, default='')
    source: Mapped[str] = mapped_column(String(32), default='manual_edit')
    proposal_id: Mapped[str] = mapped_column(String(64), default='')
    editor_id: Mapped[str] = mapped_column(String(64), default='')
    editor_name: Mapped[str] = mapped_column(String(100), default='')
    note: Mapped[str] = mapped_column(Text, default='')
    created_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)
