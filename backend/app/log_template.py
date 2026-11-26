"""Template filling adapted from the supplied miya-daily-log skill."""

import hashlib
import json
import re
import unicodedata
from pathlib import Path
from xml.dom import minidom
from zipfile import ZipFile
from .config import settings

ASSETS = settings().classroom_assets_path.resolve()
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
TEMPERATURE_FIELDS = ("temperature_morning", "temperature_noon")
MEALS = ("上午点心", "午餐", "下午点心")
HEALTH = ("正常", "咳嗽", "腹泻", "呕吐", "其他")
EMOTIONS = ("愉悦", "兴奋", "伤心", "焦虑", "哭闹", "其他")
SLEEP = ("2小时以上", "1.5至2小时", "1至1.5小时", "0.5至1小时", "未午睡")
STATES = ("安稳", "入睡困难", "翻来覆去", "睡中哭闹", "出汗过多", "磨牙")
TOILETS = ("独立完成如厕", "有主动尝试的意愿", "在老师的帮助下完成")
ACTIVITIES = (
    "对活动有兴趣并积极主动参与各种活动",
    "愿意在老师陪同下参与一部分活动",
    "遇到困难能主动向同伴或老师求助",
    "乐意用语言表述活动相关的问题，并尝试解决问题",
)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def choose(values, allowed, label, allow_empty=False):
    require(
        isinstance(values, list) and (allow_empty or len(values) > 0),
        f"{label}必须是选项数组。",
    )
    require(
        len(values) == len(set(values)) and all(v in allowed for v in values),
        f"{label}有未知或重复选项。",
    )


def short(value, maximum, label):
    require(
        isinstance(value, str)
        and len(value) <= maximum
        and not any(ord(c) < 32 for c in value),
        f"{label}限{maximum}字且不能换行；请缩写后重新生成。",
    )


def deep_merge(target, patch):
    require(isinstance(patch, dict), "覆盖项必须是对象。")
    for k, value in patch.items():
        require(k in target, f"未知填写字段：{k}，不能静默丢弃。")
        if isinstance(target[k], dict):
            deep_merge(target[k], value)
        else:
            target[k] = value


def validate_fields(f):
    choose(f["health"], HEALTH, "身体情况")
    require(
        not ("正常" in f["health"] and len(f["health"]) > 1),
        "有身体异常时应取消“正常”。",
    )
    short(f["health_other"], 6, "身体其他情况")
    require(
        not f["health_other"] or "其他" in f["health"], "身体补充说明需要选中“其他”。"
    )
    require(
        "其他" not in f["health"] or bool(f["health_other"]),
        "身体情况选“其他”时须有说明。",
    )
    choose(f["emotion"], EMOTIONS, "情绪")
    short(f["emotion_other"], 6, "情绪其他")
    require(
        not f["emotion_other"] or "其他" in f["emotion"], "情绪补充说明需要选中“其他”。"
    )
    require(
        "其他" not in f["emotion"] or bool(f["emotion_other"]),
        "情绪选“其他”时须有说明。",
    )
    for k in TEMPERATURE_FIELDS:
        value = f[k]
        require(
            isinstance(value, str)
            and (value == "" or bool(re.fullmatch(r"\d{2}(?:\.\d)?", value))),
            '体温请用字符串，如"36.5"；老师明确要求该项留空时用空字符串。',
        )
    for meal in MEALS:
        m = f["meals"][meal]
        require(
            m["amount"] in ("达到基本量", "未达到基本量"), f"{meal}饮食量不匹配模板。"
        )
        require(m["service"] in ("自主", "老师帮助"), f"{meal}照护方式不匹配模板。")
        short(m["note"], 4, f"{meal}备注")
    require(f["sleep_duration"] in SLEEP, "午睡时长不匹配模板。")
    choose(f["sleep_state"], STATES, "睡眠状态", allow_empty=True)
    short(f["sleep_other"], 6, "睡眠其他")
    if f["sleep_duration"] == "未午睡":
        require(
            "安稳" not in f["sleep_state"],
            "未午睡时应取消默认“安稳”；可填入睡困难等老师明确说明的状态。",
        )
    require(f["toilet"] in TOILETS, "如厕情况不匹配模板。")
    require(
        f["stool_count"] is None
        or (type(f["stool_count"]) is int and f["stool_count"] >= 0),
        "大便次数须为非负整数，老师说明的0次或其他次数均可。",
    )
    require(
        f["stool_count"] is None or f["stool_count"] <= 999,
        "次数超出原模板容纳范围，请核对。",
    )
    choose(f["activities"], ACTIVITIES, "活动表现", allow_empty=True)
    require(
        not all(a in f["activities"] for a in ACTIVITIES[:2]),
        "两种活动参与程度不能同时作为全天默认勾选；请核对老师描述。",
    )


def elements(node, local):
    return [
        c
        for c in node.childNodes
        if c.nodeType == c.ELEMENT_NODE and c.namespaceURI == W and c.localName == local
    ]


def texts(node):
    return list(node.getElementsByTagNameNS(W, "t"))


def value(node):
    return "".join(
        c.data for t in texts(node) for c in t.childNodes if c.nodeType == c.TEXT_NODE
    )


def set_text(t, text):
    for c in list(t.childNodes):
        t.removeChild(c)
    t.appendChild(t.ownerDocument.createTextNode(text))
    t.setAttribute("xml:space", "preserve")


def fill_cell(cell, text):
    ts = texts(cell)
    if not ts:
        if not text:
            return
        runs = list(cell.getElementsByTagNameNS(W, "r"))
        require(bool(runs), "模板空单元格缺少原格式文字行。")
        t = cell.ownerDocument.createElementNS(W, "w:t")
        runs[0].appendChild(t)
        ts = [t]
    set_text(ts[0], text)
    for t in ts[1:]:
        set_text(t, "")


def replace_across(cell, old, new):
    ts = texts(cell)
    combined = "".join(
        value(t)
        if t.localName != "t"
        else "".join(c.data for c in t.childNodes if c.nodeType == c.TEXT_NODE)
        for t in ts
    )
    start = combined.find(old)
    require(start >= 0 and combined.count(old) == 1, f"模板占位定位失败：{old}")
    end = start + len(old)
    cursor = 0
    for t in ts:
        s = "".join(c.data for c in t.childNodes if c.nodeType == c.TEXT_NODE)
        lo, hi = cursor, cursor + len(s)
        if hi > start and lo < end:
            keep_left = s[: max(0, start - lo)]
            keep_right = s[max(0, end - lo) :] if end < hi else ""
            set_text(t, keep_left + (new if lo <= start < hi else "") + keep_right)
        cursor = hi


def select_before(cell, options, selected):
    # Work backwards so replacements do not invalidate earlier positions.
    for option in reversed(options):
        replace_across(
            cell, "□" + option, ("☑\ufe0e" if option in selected else "□") + option
        )


def select_wingdings(cell, selected_indexes):
    marks = [
        t
        for t in texts(cell)
        if "".join(c.data for c in t.childNodes if c.nodeType == c.TEXT_NODE) == "£"
    ]
    for i, t in enumerate(marks):
        if i in selected_indexes:
            # Wingdings 2: U+00A3 is the source empty square; R is the checked square.
            set_text(t, "R")


def slot_padding(text, original_spaces):
    # In the retained 10pt metadata run, one Chinese glyph occupies four spaces.
    width = sum(4 if unicodedata.east_asian_width(c) in ("W", "F") else 2 for c in text)
    return " " * max(1, original_spaces - width)


def render_one(path, student_name, teacher, report_date, fields):
    template = ASSETS / "single-form.docx"
    integrity = read_json(ASSETS / "template-integrity.json")
    require(
        sha(template) == integrity["sha256"],
        "模板校验不符；不要覆盖原模板，请恢复技能包或重新制作。",
    )
    validate_fields(fields)
    with ZipFile(template) as zin:
        doc = minidom.parseString(zin.read("word/document.xml"))
        body = doc.getElementsByTagNameNS(W, "body")[0]
        table = elements(body, "tbl")[0]
        rows = elements(table, "tr")
        require(len(rows) == 19, "模板应仅有一份19行日志。")
        cells = lambda row: elements(rows[row], "tc")
        header = cells(2)[0]
        replace_across(
            header,
            "宝宝姓名：           ",
            "宝宝姓名：" + student_name + slot_padding(student_name, 11),
        )
        replace_across(
            header,
            "填表教师：                     ",
            "填表教师：" + teacher + slot_padding(teacher, 21),
        )
        replace_across(header, "时间： ", "时间：" + report_date.replace("-", "."))
        health = cells(5)
        fill_cell(health[1], fields["temperature_morning"])
        fill_cell(health[2], fields["temperature_noon"])
        for index, option in enumerate(HEALTH, 4):
            fill_cell(
                health[index],
                fields["health_other"]
                if option == "其他" and option in fields["health"]
                else ("√" if option in fields["health"] else ""),
            )
        emotion = cells(6)[1]
        select_before(emotion, EMOTIONS, fields["emotion"])
        if fields["emotion_other"]:
            replace_across(emotion, "__________", fields["emotion_other"])
        for ri, meal in zip((9, 10, 11), MEALS):
            c, m = cells(ri), fields["meals"][meal]
            fill_cell(c[1], "√" if m["amount"] == "达到基本量" else "")
            fill_cell(c[2], "√" if m["amount"] == "未达到基本量" else "")
            fill_cell(c[3], "√" if m["service"] == "自主" else "")
            fill_cell(c[4], "√" if m["service"] == "老师帮助" else "")
            fill_cell(c[5], m["note"])
        select_wingdings(cells(13)[1], {SLEEP.index(fields["sleep_duration"])})
        sleep = cells(14)[1]
        select_before(sleep, STATES, fields["sleep_state"])
        if fields["sleep_other"]:
            replace_across(sleep, "__________", fields["sleep_other"])
        select_wingdings(cells(16)[0], {TOILETS.index(fields["toilet"])})
        replace_across(
            cells(16)[0],
            "大便：（  ）次",
            "大便：（"
            + ("  " if fields["stool_count"] is None else str(fields["stool_count"]))
            + "）次",
        )
        select_wingdings(
            cells(18)[0], {ACTIVITIES.index(v) for v in fields["activities"]}
        )
        patched = doc.toxml(encoding="UTF-8")
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        with ZipFile(path, "w") as zout:
            for info in zin.infolist():
                zout.writestr(
                    info,
                    patched
                    if info.filename == "word/document.xml"
                    else zin.read(info.filename),
                )
