"""Generate a teacher-authenticated tour from currently approved observations."""
from hashlib import sha256
import json
import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy.orm import Session

from . import growth, growth_books, parent_tour_voice
from .db import get_db
from .media import Storage
from .models import Child, Observation
from .routes import private_content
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


def module_label_for(activity, title=""):
    text = f"{activity} {title}"
    if any(k in text for k in ("建构", "积木", "搭", "桥", "磁力", "拼插")):
        return "建构探索板块"
    if any(k in text for k in ("美工", "画", "粘土", "手工", "剪", "颜料", "创意")):
        return "创意表达板块"
    if any(k in text for k in ("自然", "植物", "水", "蜗牛", "虫", "沙", "科学", "种植")):
        return "自然观察板块"
    if any(k in text for k in ("阅读", "绘本", "故事", "图书", "讲")):
        return "绘本阅读板块"
    if any(k in text for k in ("户外", "操场", "运动", "跑", "攀爬", "滑梯", "球")):
        return "户外探索板块"
    if any(k in text for k in ("角色", "娃娃家", "合作", "同伴", "分享", "表演", "音乐")):
        return "同伴互动板块"
    return f"{activity}板块" if activity and activity != "游戏" else "成长观察板块"


def resolve_stop_photo(db, child, row, storage):
    original = growth_books.observation_photo(db, child, row, family=False, storage=storage)
    if original:
        return original
    books = db.query(growth_books.GrowthBook).filter(
        growth_books.GrowthBook.class_id == child.class_id,
        growth_books.GrowthBook.child_id == child.id,
        growth_books.GrowthBook.status.in_(("draft", "published")),
    ).order_by(growth_books.GrowthBook.created_at.desc()).limit(6).all()
    for book in books:
        illustrations = (book.content or {}).get("illustrations") or {}
        if row.id in illustrations:
            found = growth_books.story_photo(
                db, child, book, {"source_id": row.id}, row, family=False, storage=storage,
            )
            if found:
                return found
    return None


def stops_for(child_id, teacher, db):
    child = db.get(Child, child_id)
    if not child or not child.consent or child.withdrawn_at:
        raise HTTPException(404, "找不到可用于伴游的幼儿档案")
    require_class(teacher, child.class_id)
    observations = db.query(Observation).filter_by(
        class_id=child.class_id, child_id=child.id, stage="confirmed",
        privacy_confirmed=True, deleted_at=None,
    ).order_by(Observation.observed_at.desc(), Observation.id.desc()).limit(6).all()

    other_names = [name for (name,) in db.query(Child.name).filter(
        Child.class_id == child.class_id, Child.id != child.id,
    ) if len(name) >= 2 and name != child.name]

    def safe(value, limit):
        value = value if isinstance(value, str) else ""
        for name in sorted(other_names, key=len, reverse=True):
            value = value.replace(name, "另一位小朋友")
        value = re.sub(r"https?://\S+|(?<!\d)(?:1[3-9]\d{9}|\d{17}[\dXx])(?!\d)", "", value)
        return short_text(value, limit)

    storage = Storage()
    obs_stops = []
    family_tips = []
    zone_summary = []
    cover_photo = ""
    cover_photo_origin = ""

    for row in observations:
        analysis = row.analysis or {}
        title = safe(row.title, 66) or "一段游戏观察"
        activity = safe(row.activity, 24) or "游戏"
        if activity and activity not in zone_summary:
            zone_summary.append(activity)
        story = analysis.get("story") or {}
        raw_facts = [safe(item.get("text"), 60) for item in (analysis.get("facts") or []) if isinstance(item, dict)]
        facts = [fact for fact in raw_facts if fact][:3]
        notice = safe(story.get("notice") or next((fact for fact in facts if fact), "") or row.notes, 160)
        recognize = safe(story.get("recognize"), 150)
        respond = safe(story.get("respond"), 130)
        quote = next((safe(item.get("text"), 44) for item in (analysis.get("quotes") or [])
                      if isinstance(item, dict) and item.get("text")), "")
        if respond and respond not in family_tips:
            family_tips.append(respond)

        segments = [f"快来看看{child.name}在{activity}的高光瞬间——「{title.rstrip('。！？')}」！"]
        if notice:
            segments.extend(story_lines(short_text(notice, 140)))
        if quote and quote not in notice:
            segments.append(f"那一刻，{child.name}开心地说：“{quote.rstrip('。！？')}。”")
        if recognize:
            segments.append(f"最让人惊喜的是，{short_text(recognize, 95)}")

        photo_info = resolve_stop_photo(db, child, row, storage)
        photo_url = f"/api/parent-tour/{child.id}/stops/{row.id}/photo" if photo_info else ""
        photo_origin = photo_info[2] if photo_info else ""
        if photo_url and not cover_photo:
            cover_photo = photo_url
            cover_photo_origin = photo_origin

        obs_stops.append({
            "id": row.id,
            "module_kind": "observation",
            "module_label": module_label_for(activity, title),
            "title": title,
            "activity": activity,
            "date": growth.day(row.observed_at),
            "notice": notice,
            "recognize": recognize,
            "respond": respond,
            "facts": facts,
            "photo": photo_url,
            "photo_origin": photo_origin,
            "segments": segments,
            "quote": quote,
            "observation_id": row.id,
            "question": "你还记得那天试了什么吗？可以一起说说。",
        })

    dates = [item["date"] for item in obs_stops if item.get("date")]
    period = f"{min(dates)} 至 {max(dates)}" if len(dates) >= 2 else (dates[0] if dates else "近期在园观察")
    greeting = f"{child.name}的爸爸妈妈，您好！欢迎走进氧气教室。"
    welcome = (
        f"这段时间，{child.name}在教室里悄悄攒下了 {len(obs_stops)} 个特别打动人的成长闪光时刻！我带您一站一站走进现场，亲眼看看孩子是怎么越变越专注、越变越勇敢的！"
        if observations
        else "我先带您走进我们的教室和阳光户外庭院，感受孩子们每天探索的空间。"
    )
    welcome_stop = {
        "id": "welcome",
        "place": "entry",
        "module_kind": "welcome",
        "module_label": "空间欢迎大厅",
        "child_name": child.name,
        "period": period,
        "zone_summary": zone_summary[:5],
        "stop_count": len(obs_stops),
        "photo": cover_photo,
        "photo_origin": cover_photo_origin,
        "title": f"{child.name}的氧气教室空间漫游",
        "segments": [greeting, welcome],
    }

    stops = [welcome_stop, *obs_stops]
    if not observations:
        stops.append({
            "id": "outdoor",
            "place": "outdoor",
            "module_kind": "outdoor",
            "module_label": "阳光户外庭院",
            "title": "阳光户外庭院",
            "segments": ["从这里走出去，就是孩子们做户外游戏的木平台和草坪。"],
        })

    then_now = None
    if len(obs_stops) >= 2:
        earliest = obs_stops[-1]
        latest = obs_stops[0]
        then_now = {
            "then_date": earliest["date"],
            "then_title": earliest["title"],
            "then_text": short_text(earliest["notice"] or earliest["title"], 78),
            "now_date": latest["date"],
            "now_title": latest["title"],
            "now_text": short_text(latest["notice"] or latest["title"], 78),
        }

    if not family_tips:
        family_tips = [
            "今晚可以请孩子挑一个最喜欢的教室角落，听他讲讲那天发生了什么。",
            "在家准备相似的小材料，顺着孩子的兴趣一起再试一次。",
        ]

    stops.append({
        "id": "archive",
        "place": "archive",
        "module_kind": "archive",
        "module_label": "成长档案与陪伴",
        "child_name": child.name,
        "title": f"{child.name}的成长档案",
        "then_now": then_now,
        "family_tips": family_tips[:3],
        "segments": [
            "这一圈漫游走下来，您一定也真切感受到孩子这段时间真的长大了好多！",
            "今晚不妨给孩子一个大大的拥抱，请他自己翻开成长书挑一页最得意的故事，听他绘声绘色地再讲一遍。"
            if observations
            else "有新的观察记录通过审核后，就能在这里一起回看孩子闪闪发光的每一步。",
        ],
    })
    return stops


@router.get("/{child_id}/stops/{observation_id}/photo")
def stop_photo(child_id: str, observation_id: str, request: Request, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    child = db.get(Child, child_id)
    if not child or not child.consent or child.withdrawn_at:
        raise HTTPException(404, "找不到可用于伴游的幼儿档案")
    require_class(teacher, child.class_id)
    row = db.query(Observation).filter_by(
        id=observation_id, class_id=child.class_id, child_id=child.id,
        stage="confirmed", privacy_confirmed=True, deleted_at=None,
    ).first()
    if not row:
        raise HTTPException(404, "找不到这段观察记录")
    found = resolve_stop_photo(db, child, row, Storage())
    if not found:
        raise HTTPException(404, "这段观察暂无可展示图片")
    return private_content(found[0], found[1], request)


def plan_version(stops):
    return sha256(json.dumps(stops, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


@router.get("/{child_id}")
def tour_plan(child_id: str, teacher=Depends(current_teacher), db: Session = Depends(get_db)):
    from .tour_conversation import voice_available

    stops = stops_for(child_id, teacher, db)
    return {"stops": stops, "version": plan_version(stops), "voice_ready": parent_tour_voice.ready(teacher.id),
            "realtime_available": voice_available()}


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
