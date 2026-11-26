from datetime import timedelta

from .ai import SECTORS
from .models import (
    Child,
    Classroom,
    DisplayMaterial,
    Knowledge,
    Observation,
    SupportAction,
    Teacher,
    now,
)

EXAMPLES = [
    (
        "一座会让船通过的桥",
        "建构区",
        "小朋友将两块长积木架在桥墩上，发现桥面会晃动。他换了更宽的底座，连续试了三次，最后让小船顺利通过。",
        ["探究", "专注"],
        "提供不同宽度的桥墩材料",
        "你觉得怎样搭，桥面会更稳？",
        "再次尝试时，幼儿会怎样选择和比较材料？",
    ),
    (
        "让每一位乘客都有座位",
        "角色区",
        "小朋友邀请同伴乘坐纸箱公交车，发现座位不足后，主动搬来两张小凳子。他向同伴说明乘车顺序，并等待大家坐好。",
        ["表达", "适应"],
        "一起设计乘车提示牌",
        "怎样让新来的乘客也知道乘车的方法？",
        "幼儿会用什么方式与同伴协商规则？",
    ),
    (
        "水为什么停在这里",
        "科学区",
        "小朋友将水倒入弯曲的管道，注意到水停在了低处。他抬起管道的一端，看着水重新流动，又邀请同伴一起尝试。",
        ["好奇", "探究"],
        "投放可调高度的水槽支架",
        "如果这一端再高一点，会发生什么？",
        "幼儿能否用观察结果解释自己的调整？",
    ),
    (
        "叶子也有自己的颜色",
        "美工区",
        "小朋友挑选了三片颜色不同的落叶，观察叶脉后，用蜡笔分别拓印。他把拓印的叶子排成一条弯弯的小路，向同伴介绍。",
        ["感受", "表现"],
        "提供多种纹理的自然材料",
        "你还想把哪些纹理留在纸上？",
        "幼儿会如何选择材料表达自己的想法？",
    ),
    (
        "我想再试一次",
        "户外活动",
        "小朋友第一次走平衡木时停在中间，扶住教师的手。第二次他主动提出自己走，张开双臂，慢慢走到终点。",
        ["动作", "自信"],
        "提供可选择的平衡路径",
        "你想先挑战哪一条路？",
        "幼儿会如何选择难度并调整身体动作？",
    ),
    (
        "我听到了你的办法",
        "分享交流",
        "小朋友听同伴介绍搭建办法后，指着作品复述了其中一个步骤。他提出把自己的方法和同伴的方法合起来，再一起试。",
        ["倾听", "主动"],
        "保留两种办法的过程照片",
        "你从朋友的办法里发现了什么？",
        "再次合作时，幼儿会怎样回应同伴的想法？",
    ),
]


def seed(db):
    if db.get(Classroom, "demo-class"):
        return
    db.add(Classroom(id="demo-class", name="大三班 · 试点班"))
    db.add(
        Teacher(
            id="demo-teacher", name="体验教师", role="admin", class_ids=["demo-class"]
        )
    )
    for index in range(30):
        db.add(
            Child(
                id=f"demo-child-{index + 1}",
                class_id="demo-class",
                code=f"D{index + 1:02d}",
                name=f"示例幼儿{index + 1:02d}",
                consent=True,
                display_consent=True,
            )
        )
    knowledge = {}
    descriptions = {
        "主动": "关注幼儿发起活动、回应建议和主动尝试的具体行为。",
        "专注": "关注幼儿持续投入活动和面对干扰继续尝试的过程。",
        "倾听": "关注幼儿理解、回应同伴意图及保持注意的行为。",
        "表达": "关注幼儿表达想法、需要及讲述过程的行为。",
        "好奇": "关注幼儿对现象保持兴趣、提出疑问的行为。",
        "探究": "关注幼儿比较、推断和尝试不同办法的过程。",
        "自信": "关注幼儿主动表现、认识自己和尝试挑战的行为。",
        "适应": "关注幼儿在群体中协商规则、调整和合作的行为。",
        "情绪": "关注幼儿觉察和表达感受、寻求支持的行为。",
        "动作": "关注幼儿身体协调和精细动作的具体表现。",
        "表现": "关注幼儿运用多种材料和形式表达想法的过程。",
        "感受": "关注幼儿感知生活和艺术作品的具体体验。",
    }
    for sector in SECTORS:
        for clue in sector["clues"]:
            entry = Knowledge(
                id=f"framework-{clue}",
                title=f"{sector['name']} · {clue}",
                sector=sector["id"],
                clue=clue,
                quote=descriptions[clue],
                source="课题框架摘要，待知识库原件校核",
                locator="六扇区与12条线索",
                version="framework-draft-1",
                verified=False,
            )
            db.add(entry)
            knowledge[clue] = entry
    db.flush()
    for index in range(24):
        title, activity, notes, clues, action, question, followup = EXAMPLES[
            index % len(EXAMPLES)
        ]
        child_id = f"demo-child-{index % 18 + 1}"
        confirmed = index >= 4
        facts = [{"id": "fact-1", "text": notes, "source_ids": ["note"]}]
        interpretations = [
            {
                "clue": clue,
                "text": f"这段观察中可以关注幼儿在“{clue}”方面的具体尝试，结合后续情境持续观察。",
                "fact_ids": ["fact-1"],
                "knowledge_ids": [knowledge[clue].id],
            }
            for clue in clues
        ]
        references = [
            {
                "id": knowledge[clue].id,
                "title": knowledge[clue].title,
                "quote": knowledge[clue].quote,
                "source": knowledge[clue].source,
                "locator": knowledge[clue].locator,
                "clue": clue,
                "version": knowledge[clue].version,
                "verified": False,
            }
            for clue in clues
        ]
        analysis = {
            "facts": facts,
            "interpretations": interpretations,
            "quotes": [],
            "supports": [
                {
                    "title": action,
                    "suggestion": f"在原有活动基础上，{action}，保留幼儿自主选择的空间。",
                    "question": followup,
                }
            ],
            "story": {
                "notice": notes,
                "recognize": f"我们注意到你在{clues[0]}方面的尝试。",
                "respond": f"接下来，我们会{action}，和你一起发现新的可能。",
            },
            "mode": "example",
            "sources": [{"id": "note", "text": notes, "time": None}],
            "references": references,
        }
        row = Observation(
            id=f"demo-observation-{index + 1}",
            request_key=f"example-{index}",
            class_id="demo-class",
            child_id=child_id,
            teacher_id="demo-teacher",
            title=title,
            activity=activity,
            observed_at=now() - timedelta(days=index % 6, hours=index % 4),
            notes=notes,
            stage="confirmed" if confirmed else "review",
            privacy_confirmed=True,
            display_opt_in=True,
            analysis=analysis,
            provenance={"mode": "example", "prompt_version": "synthetic-demo"},
            reviewed_at=now() if confirmed else None,
            reviewed_by="demo-teacher" if confirmed else None,
            review_seconds=(120 + index * 5) if confirmed else 0,
            source="合成示例 · 用于体验功能",
        )
        db.add(row)
        if 4 <= index < 12:
            db.add(
                SupportAction(
                    id=f"demo-action-{index}",
                    observation_id=row.id,
                    class_id=row.class_id,
                    child_id=child_id,
                    title=action,
                    suggestion=analysis["supports"][0]["suggestion"],
                    question=followup,
                    due_at=now() + timedelta(days=(index % 3)),
                    status="completed" if index >= 10 else "planned",
                    response=(
                        "教师记录的示例回访：幼儿再次尝试并向同伴说明了自己的办法。"
                        if index >= 10
                        else ""
                    ),
                )
            )
        if index == 4:
            db.add(
                DisplayMaterial(
                    id="demo-material",
                    observation_id=row.id,
                    kind="story",
                    title=title,
                    body="\n\n".join(analysis["story"].values()),
                    child_quote="",
                )
            )
    db.commit()
