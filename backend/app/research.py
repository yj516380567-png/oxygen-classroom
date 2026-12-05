"""Source-checked compass mother chart and shared learning-story writing policy."""
import json
from pathlib import Path

DATA = json.loads((Path(__file__).parents[1] / 'research-assets/compass-research.json').read_text())
VERSION = DATA['version']
PROMPT_VERSION = 'compass-office-1.0'
ETHICS = (
    '禁止读心术或臆测儿童心理，只描述可核对的表现。',
    '禁止编造儿童原话，只引用有明确来源的原话。',
    '坚持反小学化，以符合年龄特点的游戏和生活经验支持发展。',
    '禁止横向排名和给儿童贴标签，聚焦个体发展过程。',
)
ETHICS_BLOCK = '# 学前教育专业伦理红线\n' + '\n'.join(f'- {line}' for line in ETHICS)
SECTORS = DATA['sectors']
POINTS = {p['id']: {**p, 'sector': s['id']} for s in SECTORS for p in s['observation_points']}


def ensure_knowledge(db):
    from .models import Knowledge
    from sqlalchemy.dialects.sqlite import insert as sqlite_insert
    from sqlalchemy.dialects.postgresql import insert as pg_insert
    insert = pg_insert if db.bind.dialect.name == 'postgresql' else sqlite_insert
    for identifier, point in POINTS.items():
        db.execute(insert(Knowledge).values(id=identifier, title=f"{point['clue']} · {point['text']}",
            sector=point['sector'], clue=point['clue'], quote=point['text'], source=DATA['source'],
            locator=point['locator'], version=VERSION, verified=True, embedding=[]).on_conflict_do_nothing(index_elements=['id']))
    db.commit()


def knowledge_context(db):
    from .models import Knowledge
    return db.query(Knowledge).filter(Knowledge.id.in_(list(POINTS)), Knowledge.verified.is_(True)).all()


def writing_policy():
    return (
        '依据《指领性罗盘：幼儿发展可视化评价工具的研究》与新西兰《学习故事》（周菁博士本土化实践）撰写可朗读给孩子的学习故事。'
        '罗盘是理解发展的线索和向导，不是达标检核、分数或能力等级。坚持优势视角，相信儿童是有能力、有自信的学习者。'
        '观察聚焦真实有张力的“哇时刻”，交代活动情境、具体过程、材料用途、遇阻后的策略变化和互动；不要写成流水账，不要只罗列手部动作。'
        '识别阶段须由智能体从《指领性罗盘》12条官方线索（主动、专注、倾听、表达、好奇、探究、自信、适应、情绪、动作、表现、感受）中，按真实证据自主匹配1—3条最贴切线索及对应观测点；严禁自造盘外线索名，也绝不为了凑满3条而硬套——真实证据只够1条就只评1条、够2条就评2条，不因出现手部动作就机械只选动作。'
        '只有事实支持时才解释经验、策略、工作理论、学习品质和社会性意义。'
        '注意全程统一用温暖自然的第二人称“你”讲清经历，禁止第二人称说教；识别解释为什么这些做法有价值，不重复注意、不堆通用赞美和万能 AI 套话。'
        '语气温暖自然，可以针对具体努力、策略调整和贡献给予肯定，不强行比喻、称号或读心。'
        '回应承接识别点，以你或我们发出具体邀请，推动持续学习，不机械要求重复刚才动作；可自然附带一句贴近家庭生活的家长回响提问。'
        '支持目标只能使用本次已经识别出的发展线索，不引入额外评价目标。支持可选择材料探索、问题验证、同伴合作、作品展示、经验分享、故事朗读或家园活动。'
        '一项建议包含具体安排与后续观察问题，不能声称已实施或已有成效。'
        '参考案例只示范写法，其中的人物、对话、活动和历史不能进入本次事实。'
        '仅使用提供的本对象事实与明确背景，不补造次数、原话、心理或关系。'
        '证据局限、去标识说明、待核对事项放teacher_notes数组，不写入给孩子的故事。'
        '信息少就少写，无有效事实时不生成空泛记录。'
        '\n' + ETHICS_BLOCK
    )


def context():
    return {'research_version': VERSION, 'compass': SECTORS, 'writing_examples': DATA['examples']}


def reference(entry):
    return {'id': entry.id, 'title': entry.title, 'clue': entry.clue, 'quote': entry.quote,
            'source': entry.source, 'locator': entry.locator, 'version': entry.version,
            'verified': entry.verified, 'kind': 'knowledge',
            **({'source_sha256': DATA['source_sha256'], 'observation_point': POINTS[entry.id]['text']}
               if entry.id in POINTS else {})}
