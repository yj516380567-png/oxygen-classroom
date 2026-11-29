"""Generate a teacher-authenticated tour from currently approved observations."""
from hashlib import sha256
import json
import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session

from . import parent_tour_voice
from .db import get_db
from .models import Child, Observation
from .security import current_teacher, require_class

router = APIRouter(prefix="/api/parent-tour")


def short_text(value, limit):
    if not isinstance(value, str):
        return ""
    value = re.sub(r"\s+", " ", value).strip()
    if len(value) <= limit:
        return value
    sentences = re.split(r"(?<=[。！？])", value[:limit])
    complete = "".join(sentences[:-1])
    return complete or value[:limit].rstrip("，、；：") + "…"


def story_lines(value):
    return [line for line in re.split(r"(?<=[。！？])", value) if line.strip()]


def stops_for(child_id, teacher, db):
    child = db.get(Child, child_id)
    if not child or not child.consent or child.withdrawn_at:
        raise HTTPException(404, "找不到可用于伴游的幼儿档案")
    require_class(teacher, child.class_id)
    observations = db.query(Observation).filter_by(
        class_id=child.class_id, child_id=child.id, stage="confirmed",
        privacy_confirmed=True, deleted_at=None,
    ).order_by(Observation.observed_at.desc(), Observation.id.desc()).limit(4).all()

    other_names = [name for (name,) in db.query(Child.name).filter(
        Child.class_id == child.class_id, Child.id != child.id,
    ) if len(name) >= 2 and name != child.name]

    def safe(value, limit):
        value = value if isinstance(value, str) else ""
        for name in sorted(other_names, key=len, reverse=True):
            value = value.replace(name, "另一位小朋友")
        value = re.sub(r"https?://\S+|(?<!\d)(?:1[3-9]\d{9}|\d{17}[\dXx])(?!\d)", "", value)
        return short_text(value, limit)

    teacher_name = teacher.name.strip()
    if teacher_name and not teacher_name.endswith("老师"):
        teacher_name += "老师"
    greeting = f"{child.name}的家长，您好！" + (f"我是{teacher_name}。" if teacher_name else "")
    welcome = f"我们一起看看，{child.name}最近在教室里发现了什么吧。" if observations else "我先带您看看我们的教室和户外空间。"
    stops = [{"id": "welcome", "place": "diorama", "title": "欢迎来到氧气教室", "segments": [greeting, welcome]}]
    for row in observations:
        analysis = row.analysis or {}
        title = safe(row.title, 66) or "一段游戏观察"
        activity = safe(row.activity, 24) or "游戏"
        story = analysis.get("story") or {}
        facts = [item.get("text") for item in (analysis.get("facts") or []) if isinstance(item, dict)]
        notice = safe(story.get("notice") or next((fact for fact in facts if fact), ""), 110)
        quote = next((safe(item.get("text"), 40) for item in (analysis.get("quotes") or [])
                      if isinstance(item, dict) and item.get("text")), "")
        segments = [f"接下来，看一看{child.name}的这段观察，{title.rstrip('。！？')}。"]
        if notice:
            segments.extend(story_lines(notice))
        if quote and quote not in notice:
            segments.append(f"记录里还有一句孩子的原话：“{quote.rstrip('。！？')}。”")
        stops.append({
            "id": row.id, "title": title, "activity": activity, "segments": segments,
            "quote": quote, "observation_id": row.id,
            "question": "你还记得当时怎么想的吗？讲给我听听吧。",
        })
    if not observations:
        stops.append({
            "id": "outdoor", "place": "outdoor", "title": "阳光户外庭院",
            "segments": ["从这里走出去，就是孩子们做户外游戏的木平台和草坪。"],
        })
    stops.append({
        "id": "archive", "place": "archive", "title": f"{child.name}的成长档案",
        "segments": [
            "最后，我们来到成长档案室。",
            "今晚不妨请孩子自己挑一段故事，听听他是怎么记住那一刻的。" if observations
            else "有新的观察记录通过审核后，就能在这里一起回看。",
        ],
    })
    return stops


def plan_version(stops):
    return sha256(json.dumps(stops, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


@router.get("/{child_id}")
def tour_plan(child_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    stops = stops_for(child_id, teacher, db)
    return {"stops": stops, "version": plan_version(stops), "voice_ready": parent_tour_voice.ready(teacher.id)}


@router.get("/{child_id}/narration")
def narration(
    child_id: str, stop: Annotated[str, Query(max_length=64)],
    segment: Annotated[int, Query(ge=0, le=150)],
    version: Annotated[str, Query(min_length=64, max_length=64)],
    teacher=Depends(current_teacher), db: Session = Depends(get_db),
):
    stops = stops_for(child_id, teacher, db)
    if plan_version(stops) != version:
        raise HTTPException(409, "成长记录已更新，请重新载入本次伴游")
    current = next((item for item in stops if item["id"] == stop), None)
    if not current or segment >= len(current["segments"]):
        raise HTTPException(404, "找不到这一段讲解")
    teacher_id = teacher.id
    db.rollback()
    try:
        content = parent_tour_voice.synthesize(teacher_id, current["segments"][segment])
    except parent_tour_voice.VoiceError as error:
        raise HTTPException(503, str(error)) from None
    return Response(content, media_type="audio/wav")
