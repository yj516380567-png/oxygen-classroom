from datetime import datetime, timezone
from uuid import uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


def now():
    return datetime.now(timezone.utc)


def as_utc(value):
    if value.tzinfo is None:
        value = value.replace(tzinfo=ZoneInfo("Asia/Shanghai"))
    return value.astimezone(timezone.utc)


def uid():
    return uuid4().hex


class Classroom(Base):
    __tablename__ = "classrooms"
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    name: Mapped[str] = mapped_column(String(100))


class Teacher(Base):
    __tablename__ = "teachers"
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    ding_user_id: Mapped[str | None] = mapped_column(String(200), unique=True)
    name: Mapped[str] = mapped_column(String(100))
    role: Mapped[str] = mapped_column(String(30), default="teacher")
    class_ids: Mapped[list] = mapped_column(JSON, default=list)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class LoginSession(Base):
    __tablename__ = "login_sessions"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    teacher_id: Mapped[str] = mapped_column(String(64), index=True)
    csrf_token: Mapped[str] = mapped_column(String(100))
    class_scope: Mapped[list | None] = mapped_column(JSON, nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Child(Base):
    __tablename__ = "children"
    __table_args__ = (UniqueConstraint("class_id", "code"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    code: Mapped[str] = mapped_column(String(64))
    name: Mapped[str] = mapped_column(String(100))
    consent: Mapped[bool] = mapped_column(Boolean, default=False)
    display_consent: Mapped[bool] = mapped_column(Boolean, default=False)
    withdrawn_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Observation(Base):
    __tablename__ = "observations"
    __table_args__ = (UniqueConstraint("teacher_id", "request_key"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    request_key: Mapped[str] = mapped_column(String(100))
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    child_id: Mapped[str] = mapped_column(String(64), index=True)
    teacher_id: Mapped[str] = mapped_column(String(64))
    title: Mapped[str] = mapped_column(String(200))
    activity: Mapped[str] = mapped_column(String(100), default="区域游戏")
    observed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    notes: Mapped[str] = mapped_column(Text, default="")
    stage: Mapped[str] = mapped_column(String(30), default="draft", index=True)
    version: Mapped[int] = mapped_column(Integer, default=1)
    privacy_confirmed: Mapped[bool] = mapped_column(Boolean, default=False)
    display_opt_in: Mapped[bool] = mapped_column(Boolean, default=False)
    analysis: Mapped[dict] = mapped_column(JSON, default=dict)
    provenance: Mapped[dict] = mapped_column(JSON, default=dict)
    reviewed_by: Mapped[str | None] = mapped_column(String(64))
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    review_seconds: Mapped[int] = mapped_column(Integer, default=0)
    revision_count: Mapped[int] = mapped_column(Integer, default=0)
    source: Mapped[str] = mapped_column(String(100), default="智能罗盘独立系统")
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class RegenerationLink(Base):
    __tablename__ = 'regeneration_links'
    __table_args__ = (UniqueConstraint('teacher_id', 'request_key'),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    source_observation_id: Mapped[str] = mapped_column(String(64), index=True)
    source_version: Mapped[int] = mapped_column(Integer)
    batch_id: Mapped[str] = mapped_column(String(64), index=True)
    teacher_id: Mapped[str] = mapped_column(String(64))
    request_key: Mapped[str] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Asset(Base):
    __tablename__ = "assets"
    __table_args__ = (UniqueConstraint("observation_id", "sha256"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    observation_id: Mapped[str] = mapped_column(String(64), index=True)
    kind: Mapped[str] = mapped_column(String(20))
    mime: Mapped[str] = mapped_column(String(100))
    filename: Mapped[str] = mapped_column(String(255))
    key: Mapped[str] = mapped_column(String(400))
    sha256: Mapped[str] = mapped_column(String(64))
    duration: Mapped[float] = mapped_column(Float, default=0)
    status: Mapped[str] = mapped_column(String(30), default="uploaded")
    error: Mapped[str] = mapped_column(Text, default="")
    frames: Mapped[list] = mapped_column(JSON, default=list)
    transcript: Mapped[list] = mapped_column(JSON, default=list)
    privacy_reviewed: Mapped[bool] = mapped_column(Boolean, default=False)


class Job(Base):
    __tablename__ = "jobs"
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    observation_id: Mapped[str] = mapped_column(String(64), index=True)
    kind: Mapped[str] = mapped_column(String(20))
    request_key: Mapped[str] = mapped_column(String(160), unique=True)
    input_version: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(30), default="queued", index=True)
    progress: Mapped[int] = mapped_column(Integer, default=0)
    phase: Mapped[str] = mapped_column(String(200), default="等待处理")
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str] = mapped_column(Text, default="")
    lease_token: Mapped[str | None] = mapped_column(String(64))
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class ObservationBatch(Base):
    __tablename__ = "observation_batches"
    __table_args__ = (UniqueConstraint("teacher_id", "request_key"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    request_key: Mapped[str] = mapped_column(String(100))
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    teacher_id: Mapped[str] = mapped_column(String(64))
    notes: Mapped[str] = mapped_column(Text, default="")
    child_ids: Mapped[list] = mapped_column(JSON, default=list)
    observed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    stage: Mapped[str] = mapped_column(String(30), default="draft")
    version: Mapped[int] = mapped_column(Integer, default=1)
    input_hash: Mapped[str] = mapped_column(String(64))
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PracticeSummary(Base):
    __tablename__ = "practice_summaries"
    class_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    started_on: Mapped[str] = mapped_column(String(10))
    teacher_count: Mapped[int] = mapped_column(Integer)
    material_count: Mapped[int] = mapped_column(Integer)
    material_scope: Mapped[str] = mapped_column(String(200), default="观察记录与家园日志合计")
    reported_by: Mapped[str] = mapped_column(String(64))
    reported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    source_note: Mapped[str] = mapped_column(String(400), default="负责人填报累计")
    version: Mapped[int] = mapped_column(Integer, default=1)


class BatchMedia(Base):
    __tablename__ = "observation_batch_media"
    __table_args__ = (UniqueConstraint("batch_id", "sha256"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    batch_id: Mapped[str] = mapped_column(String(64), index=True)
    kind: Mapped[str] = mapped_column(String(20))
    mime: Mapped[str] = mapped_column(String(100))
    filename: Mapped[str] = mapped_column(String(255))
    key: Mapped[str] = mapped_column(String(400))
    sha256: Mapped[str] = mapped_column(String(64))
    duration: Mapped[float] = mapped_column(Float, default=0)
    status: Mapped[str] = mapped_column(String(30), default="uploaded")
    error: Mapped[str] = mapped_column(Text, default="")
    frames: Mapped[list] = mapped_column(JSON, default=list)
    transcript: Mapped[list] = mapped_column(JSON, default=list)
    people: Mapped[list] = mapped_column(JSON, default=list)
    events: Mapped[dict] = mapped_column(JSON, default=dict)
    privacy_reviewed: Mapped[bool] = mapped_column(Boolean, default=False)


class BatchItem(Base):
    __tablename__ = "observation_batch_items"
    __table_args__ = (UniqueConstraint("batch_id", "child_id"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    batch_id: Mapped[str] = mapped_column(String(64), index=True)
    child_id: Mapped[str] = mapped_column(String(64), index=True)
    observation_id: Mapped[str | None] = mapped_column(String(64), unique=True)
    status: Mapped[str] = mapped_column(String(30), default="pending")
    error: Mapped[str] = mapped_column(Text, default="")
    evidence: Mapped[dict] = mapped_column(JSON, default=dict)
    steps: Mapped[dict] = mapped_column(JSON, default=dict)


class BatchJob(Base):
    __tablename__ = "observation_batch_jobs"
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    batch_id: Mapped[str] = mapped_column(String(64), index=True)
    kind: Mapped[str] = mapped_column(String(20))
    request_key: Mapped[str] = mapped_column(String(160), unique=True)
    input_version: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(30), default="queued", index=True)
    progress: Mapped[int] = mapped_column(Integer, default=0)
    phase: Mapped[str] = mapped_column(String(200), default="等待处理")
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str] = mapped_column(Text, default="")
    lease_token: Mapped[str | None] = mapped_column(String(64))
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Knowledge(Base):
    __tablename__ = "knowledge"
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    title: Mapped[str] = mapped_column(String(200))
    sector: Mapped[int] = mapped_column(Integer)
    clue: Mapped[str] = mapped_column(String(30))
    quote: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String(400))
    locator: Mapped[str] = mapped_column(String(200), default="")
    version: Mapped[str] = mapped_column(String(100), default="1.0")
    verified: Mapped[bool] = mapped_column(Boolean, default=False)
    embedding: Mapped[list] = mapped_column(JSON, default=list)


class SupportAction(Base):
    __tablename__ = "support_actions"
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    observation_id: Mapped[str] = mapped_column(String(64), index=True)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    child_id: Mapped[str] = mapped_column(String(64), index=True)
    title: Mapped[str] = mapped_column(String(300))
    suggestion: Mapped[str] = mapped_column(Text)
    question: Mapped[str] = mapped_column(Text)
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(30), default="planned")
    response: Mapped[str] = mapped_column(Text, default="")
    followup_observation_id: Mapped[str | None] = mapped_column(String(64))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class DisplayMaterial(Base):
    __tablename__ = "display_materials"
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    observation_id: Mapped[str] = mapped_column(String(64), index=True)
    kind: Mapped[str] = mapped_column(String(30))
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text)
    child_quote: Mapped[str] = mapped_column(Text, default="")
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class AuditEvent(Base):
    __tablename__ = "audit_events"
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    teacher_id: Mapped[str] = mapped_column(String(64))
    action: Mapped[str] = mapped_column(String(100), index=True)
    object_id: Mapped[str] = mapped_column(String(100))
    details: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class DailyRecord(Base):
    __tablename__ = "daily_records"
    __table_args__ = (UniqueConstraint("child_id", "day"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    child_id: Mapped[str] = mapped_column(String(64), index=True)
    day: Mapped[str] = mapped_column(String(10), index=True)
    attendance: Mapped[str] = mapped_column(String(20), default="unconfirmed")
    fields: Mapped[dict] = mapped_column(JSON, default=dict)
    measurements: Mapped[dict] = mapped_column(JSON, default=dict)
    notes: Mapped[str] = mapped_column(Text, default="")
    version: Mapped[int] = mapped_column(Integer, default=1)
    edited_by: Mapped[str] = mapped_column(String(64))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class GuardianBinding(Base):
    __tablename__ = "guardian_bindings"
    __table_args__ = (UniqueConstraint("child_id", "recipient_id"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    child_id: Mapped[str] = mapped_column(String(64), index=True)
    name: Mapped[str] = mapped_column(String(100))
    relationship: Mapped[str] = mapped_column(String(30), default="家长")
    recipient_id: Mapped[str] = mapped_column(String(200))
    source: Mapped[str] = mapped_column(Text)
    scope: Mapped[str] = mapped_column(Text)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    version: Mapped[int] = mapped_column(Integer, default=1)


class TeacherConnection(Base):
    __tablename__ = "teacher_connections"
    teacher_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    status: Mapped[str] = mapped_column(String(30), default="disconnected")
    profile: Mapped[str] = mapped_column(String(300), default="")
    generation: Mapped[str] = mapped_column(String(64), default=uid)
    authorization: Mapped[dict] = mapped_column(JSON, default=dict)
    error: Mapped[str] = mapped_column(Text, default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class GuardianVerification(Base):
    __tablename__ = "guardian_verifications"
    __table_args__ = (UniqueConstraint("teacher_id", "binding_id"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    teacher_id: Mapped[str] = mapped_column(String(64), index=True)
    binding_id: Mapped[str] = mapped_column(String(64), index=True)
    generation: Mapped[str] = mapped_column(String(64))
    binding_version: Mapped[int] = mapped_column(Integer)
    verified_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class DailyBatch(Base):
    __tablename__ = "daily_batches"
    __table_args__ = (UniqueConstraint("teacher_id", "request_key"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    teacher_id: Mapped[str] = mapped_column(String(64), index=True)
    day: Mapped[str] = mapped_column(String(10), index=True)
    request_key: Mapped[str] = mapped_column(String(100))
    status: Mapped[str] = mapped_column(String(30), default="review")
    version: Mapped[int] = mapped_column(Integer, default=1)
    snapshot: Mapped[dict] = mapped_column(JSON, default=dict)
    review_hash: Mapped[str] = mapped_column(String(64))
    connection_generation: Mapped[str] = mapped_column(String(64), default="")
    approved_by: Mapped[str | None] = mapped_column(String(64))
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    approval: Mapped[str] = mapped_column(Text, default="")
    resend: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class LogDelivery(Base):
    __tablename__ = "log_deliveries"
    __table_args__ = (UniqueConstraint("batch_id", "child_id", "recipient_id"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    batch_id: Mapped[str] = mapped_column(String(64), index=True)
    child_id: Mapped[str] = mapped_column(String(64), index=True)
    recipient_id: Mapped[str] = mapped_column(String(200))
    sender_id: Mapped[str] = mapped_column(String(64))
    slot_key: Mapped[str] = mapped_column(String(64), index=True)
    status: Mapped[str] = mapped_column(String(30), default="pending", index=True)
    request_id: Mapped[str] = mapped_column(String(64), default=uid)
    receipt: Mapped[dict] = mapped_column(JSON, default=dict)
    error: Mapped[str] = mapped_column(Text, default="")
    retryable: Mapped[bool] = mapped_column(Boolean, default=False)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class DeliverySlot(Base):
    __tablename__ = "delivery_slots"
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    delivery_id: Mapped[str] = mapped_column(String(64))


class DailyExtraction(Base):
    __tablename__ = "daily_extractions"
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    teacher_id: Mapped[str] = mapped_column(String(64))
    day: Mapped[str] = mapped_column(String(10))
    original: Mapped[str] = mapped_column(Text)
    result: Mapped[dict] = mapped_column(JSON)
    provenance: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class DailyVoice(Base):
    __tablename__ = "daily_voices"
    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=uid)
    teacher_id: Mapped[str] = mapped_column(String(64), index=True)
    class_id: Mapped[str] = mapped_column(String(64), index=True)
    key: Mapped[str] = mapped_column(String(400))
    filename: Mapped[str] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(30), default="queued", index=True)
    segments: Mapped[list] = mapped_column(JSON, default=list)
    error: Mapped[str] = mapped_column(Text, default="")
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    lease_token: Mapped[str] = mapped_column(String(64), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
